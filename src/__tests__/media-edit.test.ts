// @vitest-environment node
// Node's Blob and fetch, which an output is uploaded through: jsdom's Blob has no stream().
import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  assertMediaEditInput,
  buildEdgeCapScaleFilter,
  buildFrameArgs,
  addAudioTrack,
  assertMediaEditTrack,
  buildAudioTrackArgs,
  buildJoinArgs,
  buildSceneScanArgs,
  buildTrimArgs,
  clipOutputBudgetBytes,
  findSceneCut,
  parseSceneScan,
  pickSceneCut,
  splitVideo,
  MEDIA_EDIT_SPLIT_MIN_PART_SECONDS,
  joinEncodingFor,
  joinFrameFor,
  joinVideos,
  MEDIA_EDIT_JOIN_LONG_MAX_EDGE,
  MEDIA_EDIT_JOIN_MAX_CLIPS,
  MEDIA_EDIT_CLIP_MAX_OUTPUT_BYTES,
  MEDIA_EDIT_FRAME_MAX_OUTPUT_BYTES,
  MEDIA_EDIT_MAX_EDGE,
  MEDIA_EDIT_MAX_INPUT_BYTES,
  MEDIA_EDIT_MAX_INPUT_SECONDS,
  MediaEditInputError,
  mediaEditOutputBlob,
  parseMediaEditProbe,
  probeMediaEditInput,
  takeVideoFrame,
  trimVideo,
  withOwnedStoredClip,
  type MediaEditInput,
} from '@/lib/media-edit';
import { LOCAL_VIDEO_INPUT_OPTIONS, TRACK_DEMUXERS } from '@/lib/media-demuxers';
import { RemoteMediaSecurityError } from '@/lib/remote-media-security';
import { getFfmpegPath } from '@/lib/video-poster';

// The remote half is staged-remote-media's own (its tests fetch through it); here it stages fixtures.
const stagedRemoteMedia = vi.hoisted(() => ({ stageAllowlistedRemoteMedia: vi.fn() }));
vi.mock('@/lib/staged-remote-media', () => stagedRemoteMedia);

const scratchRoom = vi.hoisted(() => ({ held: 0, most: 0 }));
vi.mock('@/lib/staging-workspace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/staging-workspace')>();
  return {
    ...actual,
    createMediaScratchWorkspace: async (maxBytes: number) => {
      const workspace = await actual.createMediaScratchWorkspace(maxBytes);
      scratchRoom.held += maxBytes;
      scratchRoom.most = Math.max(scratchRoom.most, scratchRoom.held);
      return {
        ...workspace,
        cleanup: async () => {
          scratchRoom.held -= maxBytes;
          await workspace.cleanup();
        },
      };
    },
  };
});

// This file's staging keeps to a root of its own. The capacity scan of a shared root opens other
// files' workspaces, and one removed under it reads as unsafe (a race in staging-workspace.ts):
// with many cuts here, a run of the whole suite could meet it.
const ownTmp = mkdtempSync(path.join(os.tmpdir(), 'media-edit-staging-'));
process.env.TMPDIR = ownTmp;
afterAll(() => rmSync(ownTmp, { recursive: true, force: true }));

let directory: string;
const fixtures = {
  /** 2 s at 10 fps, 160×90: red for the first second, blue for the second, with a tone. */
  redThenBlue: '',
  /** 3 s of green at 64×36 and no sound. */
  silent: '',
  /** One second longer than a step takes. */
  tooLong: '',
  /** 2400×1350, wider than the long-edge cap. */
  wide: '',
  /** Not a clip at all. */
  garbage: '',
  /** 75 s long, whose metadata claims a 5 s length and a video stream it does not have to say. */
  forgedLength: '',
};

