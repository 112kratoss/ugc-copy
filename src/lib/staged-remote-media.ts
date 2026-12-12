import 'server-only';

import { createWriteStream } from 'node:fs';
import { createStagingWorkspace } from '@/lib/staging-workspace';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

import {
  openAllowlistedRemoteMedia,
  remoteMediaByteLimit,
  type RemoteMediaKind,
} from '@/lib/remote-media-security';

export type StagedRemoteMedia = {
  cleanup: () => Promise<void>;
  contentLength: number | null;
  contentType: string;
  filePath: string;
  readerLeaseFd: number;
  sourceName: string;
};

export async function stageAllowlistedRemoteMedia(params: {
  url: string;
  kind: RemoteMediaKind;
  /**
   * For a file whose size the caller knows: the download is held to it and the workspace reserves
   * only that much, not the kind's largest (`remoteMediaByteLimit`).
   */
  maxBytes?: number;
  /**
   * A generation's picture from its provider, held to the provider ceiling
   * (`MAX_PROVIDER_IMAGE_OUTPUT_BYTES`), and the workspace reserves that much.
   */
  providerImageOutput?: boolean;
}): Promise<StagedRemoteMedia> {
  const media = await openAllowlistedRemoteMedia(params);
  let workspace: Awaited<ReturnType<typeof createStagingWorkspace>>;
  try {
    workspace = await createStagingWorkspace(remoteMediaByteLimit(params.kind, params.maxBytes, {
      providerImageOutput: params.providerImageOutput,
    }));
  } catch (error) {
    // The response is already open, but no pipeline owns its body yet. Release
    // that source if disk allocation fails, retaining the allocation error.
    await media.body.cancel().catch(() => {});
    throw error;
  }
  const filePath = path.join(workspace.directory, 'media');

  try {
    await pipeline(
      Readable.fromWeb(media.body as NodeReadableStream<Uint8Array>),
      createWriteStream(filePath, { flags: 'wx' }),
    );
    await workspace.seal();
  } catch (error) {
    await workspace.cleanup();
    throw error;
  }

  return {
    contentLength: media.contentLength,
    contentType: media.contentType,
    filePath,
    readerLeaseFd: workspace.readerLeaseFd,
    sourceName: media.sourceName,
    cleanup: workspace.cleanup,
  };
}
