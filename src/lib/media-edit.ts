import 'server-only';

import { spawn } from 'node:child_process';
import { openAsBlob } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';

import { LOCAL_VIDEO_INPUT_OPTIONS } from '@/lib/media-demuxers';
import { mediaEncoderCommand, MediaOutputLimitError } from '@/lib/media-encoder-limit';
import { MAX_REMOTE_MEDIA_BYTES, RemoteMediaSecurityError } from '@/lib/remote-media-security';
import { stageAllowlistedRemoteMedia } from '@/lib/staged-remote-media';
import { createMediaScratchWorkspace } from '@/lib/staging-workspace';
import { getUserOwnedStoredMediaLocation } from '@/lib/storage-ownership';
import { getFfmpegPath } from '@/lib/video-poster';

/**
 * Cutting and assembling clips on the server: the workflow canvas's utility steps
 * (docs/plans/workflow-canvas-all-tools-plan-2026-11-30.md §3.5), which the presets engine
 * can call for its two-clip recipes instead of writing its own. Pure argument builders, one
 * runner that holds every ffmpeg to a time limit and its output to a size limit, and a probe.
 *
 * The owner's decision (2026-12-01): utility steps are free, with caps. A clip in is at most
 * `MEDIA_EDIT_MAX_INPUT_SECONDS` long, which with the long-edge cap below keeps a cut inside
 * the run worker's 300 s.
 */

export const MEDIA_EDIT_MAX_INPUT_SECONDS = 60;
/** A canvas clip upload's own cap (workflow-asset-upload-sign.ts), and a staged clip's. */
export const MEDIA_EDIT_MAX_INPUT_BYTES = MAX_REMOTE_MEDIA_BYTES.video;
/** A picture's cap, as a picture upload's (workflow-asset-upload-sign.ts). */
export const MEDIA_EDIT_FRAME_MAX_OUTPUT_BYTES = 25 * 1024 * 1024;
/**
 * A cut clip's ceiling, under `generated_videos`' own file limit (250 MiB) so that whatever ffmpeg
 * lets through the bucket keeps. A cut reserves less (`clipOutputBudgetBytes`): its scratch space
 * is shared with every request the instance serves.
 */
export const MEDIA_EDIT_CLIP_MAX_OUTPUT_BYTES = 200 * 1024 * 1024;
/** The least a cut reserves for its output: a short, low-bitrate clip re-encoded can outgrow its source. */
const MEDIA_EDIT_CLIP_MIN_OUTPUT_BYTES = 32 * 1024 * 1024;
export const MEDIA_EDIT_PROBE_TIMEOUT_MS = 20_000;
export const MEDIA_EDIT_FRAME_TIMEOUT_MS = 30_000;
/** A cut of at most 60 s at the long-edge cap takes well under this; the run worker's invocation has 300 s. */
export const MEDIA_EDIT_CLIP_TIMEOUT_MS = 120_000;
/**
 * A cut clip's long edge at most. A 4K render is cut at 1080p's long edge, which bounds the
 * encode; nothing smaller is ever scaled up.
 */
export const MEDIA_EDIT_MAX_EDGE = 1920;
/** How long the link a clip is staged through lives. */
const STAGING_LINK_SECONDS = 600;
const STDERR_TAIL_CHARACTERS = 2000;
/** A shell or exec failure (`mediaEncoderCommand`'s wrapper), not the clip's. */
const ENCODER_START_EXIT_CODES = new Set([125, 126, 127]);
const HOST_FAULT = /No space left on device|Too many open files|Permission denied|Cannot allocate memory/;

export type MediaEditFramePosition =
  | { at: 'first' }
  | { at: 'last' }
  | { at: 'seconds'; seconds: number };

export type MediaEditTrimRange = {
  startSeconds: number;
  /** Null keeps the clip to its end. */
  endSeconds: number | null;
};

export type MediaEditInputProblem = 'unreadable' | 'not-owned' | 'too-large' | 'too-long' | 'out-of-range' | 'too-slow';

