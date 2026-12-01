import { spawn } from 'child_process';
import { accessSync, constants as fsConstants, createWriteStream } from 'node:fs';
import { readFile, stat } from 'fs/promises';
import { LOCAL_VIDEO_INPUT_OPTIONS } from '@/lib/media-demuxers';
import { mediaEncoderCommand, MediaOutputLimitError } from '@/lib/media-encoder-limit';
import { createMediaScratchWorkspace } from '@/lib/staging-workspace';
import path from 'path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

import ffmpegStaticPath from 'ffmpeg-static';
import sharp from '@/lib/image-decoder';

// Bound the intermediate full-resolution JPEG before sharp produces the preview.
export const VIDEO_POSTER_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const PREVIEW_MAX_SIZE = 720;

/**
 * Poster extraction should be much cheaper than a full rendition. Keep each
 * seek bounded so a corrupt or adversarial video cannot leave ffmpeg alive for
 * the lifetime of the serverless invocation. The first-frame seek may retry at
 * one second, so the total ffmpeg wall clock is bounded to twice this value.
 */
export const VIDEO_POSTER_TIMEOUT_MS = 30_000;

export async function createVideoPosterBuffer(body: Blob) {
  const workspace = await createMediaScratchWorkspace(body.size);
  const inputPath = path.join(workspace.mediaDirectory, 'input-video');

  try {
    await pipeline(
      Readable.fromWeb(body.stream() as NodeReadableStream<Uint8Array>),
      createWriteStream(inputPath, { flags: 'wx' }),
    );
    await workspace.seal();
    // `await`, not a bare `return`. A `finally` runs when its `try` block
    // *completes*, and `return someAsyncCall()` completes the block the moment
    // the call is made rather than when its promise settles -- so the cleanup
    // below used to delete this directory while ffmpeg was still starting up on
    // the file inside it. ffmpeg answered `AVERROR(ENOENT)`, which leaves exit
    // code 254, and three of those retired the row for good: a finished video
    // permanently without a poster.
    return await createVideoPosterBufferFromFile(inputPath, workspace.readerLeaseFd);
  } finally {
    await workspace.cleanup();
  }
}

export async function createVideoPosterBufferFromFile(inputPath: string, sourceLeaseFd?: number) {
  const workspace = await createMediaScratchWorkspace(VIDEO_POSTER_MAX_OUTPUT_BYTES);
  const framePath = path.join(workspace.mediaDirectory, 'frame.jpg');

  try {
    // The poster is the clip's first frame, the way Instagram and TikTok
    // choose a cover. The reel draws it under the video surface until the
    // player has rendered, so a poster taken from later in the clip made every
    // landing look like the video jumping backwards once playback began at
    // zero. One second is only the fallback for a source whose first frame
    // ffmpeg cannot decode.
    try {
      await runVideoPosterFfmpeg(inputPath, framePath, '00:00:00.000', sourceLeaseFd, workspace.readerLeaseFd);
    } catch (error) {
      if (error instanceof MediaOutputLimitError) throw error;
      await runVideoPosterFfmpeg(inputPath, framePath, '00:00:01.000', sourceLeaseFd, workspace.readerLeaseFd);
    }

    if ((await stat(framePath)).size >= VIDEO_POSTER_MAX_OUTPUT_BYTES) {
      throw new MediaOutputLimitError(VIDEO_POSTER_MAX_OUTPUT_BYTES);
    }
    const frame = await readFile(framePath);
    // Awaited for the same reason as above: the encode has to finish inside the
    // lifetime of the directory the frame was written to.
    return await sharp(frame)
      .rotate()
      .resize({
        width: PREVIEW_MAX_SIZE,
        height: PREVIEW_MAX_SIZE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 72 })
      .toBuffer();
  } finally {
    await workspace.cleanup();
  }
}

/**
 * One picture of a clip for the post content check (`post-content-moderation`):
 * nine frames spread evenly across the clip's length, as measured from the file
 * itself (never the length a client reports), tiled 3 × 3. A clip can open
 * clean and turn sexual later, as Google Play's evidence video did at its third
 * second; OpenAI rated the grid of that video exactly as the frame alone (0.78),
 * and one picture per clip is one request, not nine. Null when no frame decodes.
 */
