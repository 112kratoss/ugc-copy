import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import decodeImage from '@/lib/image-decoder';
import { RemoteMediaSecurityError, RemoteMediaTooLargeError } from '@/lib/remote-media-security';

const mocks = vi.hoisted(() => ({
  stage: vi.fn(),
  imagePreview: vi.fn(),
  settle: vi.fn(),
  logBackendError: vi.fn(),
  logBackendWarning: vi.fn(),
}));

vi.mock('@/lib/staged-remote-media', () => ({
  stageAllowlistedRemoteMedia: (...args: unknown[]) => mocks.stage(...args),
}));
vi.mock('@/lib/generation-media-preview', () => ({
  createGenerationImagePreviewFromFile: (...args: unknown[]) => mocks.imagePreview(...args),
}));
vi.mock('@/lib/generation-settlement', () => ({
  settleGenerationSucceeded: (...args: unknown[]) => mocks.settle(...args),
  settleGenerationFailed: vi.fn(),
}));
vi.mock('@/lib/backend-logger', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-logger')>(),
  logBackendError: (...args: unknown[]) => mocks.logBackendError(...args),
  logBackendWarning: (...args: unknown[]) => mocks.logBackendWarning(...args),
}));

import { persistGeneratedOutput, persistGeneratedOutputList } from '@/lib/generation-services';

/** The `generated_images` bucket's file_size_limit on production (26,214,400). */
const BUCKET_LIMIT = 25 * 1024 * 1024;

type Upload = { bucket: string; path: string; body: unknown; options?: Record<string, unknown> };

function createClient() {
  const uploads: Upload[] = [];
  const client = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, body: unknown, options?: Record<string, unknown>) => {
          uploads.push({ bucket, path, body, options });
          return { data: { path }, error: null };
        },
        remove: async () => ({ data: [], error: null }),
      }),
    },
  };
  return { client: client as unknown as SupabaseClient, uploads };
}

const generation = {
  id: 'gen-1',
  user_id: 'user-1',
  prediction_id: 'p1',
  status: 'processing',
  output_url: null,
  model: 'kling-4.0-image',
  category: 'image',
  workflow_settings: null,
  created_at: '2026-12-12T15:00:00.000Z',
  completed_at: null,
};

/**
 * A PNG stored without compression, so a picture of a few megapixels is as
 * large as a 4K render of a busy photo: 3000 x 3000 RGB is 27 MB, over the cap.
 */
async function writeUncompressedPng(filePath: string, width: number, height: number, channels: 3 | 4) {
  const pixels = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * channels;
      pixels[offset] = Math.floor((x * 255) / width);
      pixels[offset + 1] = Math.floor((y * 255) / height);
      pixels[offset + 2] = 128;
      if (channels === 4) pixels[offset + 3] = x < width / 2 ? 255 : 64;
    }
  }
  await decodeImage(pixels, { raw: { width, height, channels } })
    .png({ compressionLevel: 0 })
    .toFile(filePath);
}

describe('a provider picture larger than the stored cap', () => {
  let directory: string;
  let oversizedPng: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'oversized-image-output-'));
    oversizedPng = join(directory, 'kling-4k.png');
    await writeUncompressedPng(oversizedPng, 3000, 3000, 3);
  });

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  beforeEach(() => {
    mocks.stage.mockReset().mockImplementation(async (params: { providerImageOutput?: boolean }) => {
      // As the real download answers: refused at the upload cap, admitted under
      // the provider ceiling.
      if (!params.providerImageOutput) throw new RemoteMediaTooLargeError();
      return {
        filePath: oversizedPng,
        readerLeaseFd: 0,
        sourceName: 'render.png',
        contentType: 'image/png',
        contentLength: null,
        cleanup: async () => {},
      };
    });
    mocks.imagePreview.mockReset().mockResolvedValue({
      previewStoragePath: 'generated_images/user-1/generated_p1.preview.1111222233334444.webp',
      previewThumbhash: 'thumb',
    });
    mocks.settle.mockReset().mockResolvedValue('succeeded');
    mocks.logBackendError.mockReset();
    mocks.logBackendWarning.mockReset();
  });

  it('is fetched again under the provider ceiling and stored as a JPEG that fits the bucket', async () => {
    const { client, uploads } = createClient();

    await expect(persistGeneratedOutput(client, client, generation, 'https://tempfile.example.com/p1.png'))
      .resolves.toBe('succeeded');

    expect(mocks.stage).toHaveBeenCalledTimes(2);
    expect(mocks.stage.mock.calls[1]![0]).toMatchObject({ kind: 'image', providerImageOutput: true });

    expect(uploads).toHaveLength(1);
    const [upload] = uploads;
    expect(upload).toMatchObject({
      bucket: 'generated_images',
      path: 'user-1/generated_p1.jpg',
      options: expect.objectContaining({ contentType: 'image/jpeg', upsert: true }),
    });
    // A Blob, never a Buffer (storage-upload-body.ts).
    expect(upload!.body).toBeInstanceOf(Blob);
    const stored = Buffer.from(await (upload!.body as Blob).arrayBuffer());
    expect(stored.byteLength).toBeLessThanOrEqual(BUCKET_LIMIT);
    const metadata = await decodeImage(stored).metadata();
    expect(metadata).toMatchObject({ format: 'jpeg', width: 3000, height: 3000 });

    // The settlement names what was stored, and the preview is drawn from the original.
    expect(mocks.settle).toHaveBeenCalledWith(client, expect.objectContaining({
      outputUrl: 'generated_images/user-1/generated_p1.jpg',
    }));
    expect(mocks.imagePreview).toHaveBeenCalledWith(expect.objectContaining({
      filePath: oversizedPng,
      storagePath: 'generated_images/user-1/generated_p1.jpg',
    }));
  });

  it('is stored the same way when it is one of several outputs', async () => {
    const { client, uploads } = createClient();

    const result = await persistGeneratedOutputList(
      client,
      client,
      generation,
      ['https://tempfile.example.com/p1-a.png', 'https://tempfile.example.com/p1-b.png'],
    );

    expect(result.status).toBe('succeeded');
    expect(uploads.map((upload) => upload.path)).toEqual([
      'user-1/generated_p1_0.jpg',
      'user-1/generated_p1_1.jpg',
    ]);
    for (const upload of uploads) {
      expect((upload.body as Blob).size).toBeLessThanOrEqual(BUCKET_LIMIT);
    }
  });

  it('keeps a video to its one cap: an oversized clip is not fetched again', async () => {
    const { client, uploads } = createClient();
    mocks.stage.mockReset().mockRejectedValue(new RemoteMediaTooLargeError());

    await expect(persistGeneratedOutput(
      client,
      client,
      { ...generation, model: 'happywan', category: 'video' },
      'https://tempfile.example.com/p1.mp4',
    )).rejects.toBeInstanceOf(RemoteMediaTooLargeError);

    expect(mocks.stage).toHaveBeenCalledTimes(1);
    expect(uploads).toEqual([]);
  });

  it('is not fetched again for a refusal that is not about its size', async () => {
    const { client } = createClient();
    mocks.stage.mockReset().mockRejectedValue(
      new RemoteMediaSecurityError('Remote media bytes do not match the declared content type.'),
    );

    await expect(persistGeneratedOutput(client, client, generation, 'https://tempfile.example.com/p1.png'))
      .rejects.toThrow('do not match');
    expect(mocks.stage).toHaveBeenCalledTimes(1);
  });
});