/**
 * The clip itself cannot be used, said in words the creator is shown. Anything else a step
 * meets (storage down, a full disk, an encoder that would not start) is thrown as it is, and
 * the run worker tries the step again.
 */
export class MediaEditInputError extends Error {
  constructor(readonly problem: MediaEditInputProblem, message: string) {
    super(message);
    this.name = 'MediaEditInputError';
  }
}

/** A staged clip: its path, and the lease its workspace holds while ffmpeg reads it. */
export type MediaEditInput = {
  path: string;
  leaseFd: number;
  /** The staged file's size, which a cut's output reservation is sized from; unknown when absent. */
  bytes?: number;
};

export type MediaEditProbe = {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
};

/** What an operation made: a file in its own workspace, alive while the callback runs. */
export type MediaEditOutput = {
  path: string;
  bytes: number;
  contentType: 'image/jpeg' | 'video/mp4';
  extension: 'jpg' | 'mp4';
};

export function formatMediaEditSeconds(seconds: number): string {
  return (Math.round(seconds * 1000) / 1000).toFixed(3);
}

export function buildMediaEditProbeArgs(inputPath: string): string[] {
  return ['-hide_banner', '-nostdin', ...LOCAL_VIDEO_INPUT_OPTIONS, '-i', inputPath];
}

/** ffmpeg-static ships no ffprobe, so a clip is read from what ffmpeg says of its input. */
export function parseMediaEditProbe(stderr: string): MediaEditProbe {
  // Only ffmpeg's own lines, at their own indent: the file's metadata is printed before them, so an
  // unanchored match would read a length (or a stream) any text field of the file claims.
  const duration = /^ {2}Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/m.exec(stderr);
  const seconds = duration ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) : NaN;
  const videoLine = /^ {2}Stream #\d+:\d+[^\n]*?: Video: [^\n]*/m.exec(stderr)?.[0] ?? null;
  const size = videoLine ? /, (\d{2,5})x(\d{2,5})[\s,[]/.exec(videoLine) : null;
  return {
    durationSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null,
    width: size ? Number(size[1]) : null,
    height: size ? Number(size[2]) : null,
    hasVideo: videoLine !== null,
    hasAudio: /^ {2}Stream #\d+:\d+[^\n]*?: Audio: /m.test(stderr),
  };
}

/**
 * One frame of the clip as a JPEG at the clip's own size: its first, its last (the last three
 * seconds are decoded and each frame written over the one before, so the file ends on the
 * clip's final frame however its keyframes fall), or the one shown at a time into it.
 */
export function buildFrameArgs(inputPath: string, outputPath: string, position: MediaEditFramePosition): string[] {
  const seek = position.at === 'seconds'
    ? ['-ss', formatMediaEditSeconds(position.seconds)]
    : position.at === 'last'
      ? ['-sseof', '-3']
      : [];
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error',
    ...seek,
    ...LOCAL_VIDEO_INPUT_OPTIONS,
    '-i', inputPath,
    '-map', '0:v:0',
    ...(position.at === 'last' ? ['-update', '1'] : ['-frames:v', '1']),
    '-q:v', '2',
    '-f', 'image2',
    '-y', outputPath,
  ];
}

/** Fit inside a `MEDIA_EDIT_MAX_EDGE` square, never scaling up, even sides for yuv420p. */
export function buildEdgeCapScaleFilter(): string {
  return `scale='min(${MEDIA_EDIT_MAX_EDGE},iw)':'min(${MEDIA_EDIT_MAX_EDGE},ih)'`
    + ':force_original_aspect_ratio=decrease:force_divisible_by=2';
}

/**
 * The part of the clip from `startSeconds` to `endSeconds`, re-encoded so the cut falls on the
 * exact frame rather than the keyframe before it. Its sound comes along when it has any.
 */