export const VIDEO_MODERATION_GRID_FRAMES = 9;
const MODERATION_TILE = 341;
/** Where to read a clip of unknown length: the opening 20 s, the catalog's longest. */
const VIDEO_MODERATION_DEFAULT_SECONDS = [0.5, 2, 4, 6, 8, 10, 13, 16, 19] as const;

/** Evenly across a known length; the default seconds when it is unknown. */
export function moderationSeekSeconds(durationSeconds: number | null, frames = VIDEO_MODERATION_GRID_FRAMES): number[] {
  if (typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0) {
    return Array.from({ length: frames }, (_, index) => Math.round(((index + 0.5) * durationSeconds / frames) * 100) / 100);
  }
  return VIDEO_MODERATION_DEFAULT_SECONDS.slice(0, frames);
}

export async function createVideoModerationGrid(body: Blob): Promise<Buffer | null> {
  // The input is sealed once written, as the poster's is; each frame is written
  // to a workspace of its own, sized for one frame.
  const workspace = await createMediaScratchWorkspace(body.size);
  const inputPath = path.join(workspace.mediaDirectory, 'input-video');
  try {
    await pipeline(
      Readable.fromWeb(body.stream() as NodeReadableStream<Uint8Array>),
      createWriteStream(inputPath, { flags: 'wx' }),
    );
    await workspace.seal();
    // Awaited, for the poster's reason above: the cleanup must not run while
    // ffmpeg still reads the file.
    return await createVideoModerationGridFromFile(inputPath, workspace.readerLeaseFd);
  } finally {
    await workspace.cleanup();
  }
}

/**
 * The same grid of a clip already on disk: a render staged for its import,
 * which the results check reads before it is stored (`generation-output-check`).
 */
export async function createVideoModerationGridFromFile(inputPath: string, sourceLeaseFd: number): Promise<Buffer | null> {
  const durationSeconds = await probeVideoDurationSeconds(inputPath, sourceLeaseFd).catch(() => null);
  const tiles: Buffer[] = [];
  for (const seconds of moderationSeekSeconds(durationSeconds)) {
    try {
      tiles.push(await createVideoModerationFrameFromFile(inputPath, formatSeekTime(seconds), sourceLeaseFd));
    } catch (error) {
      if (error instanceof MediaOutputLimitError) throw error;
      // Past the end of a short clip, or an undecodable frame: the others still count.
    }
  }
  if (tiles.length === 0) return null;
  return await sharp({
    create: { width: MODERATION_TILE * 3, height: MODERATION_TILE * 3, channels: 3, background: '#000000' },
  })
    .composite(tiles.map((input, index) => ({
      input,
      left: (index % 3) * MODERATION_TILE,
      top: Math.floor(index / 3) * MODERATION_TILE,
    })))
    .jpeg({ quality: 82 })
    .toBuffer();
}