function encode(file: string, args: string[]) {
  const result = spawnSync(getFfmpegPath(), ['-hide_banner', '-loglevel', 'error', ...args, '-y', file], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Could not encode the fixture ${file}: ${result.stderr}`);
}

/** Opens the fixture for the length of `work`, as a staged clip is held open by its lease. */
async function withInput<T>(file: string, work: (input: MediaEditInput) => Promise<T>): Promise<T> {
  const fd = openSync(file, 'r');
  try {
    return await work({ path: file, leaseFd: fd });
  } finally {
    closeSync(fd);
  }
}

/** The colour at the middle of a picture, as [r, g, b]. */
async function middleColour(picture: Buffer): Promise<[number, number, number]> {
  const { data, info } = await sharp(picture).raw().toBuffer({ resolveWithObject: true });
  const offset = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels;
  return [data[offset]!, data[offset + 1]!, data[offset + 2]!];
}

function isRed([r, g, b]: [number, number, number]) { return r > 180 && g < 80 && b < 80; }
function isBlue([r, g, b]: [number, number, number]) { return b > 180 && r < 80 && g < 80; }

async function probeFile(file: string) {
  return withInput(file, (input) => probeMediaEditInput(input));
}

beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'media-edit-test-'));
  fixtures.redThenBlue = path.join(directory, 'red-then-blue.mp4');
  encode(fixtures.redThenBlue, [
    '-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=10:d=1',
    '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10:d=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]',
    '-map', '[v]', '-map', '2:a',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
  ]);
  fixtures.silent = path.join(directory, 'silent.mp4');
  encode(fixtures.silent, ['-f', 'lavfi', '-i', 'color=c=green:s=64x36:r=10:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p']);
  fixtures.tooLong = path.join(directory, 'too-long.mp4');
  encode(fixtures.tooLong, [
    '-f', 'lavfi', '-i', `color=c=black:s=32x18:r=1:d=${MEDIA_EDIT_MAX_INPUT_SECONDS + 1}`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
  ]);
  fixtures.forgedLength = path.join(directory, 'forged-length.mp4');
  encode(fixtures.forgedLength, [
    '-f', 'lavfi', '-i', 'color=c=black:s=32x18:r=1:d=75',
    '-metadata', 'comment=Duration: 00:00:05.00, start: 0.000000, bitrate: 1 kb/s',
    '-metadata', 'title=Stream #0:9: Audio: aac (LC), 48000 Hz, stereo',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
  ]);
  fixtures.wide = path.join(directory, 'wide.mp4');
  encode(fixtures.wide, ['-f', 'lavfi', '-i', 'color=c=red:s=2400x1350:r=2:d=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']);
  fixtures.garbage = path.join(directory, 'garbage.mp4');
  await writeFile(fixtures.garbage, Buffer.from('this is not a video file at all, only words'.repeat(40)));
}, 60_000);

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('media-edit argument builders', () => {
  it('reads only a local file in a clip container, for every operation', () => {
    for (const args of [
      buildFrameArgs('/in.mp4', '/out.jpg', { at: 'first' }),
      buildFrameArgs('/in.mp4', '/out.jpg', { at: 'last' }),
      buildFrameArgs('/in.mp4', '/out.jpg', { at: 'seconds', seconds: 2.5 }),
      buildTrimArgs('/in.mp4', '/out.mp4', { startSeconds: 1, endSeconds: 3 }),
    ]) {
      const input = args.indexOf('-i');
      expect(args.slice(input - LOCAL_VIDEO_INPUT_OPTIONS.length, input)).toEqual([...LOCAL_VIDEO_INPUT_OPTIONS]);
      expect(args[input + 1]).toBe('/in.mp4');
      expect(args).toContain('-nostdin');
    }
  });

  it('seeks a frame before reading the clip, from its end for the last one', () => {
    const at = buildFrameArgs('/in.mp4', '/out.jpg', { at: 'seconds', seconds: 2.5 });
    expect(at.indexOf('-ss')).toBeLessThan(at.indexOf('-i'));
    expect(at[at.indexOf('-ss') + 1]).toBe('2.500');
    expect(at).toEqual(expect.arrayContaining(['-frames:v', '1']));

    const last = buildFrameArgs('/in.mp4', '/out.jpg', { at: 'last' });
    expect(last.slice(last.indexOf('-sseof'), last.indexOf('-sseof') + 2)).toEqual(['-sseof', '-3']);
    expect(last).toEqual(expect.arrayContaining(['-update', '1']));
    expect(last).not.toContain('-frames:v');

    const first = buildFrameArgs('/in.mp4', '/out.jpg', { at: 'first' });
    expect(first).not.toContain('-ss');
    expect(first).not.toContain('-sseof');
  });

  it('re-encodes a cut so it falls on the exact frame, keeping any sound, inside the long-edge cap', () => {
    const args = buildTrimArgs('/in.mp4', '/out.mp4', { startSeconds: 1.25, endSeconds: 3.5 });
    expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'));
    expect(args[args.indexOf('-ss') + 1]).toBe('1.250');
    expect(args[args.indexOf('-t') + 1]).toBe('2.250');
    expect(args).toEqual(expect.arrayContaining(['-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-c:a', 'aac']));
    expect(args).not.toContain('copy');
    expect(args[args.indexOf('-vf') + 1]).toBe(buildEdgeCapScaleFilter());
    expect(buildEdgeCapScaleFilter()).toContain(`min(${MEDIA_EDIT_MAX_EDGE},iw)`);

    // A cut to the end, or past the cap, still stops at the cap: a clip's header can claim any length.
    const toTheEnd = buildTrimArgs('/in.mp4', '/out.mp4', { startSeconds: 0, endSeconds: null });
    expect(toTheEnd).not.toContain('-ss');
    expect(toTheEnd[toTheEnd.indexOf('-t') + 1]).toBe(`${MEDIA_EDIT_MAX_INPUT_SECONDS}.000`);
    const pastTheCap = buildTrimArgs('/in.mp4', '/out.mp4', { startSeconds: 10, endSeconds: MEDIA_EDIT_MAX_INPUT_SECONDS + 30 });
    expect(pastTheCap[pastTheCap.indexOf('-t') + 1]).toBe(`${MEDIA_EDIT_MAX_INPUT_SECONDS - 10}.000`);
  });

  it('reserves for a cut’s output from its source’s size, within a floor and the bucket’s ceiling', () => {
    expect(clipOutputBudgetBytes(1024)).toBe(32 * 1024 * 1024);
    expect(clipOutputBudgetBytes(20 * 1024 * 1024)).toBe(60 * 1024 * 1024);
    expect(clipOutputBudgetBytes(240 * 1024 * 1024)).toBe(MEDIA_EDIT_CLIP_MAX_OUTPUT_BYTES);
    expect(clipOutputBudgetBytes(undefined)).toBe(MEDIA_EDIT_CLIP_MAX_OUTPUT_BYTES);
    expect(clipOutputBudgetBytes(12_345_678) % 1024).toBe(0);
    // Under generated_videos' own file limit (250 MiB), so what ffmpeg lets through is kept.
    expect(MEDIA_EDIT_CLIP_MAX_OUTPUT_BYTES).toBeLessThan(262_144_000);
  });
});

describe('media-edit on real clips', () => {
  it('reads a clip’s length, size and sound', async () => {
    const withSound = await probeFile(fixtures.redThenBlue);
    expect(withSound).toMatchObject({ width: 160, height: 90, hasVideo: true, hasAudio: true });
    expect(withSound.durationSeconds).toBeCloseTo(2, 1);

    const silent = await probeFile(fixtures.silent);
    expect(silent).toMatchObject({ width: 64, height: 36, hasVideo: true, hasAudio: false });

    const garbage = await probeFile(fixtures.garbage);
    expect(garbage.hasVideo).toBe(false);
  });

  it('reads a clip’s length and streams from ffmpeg’s own lines, not from what its metadata says', async () => {
    const probe = await probeFile(fixtures.forgedLength);
    expect(probe.durationSeconds).toBeCloseTo(75, 0);
    expect(probe.hasAudio).toBe(false);
    expect(() => assertMediaEditInput(probe)).toThrow(`this one is 75 s.`);
  });

  it('keeps a clip within the caps, and says why another is not', async () => {
    expect(assertMediaEditInput(await probeFile(fixtures.redThenBlue))).toBeCloseTo(2, 1);
    const tooLong = (() => { try { assertMediaEditInput(parseMediaEditProbe('')); } catch (error) { return error; } })();
    expect(tooLong).toBeInstanceOf(MediaEditInputError);

    const longProbe = await probeFile(fixtures.tooLong);
    expect(() => assertMediaEditInput(longProbe)).toThrow(MediaEditInputError);
    expect(() => assertMediaEditInput(longProbe)).toThrow(`Clips of up to ${MEDIA_EDIT_MAX_INPUT_SECONDS} s can be edited; this one is 61 s.`);
    const garbageProbe = await probeFile(fixtures.garbage);
    expect(() => assertMediaEditInput(garbageProbe)).toThrow('could not be read');
  });

  it('takes the first, the last, and a timed frame', async () => {
    const frame = (position: Parameters<typeof takeVideoFrame>[1]) => withInput(
      fixtures.redThenBlue,
      (input) => takeVideoFrame(input, position, async (made) => {
        expect(made).toMatchObject({ contentType: 'image/jpeg', extension: 'jpg' });
        expect(made.bytes).toBeGreaterThan(0);
        return readFile(made.path);
      }),
    );

    const first = await frame({ at: 'first' });
    expect((await sharp(first).metadata())).toMatchObject({ format: 'jpeg', width: 160, height: 90 });
    expect(isRed(await middleColour(first))).toBe(true);
    expect(isBlue(await middleColour(await frame({ at: 'last' })))).toBe(true);
    expect(isRed(await middleColour(await frame({ at: 'seconds', seconds: 0.5 })))).toBe(true);
    expect(isBlue(await middleColour(await frame({ at: 'seconds', seconds: 1.5 })))).toBe(true);
  });

  it('says nothing was found at a time past the clip’s end', async () => {
    await expect(withInput(fixtures.redThenBlue, (input) => takeVideoFrame(
      input,
      { at: 'seconds', seconds: 5 },
      async () => 'never',
    ))).rejects.toMatchObject({ name: 'MediaEditInputError', problem: 'out-of-range' });
  });

  it('cuts a part of the clip to the frame, keeping its sound', async () => {
    const cut = await withInput(fixtures.redThenBlue, (input) => trimVideo(
      input,
      { startSeconds: 0.5, endSeconds: 1.5 },
      async (made) => {
        expect(made).toMatchObject({ contentType: 'video/mp4', extension: 'mp4' });
        const copy = path.join(directory, 'cut.mp4');
        await writeFile(copy, await readFile(made.path));
        return copy;
      },
    ));
    const probe = await probeFile(cut);
    expect(probe.durationSeconds).toBeCloseTo(1, 1);
    expect(probe).toMatchObject({ width: 160, height: 90, hasAudio: true });
    const frameOf = (position: Parameters<typeof takeVideoFrame>[1]) => withInput(cut, (input) => takeVideoFrame(input, position, (made) => readFile(made.path)));
    expect(isRed(await middleColour(await frameOf({ at: 'first' })))).toBe(true);
    expect(isBlue(await middleColour(await frameOf({ at: 'last' })))).toBe(true);
  });

  it('cuts to the clip’s end, and a clip with no sound', async () => {
    const rest = await withInput(fixtures.redThenBlue, (input) => trimVideo(
      input,
      { startSeconds: 1, endSeconds: null },
      async (made) => {
        const copy = path.join(directory, 'rest.mp4');
        await writeFile(copy, await readFile(made.path));
        return copy;
      },
    ));
    expect((await probeFile(rest)).durationSeconds).toBeCloseTo(1, 1);
    const restFirst = await withInput(rest, (input) => takeVideoFrame(input, { at: 'first' }, (made) => readFile(made.path)));
    expect(isBlue(await middleColour(restFirst))).toBe(true);

    const silentCut = await withInput(fixtures.silent, (input) => trimVideo(
      input,
      { startSeconds: 1, endSeconds: 2 },
      async (made) => {
        const copy = path.join(directory, 'silent-cut.mp4');
        await writeFile(copy, await readFile(made.path));
        return copy;
      },
    ));
    expect(await probeFile(silentCut)).toMatchObject({ hasVideo: true, hasAudio: false });
  });

  it('brings a clip larger than the long edge down to it, and never scales one up', async () => {
    const cut = await withInput(fixtures.wide, (input) => trimVideo(input, { startSeconds: 0, endSeconds: null }, async (made) => {
      const copy = path.join(directory, 'wide-cut.mp4');
      await writeFile(copy, await readFile(made.path));
      return copy;
    }));
    expect(await probeFile(cut)).toMatchObject({ width: 1920, height: 1080 });
  });

  it('says a file ffmpeg cannot read is unreadable, in words for the creator', async () => {
    await expect(withInput(fixtures.garbage, (input) => trimVideo(
      input,
      { startSeconds: 0, endSeconds: 1 },
      async () => 'never',
    ))).rejects.toMatchObject({ name: 'MediaEditInputError', problem: 'unreadable' });
  });

  it('uploads an output from its file through supabase-js, byte for byte', async () => {
    const sent: Uint8Array[] = [];
    const client = createClient('http://storage.test', 'service-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
          sent.push(new Uint8Array(await new Response(init?.body).arrayBuffer()));
          return new Response(JSON.stringify({ Key: 'generated_videos/user-1/out.mp4', Id: 'id-1' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        },
      },
    });
    const original = await readFile(fixtures.redThenBlue);
    await withInput(fixtures.redThenBlue, (input) => trimVideo(input, { startSeconds: 0, endSeconds: null }, async (made) => {
      const bytes = await readFile(made.path);
      const { error } = await client.storage.from('generated_videos').upload('user-1/out.mp4', await mediaEditOutputBlob(made), {
        contentType: made.contentType,
        upsert: true,
      });
      expect(error).toBeNull();
      expect(sent).toHaveLength(1);
      // The request carries the file's bytes whole, whatever wraps them.
      expect(Buffer.from(sent[0]!).indexOf(bytes)).toBeGreaterThanOrEqual(0);
      expect(Buffer.from(sent[0]!).indexOf(original)).toBe(-1);
    }));
  });
});

describe('media-edit joins and tracks', () => {
  let tallBlue = '';
  let tone = '';
  beforeAll(() => {
    tallBlue = path.join(directory, 'tall-blue.mp4');
    encode(tallBlue, ['-f', 'lavfi', '-i', 'color=c=blue:s=90x160:r=25:d=1.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p']);
    tone = path.join(directory, 'tone.mp3');
    encode(tone, ['-f', 'lavfi', '-i', 'sine=frequency=880:duration=1', '-c:a', 'libmp3lame']);
  });

  async function staged(file: string, kind: 'video' | 'audio' = 'video') {
    const fd = openSync(file, 'r');
    const input = { path: file, leaseFd: fd };
    const probe = await probeMediaEditInput(input, kind);
    return { input: { ...input, probe }, close: () => closeSync(fd) };
  }

  async function copyOut(made: { path: string }, name: string) {
    const copy = path.join(directory, name);
    await writeFile(copy, await readFile(made.path));
    return copy;
  }

  it('fits a join to the first clip’s size and rate, inside the long-edge cap', () => {
    expect(joinFrameFor({ width: 160, height: 90, frameRate: 10 })).toEqual({ width: 160, height: 90, frameRate: 12 });
    expect(joinFrameFor({ width: 3840, height: 2160, frameRate: 29.97 })).toEqual({ width: 1920, height: 1080, frameRate: 29.97 });
    expect(joinFrameFor({ width: 1081, height: 1921, frameRate: 120 })).toEqual({ width: 1080, height: 1920, frameRate: 60 });
    expect(joinFrameFor({ width: null, height: null, frameRate: null })).toEqual({ width: 1080, height: 1920, frameRate: 30 });
  });

  it('makes a join longer than one clip’s cap at 1280 with a faster preset, so four clips of 60 s fit its time', () => {
    expect(joinEncodingFor(MEDIA_EDIT_MAX_INPUT_SECONDS)).toEqual({ maxEdge: MEDIA_EDIT_MAX_EDGE, preset: 'veryfast', crf: 20 });
    expect(joinEncodingFor(MEDIA_EDIT_MAX_INPUT_SECONDS + 0.5)).toEqual({ maxEdge: MEDIA_EDIT_JOIN_LONG_MAX_EDGE, preset: 'ultrafast', crf: 23 });
    expect(joinFrameFor({ width: 1080, height: 1920, frameRate: 30 }, MEDIA_EDIT_JOIN_LONG_MAX_EDGE))
      .toEqual({ width: 720, height: 1280, frameRate: 30 });
    const args = buildJoinArgs(
      [{ path: '/a.mp4', durationSeconds: 60, hasAudio: true }, { path: '/b.mp4', durationSeconds: 60, hasAudio: false }],
      '/o.mp4',
      { width: 720, height: 1280, frameRate: 30 },
      'fit',
      { preset: 'ultrafast', crf: 23 },
    );
    expect(args[args.indexOf('-preset') + 1]).toBe('ultrafast');
    expect(args[args.indexOf('-crf') + 1]).toBe('23');
  });

  it('joins clips of different shapes, rates and sound into one, in the order given', async () => {
    const first = await staged(fixtures.redThenBlue);
    const second = await staged(tallBlue);
    try {
      const joined = await joinVideos([first.input, second.input], (made) => copyOut(made, 'joined.mp4'));
      const probe = await probeFile(joined);
      expect(probe).toMatchObject({ width: 160, height: 90, hasAudio: true });
      expect(probe.durationSeconds).toBeCloseTo(3.5, 0);
      const frameAt = (seconds: number) => withInput(joined, (input) => takeVideoFrame(input, { at: 'seconds', seconds }, (made) => readFile(made.path)));
      expect(isRed(await middleColour(await frameAt(0.3)))).toBe(true);
      expect(isBlue(await middleColour(await frameAt(1.4)))).toBe(true);
      // The tall clip sits in the wide frame with black bars at its sides.
      const [r, g, b] = await (async () => {
        const picture = await frameAt(2.8);
        const { data, info } = await sharp(picture).raw().toBuffer({ resolveWithObject: true });
        const offset = (Math.floor(info.height / 2) * info.width + 5) * info.channels;
        return [data[offset]!, data[offset + 1]!, data[offset + 2]!];
      })();
      expect(r < 40 && g < 40 && b < 40).toBe(true);
      expect(isBlue(await middleColour(await frameAt(2.8)))).toBe(true);
    } finally {
      first.close();
      second.close();
    }
  });

  it('holds a clip’s last frame while its sound runs on, so the next clip starts with its own sound', async () => {
    // A picture of 1 s with a sound of 2 s: the container says 2 s.
    const shortPicture = path.join(directory, 'red-picture-long-sound.mp4');
    encode(shortPicture, [
      '-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=25:d=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    ]);
    const first = await staged(shortPicture);
    const second = await staged(tallBlue);
    try {
      expect(first.input.probe.durationSeconds).toBeCloseTo(2, 0);
      const joined = await joinVideos([first.input, second.input], (made) => copyOut(made, 'held-frame.mp4'));
      expect((await probeFile(joined)).durationSeconds).toBeCloseTo(3.5, 0);
      const frameAt = (seconds: number) => withInput(joined, (input) => takeVideoFrame(input, { at: 'seconds', seconds }, (made) => readFile(made.path)));
      // Still the first clip's picture while its sound plays; the second clip from 2 s.
      expect(isRed(await middleColour(await frameAt(1.6)))).toBe(true);
      expect(isBlue(await middleColour(await frameAt(2.6)))).toBe(true);
    } finally {
      first.close();
      second.close();
    }
  });

  it('refuses a join of one clip, or of more than it takes', async () => {
    const only = await staged(fixtures.silent);
    try {
      await expect(joinVideos([only.input], async () => 'never')).rejects.toMatchObject({ problem: 'out-of-range' });
      await expect(joinVideos(Array.from({ length: MEDIA_EDIT_JOIN_MAX_CLIPS + 1 }, () => only.input), async () => 'never'))
        .rejects.toMatchObject({ problem: 'out-of-range' });
    } finally {
      only.close();
    }
  });

  it('reads a track as a track, and never as a clip', async () => {
    const track = await staged(tone, 'audio');
    try {
      expect(track.input.probe).toMatchObject({ hasAudio: true, hasVideo: false });
      expect(() => assertMediaEditTrack(track.input.probe)).not.toThrow();
    } finally {
      track.close();
    }
    const asClip = await staged(tone, 'video');
    try {
      expect(asClip.input.probe).toMatchObject({ hasAudio: false, hasVideo: false });
    } finally {
      asClip.close();
    }
  });

  it('puts a track on a clip, in its sound’s place or over it, repeated or not, always at the clip’s length', async () => {
    const clip = await staged(fixtures.silent);
    const loud = await staged(fixtures.redThenBlue);
    const track = await staged(tone, 'audio');
    try {
      // The silent clip is 3 s and the tone 1 s: three whole plays, where -stream_loop never exits.
      for (const [source, options, name] of [
        [clip, { mode: 'replace', loop: true, trackVolume: 1 }, 'replaced-looped.mp4'],
        [clip, { mode: 'replace', loop: false, trackVolume: 0.5 }, 'replaced-once.mp4'],
        [loud, { mode: 'mix', loop: false, trackVolume: 1 }, 'mixed.mp4'],
      ] as const) {
        const made = await addAudioTrack(source.input, track.input, {
          clipSeconds: source.input.probe.durationSeconds!,
          clipHasAudio: source.input.probe.hasAudio,
          ...options,
        }, (output) => copyOut(output, name));
        const probe = await probeFile(made);
        expect(probe.hasAudio, name).toBe(true);
        expect(probe.durationSeconds, name).toBeCloseTo(source.input.probe.durationSeconds!, 0);
        expect(probe.width, name).toBe(source.input.probe.width);
      }
    } finally {
      clip.close();
      loud.close();
      track.close();
    }
  });

  /**
   * The clip with its video track's display matrix set to a quarter turn, as a phone writes a
   * portrait clip. The matrix is the track header's (`tkhd`) nine words after its times and sizes;
   * the source is written with its index first (`+faststart`), so the first `tkhd` found is that
   * header and never bytes of the picture.
   */
  function writeQuarterTurned(source: string, target: string) {
    const bytes = readFileSync(source);
    const at = bytes.indexOf(Buffer.from('tkhd'));
    const version = bytes[at + 4];
    // The box's own size before its type: 92 bytes in version 0, 104 in version 1.
    expect(bytes.readUInt32BE(at - 4)).toBe(version === 1 ? 104 : 92);
    const matrix = at + 4 + 4 + (version === 1 ? 32 : 20) + 8 + 8;
    [0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000].forEach((word, index) => bytes.writeInt32BE(word, matrix + index * 4));
    writeFileSync(target, bytes);
  }

  /** The mean loudness of a file's sound from `start` for `seconds`, in dB (about -91 for silence). */
  async function meanVolume(file: string, start: number, seconds: number): Promise<number> {
    const result = spawnSync(getFfmpegPath(), [
      '-hide_banner', '-nostdin', '-ss', String(start), '-t', String(seconds), '-i', file, '-af', 'volumedetect', '-f', 'null', '-',
    ], { encoding: 'utf8' });
    const mean = /mean_volume: (-?\d+(?:\.\d+)?) dB/.exec(result.stderr);
    if (!mean) throw new Error(`No loudness for ${file}: ${result.stderr.slice(-400)}`);
    return Number(mean[1]);
  }

  it('repeats a shorter track only when asked, at the volume asked, and mixes over the clip’s own sound', async () => {
    const clip = await staged(fixtures.silent);
    const loud = await staged(fixtures.redThenBlue);
    const track = await staged(tone, 'audio');
    const make = (source: typeof clip, options: { mode: 'replace' | 'mix'; loop: boolean; trackVolume: number }, name: string) => addAudioTrack(
      source.input,
      track.input,
      { clipSeconds: source.input.probe.durationSeconds!, clipHasAudio: source.input.probe.hasAudio, ...options },
      (output) => copyOut(output, name),
    );
    try {
      // The tone is 1 s and the clip 3 s: repeated, its last second has sound; played once, none.
      const looped = await make(clip, { mode: 'replace', loop: true, trackVolume: 1 }, 'loud-looped.mp4');
      const once = await make(clip, { mode: 'replace', loop: false, trackVolume: 1 }, 'loud-once.mp4');
      expect(await meanVolume(looped, 2.2, 0.6)).toBeGreaterThan(-40);
      expect(await meanVolume(once, 2.2, 0.6)).toBeLessThan(-80);
      // Half the volume is about 6 dB quieter.
      const half = await make(clip, { mode: 'replace', loop: false, trackVolume: 0.5 }, 'loud-half.mp4');
      const drop = (await meanVolume(once, 0.1, 0.6)) - (await meanVolume(half, 0.1, 0.6));
      expect(drop).toBeGreaterThan(4.5);
      expect(drop).toBeLessThan(7.5);
      // Over the clip's own tone, louder than the track in its place.
      const mixed = await make(loud, { mode: 'mix', loop: false, trackVolume: 1 }, 'loud-mixed.mp4');
      const replaced = await make(loud, { mode: 'replace', loop: false, trackVolume: 1 }, 'loud-replaced.mp4');
      expect((await meanVolume(mixed, 0.1, 0.6)) - (await meanVolume(replaced, 0.1, 0.6))).toBeGreaterThan(1);
    } finally {
      clip.close();
      loud.close();
      track.close();
    }
  });

  it('reads a phone clip stored on its side at the size it is shown, and joins it upright', async () => {
    // A wide clip turned a quarter, as a phone stores a portrait one. The turn is written into its
    // track header directly, so the clip is the same whichever ffmpeg build runs the test: one made
    // with `-display_rotation` and a stream copy was read unturned on CI's Linux build (6.1.1) and
    // turned on this Mac's (6.0).
    const turned = path.join(directory, 'turned.mp4');
    const wide = path.join(directory, 'turned-source.mp4');
    encode(wide, ['-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=10:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']);
    writeQuarterTurned(wide, turned);
    const first = await staged(turned);
    const second = await staged(tallBlue);
    try {
      expect(first.input.probe).toMatchObject({ width: 90, height: 160 });
      const joined = await joinVideos([first.input, second.input], (made) => copyOut(made, 'turned-joined.mp4'));
      expect(await probeFile(joined)).toMatchObject({ width: 90, height: 160 });
    } finally {
      first.close();
      second.close();
    }
    // Only the stream's own side data turns it: never a metadata value, nor another stream's.
    const described = (sideData: string) => [
      '  Duration: 00:00:01.00, start: 0.000000, bitrate: 7 kb/s',
      '  Stream #0:0[0x1](und): Video: h264 (High), yuv420p(progressive), 160x90 [SAR 1:1 DAR 16:9], 10 fps, 10 tbr',
      sideData,
      '  Stream #0:1[0x2](und): Audio: aac (LC), 48000 Hz, stereo, fltp',
      '    Side data:',
      '      displaymatrix: rotation of 90.00 degrees',
    ].join('\n');
    expect(parseMediaEditProbe(described('    Metadata:\n      handler_name    : displaymatrix: rotation of 90.00 degrees'))).toMatchObject({ width: 160, height: 90 });
    expect(parseMediaEditProbe(described('    Side data:\n      displaymatrix: rotation of -90.00 degrees'))).toMatchObject({ width: 90, height: 160 });
    expect(parseMediaEditProbe(described('    Side data:\n      displaymatrix: rotation of 180.00 degrees'))).toMatchObject({ width: 160, height: 90 });
    // The `rotate` tag older builds print in the stream's metadata turns it too, but only its own.
    expect(parseMediaEditProbe(described('    Metadata:\n      rotate          : 90'))).toMatchObject({ width: 90, height: 160 });
    expect(parseMediaEditProbe(described('    Metadata:\n      comment         : rotate          : 90'))).toMatchObject({ width: 160, height: 90 });
    // Where a clip has both, its display matrix is what ffmpeg turns it by.
    expect(parseMediaEditProbe(described('    Metadata:\n      rotate          : 90\n    Side data:\n      displaymatrix: rotation of 180.00 degrees'))).toMatchObject({ width: 160, height: 90 });
  });

  it('crops a clip of another shape to fill the frame when asked, with no bars', async () => {
    const first = await staged(fixtures.redThenBlue);
    const second = await staged(tallBlue);
    try {
      const joined = await joinVideos([first.input, second.input], (made) => copyOut(made, 'filled.mp4'), 'fill');
      const picture = await withInput(joined, (input) => takeVideoFrame(input, { at: 'seconds', seconds: 2.8 }, (made) => readFile(made.path)));
      const { data, info } = await sharp(picture).raw().toBuffer({ resolveWithObject: true });
      const offset = (Math.floor(info.height / 2) * info.width + 5) * info.channels;
      // Where the fitted join has a black bar, the filled one is the clip's own blue.
      expect(isBlue([data[offset]!, data[offset + 1]!, data[offset + 2]!])).toBe(true);
    } finally {
      first.close();
      second.close();
    }
  });

  it('builds a track’s input as a track container and a mix only over a clip that has sound', () => {
    const args = buildAudioTrackArgs('/clip.mp4', '/track.mp3', '/out.mp4', { clipSeconds: 90, clipHasAudio: false, mode: 'mix', loop: true, trackVolume: 5 });
    const trackInput = args.lastIndexOf('-i');
    expect(args.slice(trackInput - 4, trackInput)).toEqual(['-protocol_whitelist', 'file', '-format_whitelist', TRACK_DEMUXERS]);
    // Repeated inside the graph, never with -stream_loop (ffmpeg 6 hangs on a loop ending at the cut).
    expect(args).not.toContain('-stream_loop');
    const graph = args[args.indexOf('-filter_complex') + 1]!;
    expect(graph).toContain(`aloop=loop=-1:size=${MEDIA_EDIT_MAX_INPUT_SECONDS * 48000}`);
    expect(graph).toContain('volume=2.00');
    expect(buildAudioTrackArgs('/c.mp4', '/t.mp3', '/o.mp4', { clipSeconds: 3, clipHasAudio: true, mode: 'mix', loop: false, trackVolume: 1 })
      [args.indexOf('-filter_complex') + 1]).not.toContain('aloop');
    expect(graph).not.toContain('amix');
    const mixed = buildAudioTrackArgs('/c.mp4', '/t.mp3', '/o.mp4', { clipSeconds: 3, clipHasAudio: true, mode: 'mix', loop: false, trackVolume: 1 });
    expect(mixed[mixed.indexOf('-filter_complex') + 1]).toContain('amix=inputs=2:duration=first:normalize=0');
    // The result never runs past the cap, whatever length the clip was read as.
    expect(args[args.indexOf('-t') + 1]).toBe(`${MEDIA_EDIT_MAX_INPUT_SECONDS}.000`);
  });
});

describe('withOwnedStoredClip', () => {
  const OWNED = 'generated_videos/user-1/workflow-input-1-clip.mp4';

  function storage(options: { size?: number | null; infoError?: { message: string; status?: number }; signError?: boolean } = {}) {
    const calls: string[] = [];
    const supabase = {
      storage: {
        from: (bucket: string) => ({
          info: async (filePath: string) => {
            calls.push(`info ${bucket}/${filePath}`);
            return options.infoError
              ? { data: null, error: options.infoError }
              : { data: options.size === null ? {} : { size: options.size ?? 1024 }, error: null };
          },
          createSignedUrl: async (filePath: string, seconds: number) => {
            calls.push(`sign ${bucket}/${filePath} ${seconds}`);
            return options.signError
              ? { data: null, error: { message: 'down' } }
              : { data: { signedUrl: `https://project.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?token=t` }, error: null };
          },
        }),
      },
    } as unknown as SupabaseClient;
    return { supabase, calls };
  }

  function stages(file: string) {
    const cleanup = vi.fn(async () => {});
    const fd = openSync(file, 'r');
    stagedRemoteMedia.stageAllowlistedRemoteMedia.mockResolvedValueOnce({
      filePath: file,
      readerLeaseFd: fd,
      contentLength: null,
      contentType: 'video/mp4',
      sourceName: 'clip.mp4',
      cleanup: async () => { await cleanup(); closeSync(fd); },
    });
    return cleanup;
  }

  it('holds a clip storage gives no size for to the budget left, and counts it at its real size', async () => {
    const { supabase } = storage({ size: null });
    stages(fixtures.redThenBlue);
    let staged: MediaEditInput | null = null;
    await withOwnedStoredClip(
      { supabase, userId: 'user-1', link: OWNED, allowedBuckets: ['generated_videos'], maxBytes: 5_000_000, overBudgetMessage: 'Over the join budget.' },
      async (input) => { staged = input; },
    );
    expect(stagedRemoteMedia.stageAllowlistedRemoteMedia).toHaveBeenCalledWith(expect.objectContaining({ maxBytes: 5_000_000 }));
    expect((staged as MediaEditInput | null)?.bytes).toBe(statSync(fixtures.redThenBlue).size);

    // Refused by the stager for its size, it is over the budget, in the budget's words.
    stagedRemoteMedia.stageAllowlistedRemoteMedia.mockRejectedValueOnce(new RemoteMediaSecurityError('Remote media exceeds the allowed size.', { status: 413 }));
    await expect(withOwnedStoredClip(
      { supabase, userId: 'user-1', link: OWNED, allowedBuckets: ['generated_videos'], maxBytes: 10, overBudgetMessage: 'Over the join budget.' },
      async () => 'never',
    )).rejects.toMatchObject({ problem: 'too-large', message: 'Over the join budget.' });
  });

  it('stages a clip of the account’s own through a short link from its own storage, and lets it go after', async () => {
    const { supabase, calls } = storage();
    const cleanup = stages(fixtures.redThenBlue);
    let staged: MediaEditInput | null = null;
    const probe = await withOwnedStoredClip(
      { supabase, userId: 'user-1', link: OWNED, allowedBuckets: ['generated_videos'] },
      (input) => { staged = input; return probeMediaEditInput(input); },
    );
    expect(probe.hasVideo).toBe(true);
    expect(calls).toEqual([
      'info generated_videos/user-1/workflow-input-1-clip.mp4',
      'sign generated_videos/user-1/workflow-input-1-clip.mp4 600',
    ]);
    // Staged in room for the file storage says it is, which the work is told.
    expect(stagedRemoteMedia.stageAllowlistedRemoteMedia).toHaveBeenCalledWith({
      url: 'https://project.supabase.co/storage/v1/object/sign/generated_videos/user-1/workflow-input-1-clip.mp4?token=t',
      kind: 'video',
      maxBytes: 1024,
    });
    expect(staged).toMatchObject({ bytes: 1024 });
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('reads a signed link of the account’s own file as that file', async () => {
    const { supabase, calls } = storage();
    stages(fixtures.silent);
    await withOwnedStoredClip({
      supabase,
      userId: 'user-1',
      link: 'https://project.supabase.co/storage/v1/object/sign/generated_videos/user-1/render.mp4?token=old',
      allowedBuckets: ['generated_videos'],
    }, async () => null);
    expect(calls[0]).toBe('info generated_videos/user-1/render.mp4');
  });

  it('never reads another account’s file, a bucket it was not given, or a link from elsewhere', async () => {
    for (const link of [
      'generated_videos/user-2/clip.mp4',
      'post_media/user-1/clip.mp4',
      'https://example.com/clip.mp4',
      'generated_videos/user-1/../user-2/clip.mp4',
    ]) {
      const { supabase, calls } = storage();
      await expect(withOwnedStoredClip({ supabase, userId: 'user-1', link, allowedBuckets: ['generated_videos'] }, async () => null))
        .rejects.toMatchObject({ name: 'MediaEditInputError', problem: 'not-owned' });
      expect(calls).toEqual([]);
    }
    expect(stagedRemoteMedia.stageAllowlistedRemoteMedia).not.toHaveBeenCalled();
  });

  it('refuses a clip larger than an upload may be before reading a byte of it', async () => {
    const { supabase, calls } = storage({ size: MEDIA_EDIT_MAX_INPUT_BYTES + 1 });
    await expect(withOwnedStoredClip({ supabase, userId: 'user-1', link: OWNED, allowedBuckets: ['generated_videos'] }, async () => null))
      .rejects.toMatchObject({ problem: 'too-large' });
    expect(calls).toHaveLength(1);
  });

  it('says a clip gone from storage is gone, and leaves anything else storage says to be tried again', async () => {
    const missing = storage({ infoError: { message: 'Object not found', status: 404 } });
    await expect(withOwnedStoredClip({ supabase: missing.supabase, userId: 'user-1', link: OWNED, allowedBuckets: ['generated_videos'] }, async () => null))
      .rejects.toMatchObject({ problem: 'unreadable' });

    const down = storage({ infoError: { message: 'upstream connect error', status: 503 } });
    const error = await withOwnedStoredClip({ supabase: down.supabase, userId: 'user-1', link: OWNED, allowedBuckets: ['generated_videos'] }, async () => null)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(MediaEditInputError);

    const unsigned = storage({ signError: true });
    await expect(withOwnedStoredClip({ supabase: unsigned.supabase, userId: 'user-1', link: OWNED, allowedBuckets: ['generated_videos'] }, async () => null))
      .rejects.not.toBeInstanceOf(MediaEditInputError);
  });

  it('tells a staging refusal of the file from storage answering busy', async () => {
    const { supabase } = storage();
    stagedRemoteMedia.stageAllowlistedRemoteMedia.mockRejectedValueOnce(new RemoteMediaSecurityError('Remote media exceeds the allowed size.'));
    await expect(withOwnedStoredClip({ supabase, userId: 'user-1', link: OWNED, allowedBuckets: ['generated_videos'] }, async () => null))
      .rejects.toMatchObject({ problem: 'too-large' });

    stagedRemoteMedia.stageAllowlistedRemoteMedia.mockRejectedValueOnce(new RemoteMediaSecurityError('Remote media request failed with status 503.', { status: 503 }));
    const busy = await withOwnedStoredClip({ supabase, userId: 'user-1', link: OWNED, allowedBuckets: ['generated_videos'] }, async () => null)
      .catch((caught: unknown) => caught);
    expect(busy).toBeInstanceOf(RemoteMediaSecurityError);
  });
});