export function buildTrimArgs(inputPath: string, outputPath: string, range: MediaEditTrimRange): string[] {
  // The encode itself stops at the cap: a clip's own header can claim any length, so a cut "to
  // the end" of a file longer than it says still makes no more than `MEDIA_EDIT_MAX_INPUT_SECONDS`.
  const end = Math.min(range.endSeconds ?? MEDIA_EDIT_MAX_INPUT_SECONDS, MEDIA_EDIT_MAX_INPUT_SECONDS);
  const length = Math.max(0, end - range.startSeconds);
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error',
    ...(range.startSeconds > 0 ? ['-ss', formatMediaEditSeconds(range.startSeconds)] : []),
    ...LOCAL_VIDEO_INPUT_OPTIONS,
    '-i', inputPath,
    '-t', formatMediaEditSeconds(length),
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', buildEdgeCapScaleFilter(),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k',
    '-map_metadata', '-1',
    '-movflags', '+faststart',
    '-f', 'mp4',
    '-y', outputPath,
  ];
}

type RunOptions = { leaseFds: number[]; maxOutputBytes: number; timeoutMs: number };

/**
 * Runs ffmpeg with its output held to `maxOutputBytes` and its time to `timeoutMs`, settled
 * once the encoder has let go of the leased workspaces. What the clip caused is a
 * `MediaEditInputError`; what the machine caused is thrown as it is.
 */
async function runMediaEditFfmpeg(args: string[], options: RunOptions): Promise<void> {
  const command = await mediaEncoderCommand(getFfmpegPath(), args, options.maxOutputBytes);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command.executable, command.args, {
      stdio: ['ignore', 'ignore', 'pipe', ...options.leaseFds],
      timeout: options.timeoutMs,
      killSignal: 'SIGKILL',
    });
    // Only the end is kept: a damaged file can make ffmpeg write a line per packet.
    let stderr = '';
    child.stderr!.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_TAIL_CHARACTERS);
    });
    let processError: Error | undefined;
    child.on('error', (error) => { processError = error; });
    child.on('close', (code, signal) => {
      if (processError) { reject(processError); return; }
      if (signal === 'SIGXFSZ') {
        reject(new MediaEditInputError('too-large', 'The result would be larger than a step can keep. Use a shorter part of the clip.'));
        return;
      }
      if (code === 0) { resolve(); return; }
      if (signal) {
        reject(new MediaEditInputError('too-slow', 'This clip took too long to process. Try a shorter or smaller clip.'));
        return;
      }
      reject(ENCODER_START_EXIT_CODES.has(code ?? -1) || HOST_FAULT.test(stderr)
        ? new Error(`ffmpeg could not run (exit ${code ?? 'unknown'}): ${stderr}`)
        : new MediaEditInputError('unreadable', 'This clip could not be read. Upload it again or make it again.'));
    });
  });
}