/** The clip's length from ffmpeg's own reading of the file; null when it says none. */
async function probeVideoDurationSeconds(inputPath: string, sourceLeaseFd: number): Promise<number | null> {
  const ffmpegPath = getFfmpegPath();
  const stderr = await new Promise<string>((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-hide_banner', ...LOCAL_VIDEO_INPUT_OPTIONS, '-i', inputPath], {
      stdio: ['ignore', 'ignore', 'pipe', sourceLeaseFd],
      timeout: VIDEO_POSTER_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
    const chunks: Buffer[] = [];
    child.stderr!.on('data', (chunk: Buffer) => { chunks.push(chunk); });
    child.on('error', reject);
    // ffmpeg with no output file exits 1 after describing the input, which is all this reads.
    child.on('close', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
  const match = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  if (!match) return null;
  const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

async function createVideoModerationFrameFromFile(inputPath: string, seekTime: string, sourceLeaseFd: number): Promise<Buffer> {
  const workspace = await createMediaScratchWorkspace(VIDEO_POSTER_MAX_OUTPUT_BYTES);
  const framePath = path.join(workspace.mediaDirectory, 'frame.jpg');
  try {
    await runVideoPosterFfmpeg(inputPath, framePath, seekTime, sourceLeaseFd, workspace.readerLeaseFd);
    if ((await stat(framePath)).size >= VIDEO_POSTER_MAX_OUTPUT_BYTES) {
      throw new MediaOutputLimitError(VIDEO_POSTER_MAX_OUTPUT_BYTES);
    }
    const frame = await readFile(framePath);
    return await sharp(frame)
      .rotate()
      .resize({ width: MODERATION_TILE, height: MODERATION_TILE, fit: 'contain', background: '#000000' })
      .jpeg({ quality: 80 })
      .toBuffer();
  } finally {
    await workspace.cleanup();
  }
}

function formatSeekTime(seconds: number): string {
  const whole = Math.floor(seconds);
  const milliseconds = Math.round((seconds - whole) * 1000);
  const hh = String(Math.floor(whole / 3600)).padStart(2, '0');
  const mm = String(Math.floor((whole % 3600) / 60)).padStart(2, '0');
  const ss = String(whole % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}.${String(milliseconds).padStart(3, '0')}`;
}

export function buildVideoPosterArgs(inputPath: string, framePath: string, seekTime: string): string[] {
  return [
    '-y',
    '-ss',
    seekTime,
    ...LOCAL_VIDEO_INPUT_OPTIONS,
    '-i',
    inputPath,
    '-frames:v',
    '1',
    '-q:v',
    '3',
    framePath,
  ];
}

export async function runVideoPosterFfmpeg(inputPath: string, framePath: string, seekTime: string, sourceLeaseFd?: number, outputLeaseFd?: number) {
  const ffmpegPath = getFfmpegPath();
  const args = buildVideoPosterArgs(inputPath, framePath, seekTime);

  const command = await mediaEncoderCommand(ffmpegPath, args, VIDEO_POSTER_MAX_OUTPUT_BYTES);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command.executable, command.args, {
      // Inherit the open lock description atomically with spawn. The kernel
      // retains it if the Node parent dies while ffmpeg still needs the input.
      stdio: ['ignore', 'ignore', 'pipe', ...[sourceLeaseFd, outputLeaseFd].filter((fd): fd is number => fd !== undefined)],
      timeout: VIDEO_POSTER_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
    const stderr: Buffer[] = [];

    child.stderr!.on('data', (chunk: Buffer) => {
      stderr.push(chunk);
    });
    let processError: Error | undefined;
    child.on('error', (error) => { processError = error; });
    child.on('close', (code, signal) => {
      if (processError) { reject(processError); return; }
      if (signal === 'SIGXFSZ') { reject(new MediaOutputLimitError(VIDEO_POSTER_MAX_OUTPUT_BYTES)); return; }
      if (code === 0) {
        resolve();
        return;
      }

      if (signal) {
        reject(new Error(`ffmpeg terminated by ${signal} after ${VIDEO_POSTER_TIMEOUT_MS}ms.`));
        return;
      }

      reject(new Error(
        `ffmpeg exited with code ${code ?? 'unknown'}: ${Buffer.concat(stderr).toString('utf8').slice(-2000)}`,
      ));
    });
  });
}

let resolvedFfmpegPath: string | null = null;

/**
 * Locate an ffmpeg binary that is actually executable here.
 *
 * `ffmpeg-static` derives its path from `__dirname`, which a bundler can
 * rewrite to a build-time virtual root that does not exist at runtime. Probing
 * the candidates turns that into an error naming what was tried, rather than an
 * opaque ENOENT surfacing from a spawn deep inside a transcode. `process.cwd()`
 * is the function root on Vercel, where the traced copy lives.
 */
export function getFfmpegPath() {
  if (process.env.FFMPEG_PATH) {
    return process.env.FFMPEG_PATH;
  }

  if (resolvedFfmpegPath) {
    return resolvedFfmpegPath;
  }

  const candidates = [
    ffmpegStaticPath,
    path.join(process.cwd(), 'node_modules', 'ffmpeg-static', 'ffmpeg'),
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    try {
      accessSync(candidate, fsConstants.X_OK);
      resolvedFfmpegPath = candidate;
      return candidate;
    } catch {
      // Fall through to the next candidate.
    }
  }

  throw new Error(
    `No executable ffmpeg binary found. Tried: ${candidates.join(', ') || '(none — ffmpeg-static ships no binary for this platform)'}. Set FFMPEG_PATH to override.`,
  );
}