describe('media-edit splits', () => {
  it('finds the cut between two shots, and none in a clip of one', async () => {
    await withInput(fixtures.redThenBlue, async (input) => {
      expect(await findSceneCut(input, 2)).toBeCloseTo(1, 1);
    });
    await withInput(fixtures.silent, async (input) => {
      expect(await findSceneCut(input, 3)).toBeNull();
    });
  });

  it('reads only the scene filter’s own lines, never a title that looks like one', () => {
    const log = [
      '    title           : [Parsed_metadata_1 @ 0x1] frame:3 pts:3 pts_time:0.9',
      '                    : [Parsed_metadata_1 @ 0x1] lavfi.scene_score=0.990000',
      '[Parsed_metadata_2 @ 0xabc] frame:12   pts:6144    pts_time:1.2',
      '[Parsed_metadata_2 @ 0xabc] lavfi.scene_score=0.800000',
    ].join('\n');
    expect(parseSceneScan(log)).toEqual([{ seconds: 1.2, score: 0.8 }]);
    // The scan reads the clip as a clip, at a small size, up to the cap.
    const args = buildSceneScanArgs('/clip.mp4');
    expect(args.slice(args.indexOf('-i') - LOCAL_VIDEO_INPUT_OPTIONS.length, args.indexOf('-i'))).toEqual(LOCAL_VIDEO_INPUT_OPTIONS);
    expect(args[args.indexOf('-t') + 1]).toBe(`${MEDIA_EDIT_MAX_INPUT_SECONDS}.000`);
  });

  it('cuts at the strongest change, never within half a second of either end', () => {
    const scores = [
      { seconds: 0.2, score: 0.95 },
      { seconds: 2, score: 0.4 },
      { seconds: 3.1, score: 0.7 },
      { seconds: 4.8, score: 0.99 },
      { seconds: 4, score: 0.1 },
    ];
    expect(pickSceneCut(scores, 5)).toBe(3.1);
    expect(pickSceneCut([{ seconds: 2, score: 0.29 }], 5)).toBeNull();
    expect(pickSceneCut([], 5)).toBeNull();
  });

  async function splitParts(file: string, cutSeconds: number, clipSeconds: number) {
    let after: Buffer | null = null;
    const before = await withInput(file, (input) => splitVideo(input, cutSeconds, clipSeconds, {
      after: async (part) => { after = await readFile(part.path); },
      before: (part) => readFile(part.path),
    }));
    return { before, after: after as Buffer | null };
  }

  it('splits a clip at its cut into the part before and the part after, each with its own picture and sound', async () => {
    const made = await splitParts(fixtures.redThenBlue, 1, 2);
    const parts: Record<'before' | 'after', string> = { before: path.join(directory, 'split-before.mp4'), after: path.join(directory, 'split-after.mp4') };
    await writeFile(parts.before, made.before);
    await writeFile(parts.after, made.after!);
    for (const name of ['before', 'after'] as const) {
      const probe = await probeFile(parts[name]);
      expect(probe.durationSeconds, name).toBeCloseTo(1, 0);
      expect(probe.hasAudio, name).toBe(true);
      const frame = await withInput(parts[name], (input) => takeVideoFrame(input, { at: 'seconds', seconds: 0.5 }, (out) => readFile(out.path)));
      expect(name === 'before' ? isRed(await middleColour(frame)) : isBlue(await middleColour(frame)), name).toBe(true);
    }
  });

  it('refuses a cut that would leave less than half a second on a side', async () => {
    const never = { after: async () => undefined, before: async () => 'never' };
    await withInput(fixtures.redThenBlue, async (input) => {
      await expect(splitVideo(input, MEDIA_EDIT_SPLIT_MIN_PART_SECONDS - 0.1, 2, never)).rejects.toMatchObject({ problem: 'out-of-range' });
      await expect(splitVideo(input, 1.7, 2, never)).rejects.toMatchObject({ problem: 'out-of-range' });
    });
  });

  it('makes its parts one after the other, never holding more scratch room than one trim and its check', async () => {
    scratchRoom.most = 0;
    const bytes = statSync(fixtures.redThenBlue).size;
    await withInput(fixtures.redThenBlue, (input) => splitVideo({ ...input, bytes }, 1, 2, {
      after: async () => undefined,
      before: async () => undefined,
    }));
    // A part's room (as a trim's) and its first-frame check, never two parts' at once.
    expect(scratchRoom.most).toBeLessThanOrEqual(clipOutputBudgetBytes(bytes) + MEDIA_EDIT_FRAME_MAX_OUTPUT_BYTES);
    expect(scratchRoom.most).toBeLessThan(2 * clipOutputBudgetBytes(bytes));
  });

  it('cuts where the new shot starts, never giving a part a frame of the other, at 24 fps', async () => {
    // 49 red frames then blue at 24 fps: the blue starts at 2.041667 s, which ffmpeg prints as
    // 2.04167 and the nearest millisecond, 2.042, puts on the red side of the cut.
    const shots = path.join(directory, 'red-49-then-blue-24fps.mp4');
    encode(shots, [
      '-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=24:d=2.0416667',
      '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=24:d=1',
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]',
      '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    ]);
    const cut = await withInput(shots, async (input) => {
      const probe = await probeMediaEditInput(input);
      return findSceneCut(input, probe.durationSeconds!, probe.frameRate);
    });
    expect(cut).not.toBeNull();
    expect(cut!).toBeLessThan(49 / 24);
    expect(cut!).toBeGreaterThan(48 / 24);
    const made = await splitParts(shots, cut!, 49 / 24 + 1);
    const parts = { before: path.join(directory, 'shots-before.mp4'), after: path.join(directory, 'shots-after.mp4') };
    await writeFile(parts.before, made.before);
    await writeFile(parts.after, made.after!);
    const lastOfBefore = await withInput(parts.before, (input) => takeVideoFrame(input, { at: 'last' }, (out) => readFile(out.path)));
    const firstOfAfter = await withInput(parts.after, (input) => takeVideoFrame(input, { at: 'first' }, (out) => readFile(out.path)));
    expect(isRed(await middleColour(lastOfBefore))).toBe(true);
    expect(isBlue(await middleColour(firstOfAfter))).toBe(true);
    // Half a frame before the found frame, rounded down: never the nearest millisecond.
    expect(pickSceneCut([{ seconds: 2.04167, score: 0.9 }], 5, 24)).toBe(2.02);
    expect(pickSceneCut([{ seconds: 2.04167, score: 0.9 }], 5)).toBe(2.041);
  });

  it('keeps no part with no picture: a cut where the sound outlasts the picture', async () => {
    // A picture of 1 s with a sound of 3 s: the container says 3 s.
    const shortPicture = path.join(directory, 'split-short-picture.mp4');
    encode(shortPicture, [
      '-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=10:d=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    ]);
    const kept = vi.fn();
    await withInput(shortPicture, async (input) => {
      await expect(splitVideo(input, 2, 3, { after: kept, before: kept })).rejects.toMatchObject({
        problem: 'out-of-range',
        message: 'The part after the cut has no picture. Split the clip at another point.',
      });
    });
    expect(kept).not.toHaveBeenCalled();
  });
});