/** What ffmpeg reads of the clip. A clip it cannot open at all has no video stream. */
export async function probeMediaEditInput(input: MediaEditInput): Promise<MediaEditProbe> {
  const stderr = await new Promise<string>((resolve, reject) => {
    const child = spawn(getFfmpegPath(), buildMediaEditProbeArgs(input.path), {
      stdio: ['ignore', 'ignore', 'pipe', input.leaseFd],
      timeout: MEDIA_EDIT_PROBE_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
    // The whole description is kept: a phone clip's metadata can push its streams far down.
    const chunks: Buffer[] = [];
    child.stderr!.on('data', (chunk: Buffer) => { chunks.push(chunk); });
    child.on('error', reject);
    // With no output file ffmpeg exits 1 after describing the input, which is all this reads.
    child.on('close', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
  return parseMediaEditProbe(stderr);
}

/**
 * The clip's length within the caps, or the reason it is not: one ffmpeg cannot read, one
 * longer than `MEDIA_EDIT_MAX_INPUT_SECONDS`, or one whose length it cannot tell.
 */
export function assertMediaEditInput(probe: MediaEditProbe): number {
  if (!probe.hasVideo) {
    throw new MediaEditInputError('unreadable', 'This clip could not be read. Upload it again or make it again.');
  }
  if (probe.durationSeconds === null) {
    throw new MediaEditInputError('unreadable', 'This clip’s length could not be read. Upload it again or make it again.');
  }
  if (probe.durationSeconds > MEDIA_EDIT_MAX_INPUT_SECONDS + 0.05) {
    throw new MediaEditInputError(
      'too-long',
      `Clips of up to ${MEDIA_EDIT_MAX_INPUT_SECONDS} s can be edited; this one is ${Math.round(probe.durationSeconds)} s.`,
    );
  }
  return probe.durationSeconds;
}

async function withOutputFile<T>(
  output: Pick<MediaEditOutput, 'contentType' | 'extension'> & { maxBytes: number; timeoutMs: number },
  args: (outputPath: string) => string[],
  input: MediaEditInput,
  consume: (made: MediaEditOutput) => Promise<T>,
): Promise<T> {
  const workspace = await createMediaScratchWorkspace(output.maxBytes);
  try {
    const outputPath = path.join(workspace.mediaDirectory, `output.${output.extension}`);
    try {
      await runMediaEditFfmpeg(args(outputPath), {
        leaseFds: [input.leaseFd, workspace.readerLeaseFd],
        maxOutputBytes: output.maxBytes,
        timeoutMs: output.timeoutMs,
      });
    } catch (error) {
      if (error instanceof MediaOutputLimitError) {
        throw new MediaEditInputError('too-large', 'The result would be larger than a step can keep. Use a shorter part of the clip.');
      }
      throw error;
    }
    // A seek past the clip's end writes nothing and still exits 0.
    const bytes = await stat(outputPath).then((info) => info.size, () => 0);
    if (bytes === 0) {
      throw new MediaEditInputError('out-of-range', 'Nothing was found at that point of the clip. Pick a time inside it.');
    }
    // Awaited, not returned: the workspace has to outlive the callback's use of the file.
    return await consume({ path: outputPath, bytes, contentType: output.contentType, extension: output.extension });
  } finally {
    await workspace.cleanup();
  }
}

/** One frame of a staged clip, as a JPEG the callback may read or upload. */
export async function takeVideoFrame<T>(
  input: MediaEditInput,
  position: MediaEditFramePosition,
  consume: (frame: MediaEditOutput) => Promise<T>,
): Promise<T> {
  return withOutputFile(
    { contentType: 'image/jpeg', extension: 'jpg', maxBytes: MEDIA_EDIT_FRAME_MAX_OUTPUT_BYTES, timeoutMs: MEDIA_EDIT_FRAME_TIMEOUT_MS },
    (outputPath) => buildFrameArgs(input.path, outputPath, position),
    input,
    consume,
  );
}

/**
 * What a cut of a clip of `inputBytes` reserves for its output: three times its source, between
 * `MEDIA_EDIT_CLIP_MIN_OUTPUT_BYTES` and `MEDIA_EDIT_CLIP_MAX_OUTPUT_BYTES`, in whole KiB (the
 * encoder's limit is set in KiB). A source of unknown size reserves the ceiling.
 */
export function clipOutputBudgetBytes(inputBytes: number | undefined): number {
  const wanted = typeof inputBytes === 'number' && Number.isFinite(inputBytes) && inputBytes > 0
    ? inputBytes * 3
    : MEDIA_EDIT_CLIP_MAX_OUTPUT_BYTES;
  const bounded = Math.min(MEDIA_EDIT_CLIP_MAX_OUTPUT_BYTES, Math.max(MEDIA_EDIT_CLIP_MIN_OUTPUT_BYTES, wanted));
  return Math.ceil(bounded / 1024) * 1024;
}

/** A part of a staged clip, as an MP4 the callback may read or upload. */
export async function trimVideo<T>(
  input: MediaEditInput,
  range: MediaEditTrimRange,
  consume: (clip: MediaEditOutput) => Promise<T>,
): Promise<T> {
  return withOutputFile(
    { contentType: 'video/mp4', extension: 'mp4', maxBytes: clipOutputBudgetBytes(input.bytes), timeoutMs: MEDIA_EDIT_CLIP_TIMEOUT_MS },
    (outputPath) => buildTrimArgs(input.path, outputPath, range),
    input,
    consume,
  );
}

/**
 * An output as a Blob read from its file as it is sent, rather than copied into memory first.
 * A Blob, never a Buffer: supabase-js stringifies a Buffer (AGENTS.md).
 */
export function mediaEditOutputBlob(output: MediaEditOutput): Promise<Blob> {
  return openAsBlob(output.path, { type: output.contentType });
}

/**
 * A clip of the account's own, staged to the server's scratch space for the callback: one in
 * a bucket under the account's folder, never anything else a graph or a request names, and
 * no larger than a clip upload may be. It is streamed to disk through a short-lived link from
 * the project's own storage host.
 */
export async function withOwnedStoredClip<T>(
  params: { supabase: SupabaseClient; userId: string; link: string; allowedBuckets: readonly string[] },
  work: (input: MediaEditInput) => Promise<T>,
): Promise<T> {
  const location = getUserOwnedStoredMediaLocation(params.link, params.userId, { allowedBuckets: params.allowedBuckets });
  if (!location) {
    throw new MediaEditInputError('not-owned', 'This clip is not one of your files. Connect a clip you uploaded or made.');
  }
  const bucket = params.supabase.storage.from(location.bucket);
  const { data: info, error: infoError } = await bucket.info(location.filePath);
  if (infoError || !info) {
    // Gone from storage is the clip's; anything else is storage's, and is tried again.
    if (infoError && /not.?found|404/i.test(`${infoError.message ?? ''} ${(infoError as { status?: unknown }).status ?? ''}`)) {
      throw new MediaEditInputError('unreadable', 'This clip is no longer in your files. Upload it again or make it again.');
    }
    throw new Error(`The clip could not be found in storage: ${infoError?.message ?? 'no details'}`);
  }
  if (typeof info.size === 'number' && info.size > MEDIA_EDIT_MAX_INPUT_BYTES) {
    throw new MediaEditInputError(
      'too-large',
      `Clips of up to ${Math.floor(MEDIA_EDIT_MAX_INPUT_BYTES / 1024 / 1024)} MB can be edited.`,
    );
  }
  const { data: signed, error: signError } = await bucket.createSignedUrl(location.filePath, STAGING_LINK_SECONDS);
  if (signError || !signed?.signedUrl) {
    throw new Error(`The clip could not be linked for staging: ${signError?.message ?? 'no link'}`);
  }
  let staged: Awaited<ReturnType<typeof stageAllowlistedRemoteMedia>>;
  try {
    // Staged in room for the file storage says it is, not for the largest clip there could be:
    // the scratch space is shared with everything else the instance serves.
    staged = await stageAllowlistedRemoteMedia({
      url: signed.signedUrl,
      kind: 'video',
      ...(typeof info.size === 'number' && info.size > 0 ? { maxBytes: info.size } : {}),
    });
  } catch (error) {
    // The host is the project's own, so a refusal is the file's, unless storage answered busy.
    const status = error instanceof RemoteMediaSecurityError ? error.status : null;
    if (error instanceof RemoteMediaSecurityError && !(status !== null && (status >= 500 || status === 429 || status === 408))) {
      throw new MediaEditInputError(
        /exceeds the allowed size/.test(error.message) ? 'too-large' : 'unreadable',
        /exceeds the allowed size/.test(error.message)
          ? `Clips of up to ${Math.floor(MEDIA_EDIT_MAX_INPUT_BYTES / 1024 / 1024)} MB can be edited.`
          : 'This clip could not be read. Upload it again or make it again.',
      );
    }
    throw error;
  }
  try {
    return await work({
      path: staged.filePath,
      leaseFd: staged.readerLeaseFd,
      ...(typeof info.size === 'number' && info.size > 0 ? { bytes: info.size } : {}),
    });
  } finally {
    await staged.cleanup();
  }
}
