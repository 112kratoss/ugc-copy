// @vitest-environment node
// Node's Blob, which an output is uploaded through: jsdom's has no stream().
import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, rmSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  MEDIA_EDIT_CLIP_TIMEOUT_MS,
  MEDIA_EDIT_FRAME_TIMEOUT_MS,
  MEDIA_EDIT_JOIN_MAX_INPUT_BYTES,
  MEDIA_EDIT_JOIN_TIMEOUT_MS,
  MEDIA_EDIT_MAX_INPUT_SECONDS,
  probeMediaEditInput,
} from '@/lib/media-edit';
import { getFfmpegPath } from '@/lib/video-poster';
import {
  createCanvasEdge,
  createWorkflowNode,
  normalizeWorkflowGraph,
  WORKFLOW_UTILITY_MAX_INPUT_SECONDS,
  type AudioInputNodeData,
  type VideoAudioNodeData,
  type VideoFrameNodeData,
  type VideoInputNodeData,
  type VideoSplitNodeData,
  type VideoTrimNodeData,
  type WorkflowCanvasGraph,
  type WorkflowHandleType,
  type WorkflowNodeKind,
} from '@/lib/workflow-canvas';
import {
  executeWorkflowUtilityNode,
  latestWorkflowUtilityStepStartMs,
  workflowUtilityFfmpegDeadlineMs,
  WorkflowUtilityStepOutOfTimeError,
  WORKFLOW_OUTPUT_FILE_PREFIX,
  WORKFLOW_WORKER_INVOCATION_MS,
  workflowUtilityOutputPath,
  workflowUtilityStepTimeLimitMs,
} from '@/lib/workflow-utility-steps';

// The clip is staged as staged-remote-media stages any (its tests fetch through it); here it is a fixture.
const stagedRemoteMedia = vi.hoisted(() => ({ stageAllowlistedRemoteMedia: vi.fn() }));
vi.mock('@/lib/staged-remote-media', () => stagedRemoteMedia);

const sceneScan = vi.hoisted(() => ({ outOfTime: false }));
vi.mock('@/lib/media-edit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/media-edit')>();
  return {
    ...actual,
    findSceneCut: async (...args: Parameters<typeof actual.findSceneCut>) => {
      if (sceneScan.outOfTime) throw new actual.MediaEditInputError('too-slow', 'This clip took too long to look through for its cut. Set a time to split it at.');
      return actual.findSceneCut(...args);
    },
  };
});

// This file's staging keeps to a root of its own. The capacity scan of a shared root opens other
// files' workspaces, and one removed under it reads as unsafe (a race in staging-workspace.ts):
// with many cuts here, a run of the whole suite could meet it.
const ownTmp = mkdtempSync(path.join(os.tmpdir(), 'utility-steps-staging-'));
process.env.TMPDIR = ownTmp;
afterAll(() => rmSync(ownTmp, { recursive: true, force: true }));

let directory: string;
let redThenBlue = '';
let tooLong = '';
let tallGreen = '';
let tone = '';

function encode(file: string, args: string[]) {
  const result = spawnSync(getFfmpegPath(), ['-hide_banner', '-loglevel', 'error', ...args, '-y', file], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Could not encode the fixture ${file}: ${result.stderr}`);
}

beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'workflow-utility-steps-test-'));
  redThenBlue = path.join(directory, 'red-then-blue.mp4');
  encode(redThenBlue, [
    '-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=10:d=1',
    '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10:d=1',
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]',
    '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
  ]);
  tooLong = path.join(directory, 'too-long.mp4');
  encode(tooLong, ['-f', 'lavfi', '-i', `color=c=black:s=32x18:r=1:d=${MEDIA_EDIT_MAX_INPUT_SECONDS + 15}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p']);
  tallGreen = path.join(directory, 'tall-green.mp4');
  encode(tallGreen, ['-f', 'lavfi', '-i', 'color=c=lime:s=90x160:r=25:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p']);
  tone = path.join(directory, 'tone.mp3');
  encode(tone, ['-f', 'lavfi', '-i', 'sine=frequency=880:duration=1', '-c:a', 'libmp3lame']);
}, 60_000);

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

afterEach(() => {
  vi.clearAllMocks();
});

/** The fixture as the stager hands a clip over: a file and the lease that holds it open. */
function stages(file: string) {
  const cleanup = vi.fn();
  stagedRemoteMedia.stageAllowlistedRemoteMedia.mockImplementationOnce(async () => {
    const fd = openSync(file, 'r');
    return {
      filePath: file,
      readerLeaseFd: fd,
      contentLength: null,
      contentType: 'video/mp4',
      sourceName: path.basename(file),
      cleanup: async () => { cleanup(); closeSync(fd); },
    };
  });
  return cleanup;
}

type Upload = { bucket: string; filePath: string; bytes: Buffer; options: Record<string, unknown> };

/** Storage with the clip in it: what the step reads, links, and keeps; and the account's count of edits. */
function storage(options: {
  uploadError?: { message: string; status?: number; statusCode?: string };
  rateLimited?: boolean;
  guest?: boolean;
  /** A file's size as storage reads it, by its path in its bucket; 4 KiB otherwise. */
  sizes?: Record<string, number>;
} = {}) {
  const calls: string[] = [];
  const uploads: Upload[] = [];
  const counted: Array<Record<string, unknown>> = [];
  const refunded: Array<Record<string, unknown>> = [];
  const supabase = {
    auth: {
      admin: {
        getUserById: async (id: string) => ({ data: { user: { id, is_anonymous: options.guest === true } }, error: null }),
      },
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'refund_backend_rate_limit') {
        refunded.push(args);
        return { data: true, error: null };
      }
      if (name !== 'check_backend_rate_limit') throw new Error(`Unexpected RPC ${name}`);
      counted.push(args);
      return {
        data: options.rateLimited
          ? { allowed: false, limit: 40, remaining: 0, retryAfterSeconds: 150, resetAt: '2026-12-02T10:10:00.000Z' }
          : { allowed: true, limit: 40, remaining: 39, retryAfterSeconds: 0, resetAt: '2026-12-02T10:10:00.000Z' },
        error: null,
      };
    },
    storage: {
      from: (bucket: string) => ({
        info: async (filePath: string) => {
          calls.push(`info ${bucket}/${filePath}`);
          return { data: { size: options.sizes?.[`${bucket}/${filePath}`] ?? 4096 }, error: null };
        },
        createSignedUrl: async (filePath: string) => {
          calls.push(`sign ${bucket}/${filePath}`);
          return { data: { signedUrl: `https://project.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?token=t` }, error: null };
        },
        upload: async (filePath: string, body: Blob, uploadOptions: Record<string, unknown>) => {
          calls.push(`upload ${bucket}/${filePath}`);
          if (options.uploadError) return { data: null, error: options.uploadError };
          uploads.push({ bucket, filePath, bytes: Buffer.from(await body.arrayBuffer()), options: uploadOptions });
          return { data: { path: filePath }, error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;
  return { supabase, calls, uploads, counted, refunded };
}

/** An uploaded clip into one step of `kind`, set as `data` says. */
function graphWith(kind: Extract<WorkflowNodeKind, 'video-frame' | 'video-trim'>, data: Partial<VideoFrameNodeData & VideoTrimNodeData> = {}, clip: Partial<VideoInputNodeData> = {}) {
  const input = createWorkflowNode('video-input', { x: 0, y: 0 });
  const step = createWorkflowNode(kind, { x: 300, y: 0 });
  const graph = normalizeWorkflowGraph({
    nodes: [
      {
        ...input,
        data: {
          ...(input.data as VideoInputNodeData),
          storagePath: 'generated_videos/user-1/workflow-input-1-clip.mp4',
          videoUrl: 'https://project.supabase.co/storage/v1/object/sign/generated_videos/user-1/workflow-input-1-clip.mp4?token=t',
          durationSeconds: 2,
          ...clip,
        },
      },
      { ...step, data: { ...step.data, ...data } },
    ],
    edges: [createCanvasEdge(input.id, 'video', step.id, 'video')],
  });
  return { graph, node: graph.nodes.find((node) => node.id === step.id)!, input: graph.nodes.find((node) => node.id === input.id)! };
}

function run(params: { supabase: SupabaseClient; graph: WorkflowCanvasGraph; nodeId: string }) {
  return executeWorkflowUtilityNode({
    supabase: params.supabase,
    userId: 'user-1',
    runId: 'run-1',
    node: params.graph.nodes.find((node) => node.id === params.nodeId)!,
    graph: params.graph,
  });
}

async function middleColour(picture: Buffer): Promise<[number, number, number]> {
  const { data, info } = await sharp(picture).raw().toBuffer({ resolveWithObject: true });
  const offset = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels;
  return [data[offset]!, data[offset + 1]!, data[offset + 2]!];
}

describe('executeWorkflowUtilityNode', () => {
  it('holds the canvas to the cap the server holds a run to', () => {
    expect(WORKFLOW_UTILITY_MAX_INPUT_SECONDS).toBe(MEDIA_EDIT_MAX_INPUT_SECONDS);
  });

  it('keeps a step’s output in the account’s folder, named for its run and its step', () => {
    expect(workflowUtilityOutputPath({ userId: 'user-1', runId: 'run-1', nodeId: 'video-frame-ab12', extension: 'jpg' }))
      .toBe(`user-1/${WORKFLOW_OUTPUT_FILE_PREFIX}run-1-video-frame-ab12.jpg`);
    // Nothing a node id holds can leave the file name.
    expect(workflowUtilityOutputPath({ userId: 'user-1', runId: 'run-1', nodeId: '../../user-2/x', extension: 'mp4' }))
      .toBe(`user-1/${WORKFLOW_OUTPUT_FILE_PREFIX}run-1-______user-2_x.mp4`);
  });

  it('takes the clip’s last frame and keeps it as a picture of the account’s', async () => {
    const { supabase, calls, uploads } = storage();
    const cleanup = stages(redThenBlue);
    const { graph, node, input } = graphWith('video-frame', { position: 'last' });

    const result = await run({ supabase, graph, nodeId: node.id });

    const filePath = `user-1/${WORKFLOW_OUTPUT_FILE_PREFIX}run-1-${node.id}.jpg`;
    expect(result).toEqual({
      status: 'succeeded',
      input_snapshot: { sourceNodeId: input.id, position: 'last' },
      output_snapshot: {
        outputUrl: `generated_images/${filePath}`,
        outputKind: 'image',
        bytes: uploads[0]!.bytes.length,
        clipSeconds: 2,
      },
    });
    // The clip is read by its stored name, never by the link the canvas holds.
    expect(calls).toEqual([
      'info generated_videos/user-1/workflow-input-1-clip.mp4',
      'sign generated_videos/user-1/workflow-input-1-clip.mp4',
      `upload generated_images/${filePath}`,
    ]);
    expect(uploads[0]).toMatchObject({ bucket: 'generated_images', filePath, options: { contentType: 'image/jpeg', upsert: true } });
    const [r, g, b] = await middleColour(uploads[0]!.bytes);
    expect(b > 180 && r < 80 && g < 80).toBe(true);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('takes a frame at a time into the clip', async () => {
    const { supabase, uploads } = storage();
    stages(redThenBlue);
    const { graph, node } = graphWith('video-frame', { position: 'at', atSeconds: 0.5 });

    const result = await run({ supabase, graph, nodeId: node.id });

    expect(result).toMatchObject({ status: 'succeeded', input_snapshot: { position: 'at', atSeconds: 0.5 } });
    const [r, g, b] = await middleColour(uploads[0]!.bytes);
    expect(r > 180 && g < 80 && b < 80).toBe(true);
  });

  it('cuts a part of the clip and keeps it as a clip of the account’s, with its length', async () => {
    const { supabase, uploads } = storage();
    stages(redThenBlue);
    const { graph, node } = graphWith('video-trim', { startSeconds: 0.5, endSeconds: 1.5 });

    const result = await run({ supabase, graph, nodeId: node.id });

    const filePath = `user-1/${WORKFLOW_OUTPUT_FILE_PREFIX}run-1-${node.id}.mp4`;
    expect(result).toMatchObject({
      status: 'succeeded',
      input_snapshot: { startSeconds: 0.5, endSeconds: 1.5 },
      output_snapshot: { outputUrl: `generated_videos/${filePath}`, outputKind: 'video', clipSeconds: 2, durationSeconds: 1 },
    });
    expect(uploads[0]).toMatchObject({ bucket: 'generated_videos', filePath, options: { contentType: 'video/mp4', upsert: true } });
    const copy = path.join(directory, 'uploaded-cut.mp4');
    await writeFile(copy, uploads[0]!.bytes);
    const fd = openSync(copy, 'r');
    try {
      expect((await probeMediaEditInput({ path: copy, leaseFd: fd })).durationSeconds).toBeCloseTo(1, 1);
    } finally {
      closeSync(fd);
    }
  });

  it('keeps a trim that runs past the clip to the clip’s end', async () => {
    const { supabase } = storage();
    stages(redThenBlue);
    const { graph, node } = graphWith('video-trim', { startSeconds: 1, endSeconds: 5 });

    expect(await run({ supabase, graph, nodeId: node.id })).toMatchObject({
      status: 'succeeded',
      output_snapshot: { durationSeconds: 1 },
    });
  });

  it('ends a step whose time or range is outside the clip, measured, in words for the creator', async () => {
    for (const [kind, data, message] of [
      ['video-frame', { position: 'at', atSeconds: 5 }, 'The clip is 2 s long. Pick a time inside it.'],
      ['video-trim', { startSeconds: 3, endSeconds: null }, 'The clip is 2 s long. Start the trim inside it.'],
    ] as const) {
      const { supabase, uploads } = storage();
      stages(redThenBlue);
      // The canvas thought the clip longer: the server reads it.
      const { graph, node } = graphWith(kind, data, { durationSeconds: 30 });
      expect(await run({ supabase, graph, nodeId: node.id })).toEqual({
        status: 'failed',
        input_snapshot: expect.any(Object),
        error_message: message,
      });
      expect(uploads).toEqual([]);
    }
  });

  it('refuses a clip longer than the cap by its measured length', async () => {
    const { supabase, uploads } = storage();
    stages(tooLong);
    const { graph, node } = graphWith('video-trim', { startSeconds: 0, endSeconds: 5 }, { durationSeconds: 5 });

    expect(await run({ supabase, graph, nodeId: node.id })).toMatchObject({
      status: 'failed',
      error_message: `Clips of up to ${MEDIA_EDIT_MAX_INPUT_SECONDS} s can be edited; this one is ${MEDIA_EDIT_MAX_INPUT_SECONDS + 15} s.`,
    });
    expect(uploads).toEqual([]);
  });

  it('never reads a clip that is not the account’s own', async () => {
    const { supabase, calls } = storage();
    const { graph, node } = graphWith('video-frame', {}, {
      storagePath: 'generated_videos/user-2/workflow-input-1-clip.mp4',
      videoUrl: 'https://project.supabase.co/storage/v1/object/sign/generated_videos/user-2/workflow-input-1-clip.mp4?token=t',
    });

    expect(await run({ supabase, graph, nodeId: node.id })).toMatchObject({
      status: 'failed',
      error_message: 'This clip is not one of your files. Connect a clip you uploaded or made.',
    });
    expect(calls).toEqual([]);
    expect(stagedRemoteMedia.stageAllowlistedRemoteMedia).not.toHaveBeenCalled();
  });

  it('says what it is missing when no clip, or a clip with no video yet, is connected', async () => {
    const { supabase, calls } = storage();
    const lone = normalizeWorkflowGraph({ nodes: [createWorkflowNode('video-trim', { x: 0, y: 0 })], edges: [] });
    expect(await run({ supabase, graph: lone, nodeId: lone.nodes[0]!.id })).toMatchObject({
      status: 'failed',
      error_message: 'The connected clip has no video yet. Run or upload it first.',
    });

    const { graph, node } = graphWith('video-frame', {}, { storagePath: null, videoUrl: null });
    expect(await run({ supabase, graph, nodeId: node.id })).toMatchObject({
      status: 'failed',
      error_message: 'Video input has no video yet. Run or upload it first.',
    });
    expect(calls).toEqual([]);
  });

  it('reads a made clip by the stored name its step ended with', async () => {
    const { supabase, calls } = storage();
    stages(redThenBlue);
    const render = createWorkflowNode('video-generate', { x: 0, y: 0 });
    const frame = createWorkflowNode('video-frame', { x: 300, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        { ...render, data: { ...render.data, runState: { ...render.data.runState, status: 'succeeded', outputUrl: 'generated_videos/user-1/render-1.mp4' } } },
        frame,
      ],
      edges: [createCanvasEdge(render.id, 'video', frame.id, 'video')],
    });

    expect(await run({ supabase, graph, nodeId: frame.id })).toMatchObject({ status: 'succeeded' });
    expect(calls[0]).toBe('info generated_videos/user-1/render-1.mp4');
  });

  it('counts each cut against the account’s edits, and says when to run it again past the limit', async () => {
    const allowed = storage();
    stages(redThenBlue);
    const { graph, node } = graphWith('video-frame');
    await run({ supabase: allowed.supabase, graph, nodeId: node.id });
    expect(allowed.counted).toEqual([{ p_scope: 'workflow:utility-step', p_subject_key: 'user-1', p_limit: 40, p_window_seconds: 600 }]);

    const limited = storage({ rateLimited: true });
    expect(await run({ supabase: limited.supabase, graph, nodeId: node.id })).toMatchObject({
      status: 'failed',
      error_message: 'You have made 40 edits in the last 10 minutes. Run this step again in 3 minutes.',
    });
    // Nothing of the clip is read past the limit.
    expect(limited.calls).toEqual([]);
  });

  it('never cuts a kept input or a bought recipe’s copy, named in any field of an upload', async () => {
    // A save keeps `videoUrl` as any text; only `storagePath` is held to the account's uploads.
    const viaUrl = storage();
    const { graph, node } = graphWith('video-trim', {}, {
      storagePath: null,
      videoUrl: 'generation_inputs/user-1/recipe-imports/user-2/creation-1/01-reference.mp4',
    });
    expect(await run({ supabase: viaUrl.supabase, graph, nodeId: node.id })).toMatchObject({
      status: 'failed',
      error_message: 'Video input has no video yet. Run or upload it first.',
    });
    expect(viaUrl.calls).toEqual([]);

    // Nor from the kept-inputs bucket by its own name.
    const viaPath = storage();
    const kept = graphWith('video-trim', {}, { storagePath: 'generation_inputs/user-1/run-1/01-reference.mp4' });
    expect(await run({ supabase: viaPath.supabase, graph: kept.graph, nodeId: kept.node.id })).toMatchObject({
      status: 'failed',
      error_message: 'This clip is not one of your files. Connect a clip you uploaded or made.',
    });
    expect(viaPath.calls).toEqual([]);
    expect(stagedRemoteMedia.stageAllowlistedRemoteMedia).not.toHaveBeenCalled();
  });

  it('cuts nothing for a guest, and counts nothing', async () => {
    const guest = storage({ guest: true });
    const { graph, node } = graphWith('video-frame');
    expect(await run({ supabase: guest.supabase, graph, nodeId: node.id })).toMatchObject({
      status: 'failed',
      error_message: 'Editing clips is free for signed-in accounts. Sign in, then run this step again.',
    });
    expect(guest.counted).toEqual([]);
    expect(guest.calls).toEqual([]);
  });

  it('reads a render whose link could not be signed by the stored name inside the media route’s link', async () => {
    const { supabase, calls } = storage();
    stages(redThenBlue);
    const render = createWorkflowNode('video-generate', { x: 0, y: 0 });
    const frame = createWorkflowNode('video-frame', { x: 300, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        { ...render, data: { ...render.data, runState: { ...render.data.runState, status: 'succeeded', outputUrl: '/api/media?bucket=generated_videos&path=user-1%2Frender-1.mp4' } } },
        frame,
      ],
      edges: [createCanvasEdge(render.id, 'video', frame.id, 'video')],
    });
    expect(await run({ supabase, graph, nodeId: frame.id })).toMatchObject({ status: 'succeeded' });
    expect(calls[0]).toBe('info generated_videos/user-1/render-1.mp4');
  });

  it('ends a step whose result storage refuses for its size, without counting it again', async () => {
    const { supabase, refunded } = storage({ uploadError: { message: 'The object exceeded the maximum allowed size', statusCode: '413' } });
    stages(redThenBlue);
    const { graph, node } = graphWith('video-trim');
    expect(await run({ supabase, graph, nodeId: node.id })).toMatchObject({
      status: 'failed',
      error_message: 'The result would be larger than a step can keep. Use a shorter part of the clip.',
    });
    expect(refunded).toEqual([]);
  });

  it('gives back the count of a try storage failed, which the worker makes again', async () => {
    const { supabase, refunded } = storage({ uploadError: { message: 'upstream connect error', status: 503 } });
    stages(redThenBlue);
    const { graph, node } = graphWith('video-frame');
    await expect(run({ supabase, graph, nodeId: node.id })).rejects.toThrow('upstream connect error');
    expect(refunded).toEqual([{
      p_scope: 'workflow:utility-step',
      p_subject_key: 'user-1',
      p_window_start: '2026-12-02T10:00:00.000Z',
    }]);
  });

  it('starts no cut when staging left too little time for it, and gives back its count', async () => {
    const { supabase, uploads, refunded } = storage();
    const staged = stages(redThenBlue);
    const { graph, node } = graphWith('video-trim');

    await expect(executeWorkflowUtilityNode({
      supabase, userId: 'user-1', runId: 'run-1', node, graph,
      // The function ends before a trim's own time limit could.
      ffmpegDeadlineMs: Date.now() + workflowUtilityStepTimeLimitMs({ type: 'video-trim' }) - 1_000,
    })).rejects.toBeInstanceOf(WorkflowUtilityStepOutOfTimeError);
    expect(uploads).toEqual([]);
    expect(refunded).toHaveLength(1);
    expect(staged).toHaveBeenCalledTimes(1);

    // With its whole limit left, it runs.
    const roomy = storage();
    stages(redThenBlue);
    expect(await executeWorkflowUtilityNode({
      supabase: roomy.supabase, userId: 'user-1', runId: 'run-1', node, graph,
      ffmpegDeadlineMs: workflowUtilityFfmpegDeadlineMs(Date.now()),
    })).toMatchObject({ status: 'succeeded' });
  });

  it('leaves a step storage could not keep to the worker’s next try', async () => {
    const { supabase } = storage({ uploadError: { message: 'upstream connect error' } });
    stages(redThenBlue);
    const { graph, node } = graphWith('video-frame');

    await expect(run({ supabase, graph, nodeId: node.id })).rejects.toThrow('The step\'s output could not be stored: upstream connect error');
  });
});

/** Uploaded clips into a join, each on the CLIP point `points` names, wired in the order given. */
function joinGraph(points: Array<{ handle: WorkflowHandleType; storagePath: string | null; title?: string }>, fit: 'fit' | 'fill' = 'fit') {
  const join = createWorkflowNode('video-join', { x: 400, y: 0 });
  const clips = points.map((point, index) => {
    const clip = createWorkflowNode('video-input', { x: 0, y: index * 200 });
    return {
      ...clip,
      data: {
        ...(clip.data as VideoInputNodeData),
        ...(point.title ? { title: point.title } : {}),
        storagePath: point.storagePath,
        videoUrl: point.storagePath ? `https://project.supabase.co/storage/v1/object/sign/${point.storagePath}?token=t` : null,
        durationSeconds: 2,
      },
    };
  });
  const graph = normalizeWorkflowGraph({
    nodes: [...clips, { ...join, data: { ...join.data, fit } }],
    edges: points.map((point, index) => createCanvasEdge(clips[index]!.id, 'video', join.id, point.handle)),
  });
  return { graph, node: graph.nodes.find((candidate) => candidate.id === join.id)!, clips };
}

/** An uploaded clip and an uploaded track into an Add audio step, set as `data` says. */
function audioGraph(track: Partial<AudioInputNodeData> | null, data: Partial<VideoAudioNodeData> = {}) {
  const { graph: clipGraph, input } = graphWith('video-trim');
  const step = createWorkflowNode('video-audio', { x: 300, y: 0 });
  const audio = createWorkflowNode('audio-input', { x: 0, y: 200 });
  const graph = normalizeWorkflowGraph({
    nodes: [
      clipGraph.nodes.find((node) => node.id === input.id)!,
      { ...step, data: { ...(step.data as VideoAudioNodeData), ...data } },
      ...(track ? [{
        ...audio,
        data: {
          ...(audio.data as AudioInputNodeData),
          storagePath: 'generated_audio/user-1/workflow-input-2-track.mp3',
          audioUrl: 'https://project.supabase.co/storage/v1/object/sign/generated_audio/user-1/workflow-input-2-track.mp3?token=t',
          ...track,
        },
      }] : []),
    ],
    edges: [
      createCanvasEdge(input.id, 'video', step.id, 'video'),
      ...(track ? [createCanvasEdge(audio.id, 'audio', step.id, 'audio')] : []),
    ],
  });
  return { graph, node: graph.nodes.find((node) => node.id === step.id)!, input, track: audio };
}

async function probeUpload(bytes: Buffer, name: string) {
  const copy = path.join(directory, name);
  await writeFile(copy, bytes);
  const fd = openSync(copy, 'r');
  try {
    return await probeMediaEditInput({ path: copy, leaseFd: fd });
  } finally {
    closeSync(fd);
  }
}

describe('executeWorkflowUtilityNode: joins and tracks', () => {
  it('joins the clips in the order of their CLIP points, whatever order they were wired in', async () => {
    const { supabase, calls, uploads } = storage();
    const first = stages(redThenBlue);
    const second = stages(tallGreen);
    // CLIP 2 wired first: the join still plays CLIP 1 first.
    const { graph, node, clips } = joinGraph([
      { handle: 'clip-2', storagePath: 'generated_videos/user-1/workflow-input-2-clip.mp4' },
      { handle: 'clip-1', storagePath: 'generated_videos/user-1/workflow-input-1-clip.mp4' },
    ]);

    const result = await run({ supabase, graph, nodeId: node.id });

    const filePath = `user-1/${WORKFLOW_OUTPUT_FILE_PREFIX}run-1-${node.id}.mp4`;
    expect(result).toMatchObject({
      status: 'succeeded',
      input_snapshot: { sourceNodeIds: [clips[1]!.id, clips[0]!.id], fit: 'fit' },
      output_snapshot: { outputUrl: `generated_videos/${filePath}`, outputKind: 'video', clipSeconds: [2, 1] },
    });
    const snapshot = (result as unknown as { output_snapshot: { durationSeconds: number } }).output_snapshot;
    expect(snapshot.durationSeconds).toBeCloseTo(3, 1);
    // Each clip read by its stored name, one after another, then the result kept.
    expect(calls).toEqual([
      'info generated_videos/user-1/workflow-input-1-clip.mp4',
      'sign generated_videos/user-1/workflow-input-1-clip.mp4',
      'info generated_videos/user-1/workflow-input-2-clip.mp4',
      'sign generated_videos/user-1/workflow-input-2-clip.mp4',
      `upload generated_videos/${filePath}`,
    ]);
    const probe = await probeUpload(uploads[0]!.bytes, 'joined-upload.mp4');
    // Fitted to the first clip's frame, with sound throughout (silence where a clip has none).
    expect(probe).toMatchObject({ width: 160, height: 90, hasAudio: true });
    expect(probe.durationSeconds).toBeCloseTo(3, 0);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('stages one clip per point, the first, however many edges a saved graph gives a point', async () => {
    const { supabase, calls } = storage();
    stages(redThenBlue);
    stages(tallGreen);
    const points = [
      { handle: 'clip-1' as WorkflowHandleType, storagePath: 'generated_videos/user-1/workflow-input-1-clip.mp4' },
      { handle: 'clip-2' as WorkflowHandleType, storagePath: 'generated_videos/user-1/workflow-input-2-clip.mp4' },
      ...Array.from({ length: 30 }, (_, index) => ({
        handle: (index % 2 ? 'clip-1' : 'clip-2') as WorkflowHandleType,
        storagePath: `generated_videos/user-1/workflow-input-extra-${index}.mp4`,
      })),
    ];
    const { graph, node } = joinGraph(points);

    expect(await run({ supabase, graph, nodeId: node.id })).toMatchObject({ status: 'succeeded', output_snapshot: { clipSeconds: [2, 1] } });
    expect(stagedRemoteMedia.stageAllowlistedRemoteMedia).toHaveBeenCalledTimes(2);
    expect(calls.filter((call) => call.startsWith('sign'))).toEqual([
      'sign generated_videos/user-1/workflow-input-1-clip.mp4',
      'sign generated_videos/user-1/workflow-input-2-clip.mp4',
    ]);
  });

  it('starts no join when staging its clips left too little time for it', async () => {
    const { supabase, uploads } = storage();
    const first = stages(redThenBlue);
    const second = stages(tallGreen);
    const { graph, node } = joinGraph([
      { handle: 'clip-1', storagePath: 'generated_videos/user-1/workflow-input-1-clip.mp4' },
      { handle: 'clip-2', storagePath: 'generated_videos/user-1/workflow-input-2-clip.mp4' },
    ]);
    await expect(executeWorkflowUtilityNode({
      supabase, userId: 'user-1', runId: 'run-1', node, graph,
      ffmpegDeadlineMs: Date.now() + workflowUtilityStepTimeLimitMs({ type: 'video-join' }) - 1_000,
    })).rejects.toBeInstanceOf(WorkflowUtilityStepOutOfTimeError);
    expect(uploads).toEqual([]);
    // Both clips were let go.
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('holds a join’s clips together to one upload’s worth, and lets go of what it staged', async () => {
    const { supabase, calls, uploads } = storage({
      sizes: { 'generated_videos/user-1/workflow-input-1-clip.mp4': MEDIA_EDIT_JOIN_MAX_INPUT_BYTES - 1024 },
    });
    const first = stages(redThenBlue);
    const { graph, node } = joinGraph([
      { handle: 'clip-1', storagePath: 'generated_videos/user-1/workflow-input-1-clip.mp4' },
      { handle: 'clip-2', storagePath: 'generated_videos/user-1/workflow-input-2-clip.mp4' },
    ]);

    expect(await run({ supabase, graph, nodeId: node.id })).toMatchObject({
      status: 'failed',
      error_message: `Clips of up to ${Math.floor(MEDIA_EDIT_JOIN_MAX_INPUT_BYTES / 1024 / 1024)} MB together can be joined.`,
    });
    // The second clip is never linked or staged; the first is let go.
    expect(calls).not.toContain('sign generated_videos/user-1/workflow-input-2-clip.mp4');
    expect(stagedRemoteMedia.stageAllowlistedRemoteMedia).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(uploads).toEqual([]);
  });

  it('never joins a clip that is not the account’s own, and says which clip is missing', async () => {
    const theirs = storage();
    const first = stages(redThenBlue);
    const foreign = joinGraph([
      { handle: 'clip-1', storagePath: 'generated_videos/user-1/workflow-input-1-clip.mp4' },
      { handle: 'clip-2', storagePath: 'generated_videos/user-2/workflow-input-2-clip.mp4' },
    ]);
    expect(await run({ supabase: theirs.supabase, graph: foreign.graph, nodeId: foreign.node.id })).toMatchObject({
      status: 'failed',
      error_message: 'This clip is not one of your files. Connect a clip you uploaded or made.',
    });
    expect(theirs.calls.some((call) => call.includes('user-2'))).toBe(false);
    expect(first).toHaveBeenCalledTimes(1);

    const empty = storage();
    const missing = joinGraph([
      { handle: 'clip-1', storagePath: 'generated_videos/user-1/workflow-input-1-clip.mp4' },
      { handle: 'clip-2', storagePath: null, title: 'Second shot' },
    ]);
    expect(await run({ supabase: empty.supabase, graph: missing.graph, nodeId: missing.node.id })).toMatchObject({
      status: 'failed',
      error_message: 'Second shot has no video yet. Run or upload it first.',
    });

    const lone = joinGraph([{ handle: 'clip-1', storagePath: 'generated_videos/user-1/workflow-input-1-clip.mp4' }]);
    expect(await run({ supabase: empty.supabase, graph: lone.graph, nodeId: lone.node.id })).toMatchObject({
      status: 'failed',
      error_message: 'Join clips needs at least 2 clips. Connect them to its CLIP points in the order they play.',
    });
    // Nothing is counted or read for a join that cannot run.
    expect(empty.counted).toEqual([]);
    expect(empty.calls).toEqual([]);
  });

  it('puts the track on the clip, at the clip’s length, reading the track from the account’s audio', async () => {
    const { supabase, calls, uploads } = storage();
    const clipStaged = stages(redThenBlue);
    const trackStaged = stages(tone);
    const { graph, node, input, track } = audioGraph({}, { mode: 'replace', loop: true, trackVolume: 0.8 });

    const result = await run({ supabase, graph, nodeId: node.id });

    const filePath = `user-1/${WORKFLOW_OUTPUT_FILE_PREFIX}run-1-${node.id}.mp4`;
    expect(result).toMatchObject({
      status: 'succeeded',
      input_snapshot: { sourceNodeId: input.id, trackNodeId: track.id, mode: 'replace', loop: true, trackVolume: 0.8 },
      output_snapshot: { outputUrl: `generated_videos/${filePath}`, outputKind: 'video', clipSeconds: 2, durationSeconds: 2 },
    });
    expect(calls).toEqual([
      'info generated_videos/user-1/workflow-input-1-clip.mp4',
      'sign generated_videos/user-1/workflow-input-1-clip.mp4',
      'info generated_audio/user-1/workflow-input-2-track.mp3',
      'sign generated_audio/user-1/workflow-input-2-track.mp3',
      `upload generated_videos/${filePath}`,
    ]);
    // The staged track is read as a track: the stager is asked for audio.
    expect(stagedRemoteMedia.stageAllowlistedRemoteMedia.mock.calls[1]![0]).toMatchObject({ kind: 'audio' });
    const probe = await probeUpload(uploads[0]!.bytes, 'with-track-upload.mp4');
    expect(probe).toMatchObject({ width: 160, height: 90, hasAudio: true });
    expect(probe.durationSeconds).toBeCloseTo(2, 0);
    expect(clipStaged).toHaveBeenCalledTimes(1);
    expect(trackStaged).toHaveBeenCalledTimes(1);
  });

  it('reads a track only from the account’s own audio, never a clip’s bucket or a kept input', async () => {
    for (const storagePath of [
      'generated_audio/user-2/workflow-input-2-track.mp3',
      'generated_videos/user-1/workflow-input-2-track.mp4',
      'generation_inputs/user-1/run-1/02-reference.mp3',
    ]) {
      const { supabase, calls } = storage();
      const clipStaged = stages(redThenBlue);
      const { graph, node } = audioGraph({ storagePath });
      expect(await run({ supabase, graph, nodeId: node.id }), storagePath).toMatchObject({
        status: 'failed',
        error_message: 'This track is not one of your files. Connect a track you uploaded or made.',
      });
      expect(calls.filter((call) => call.includes('track')), storagePath).toEqual([]);
      expect(clipStaged, storagePath).toHaveBeenCalledTimes(1);
      stagedRemoteMedia.stageAllowlistedRemoteMedia.mockReset();
    }
  });

  it('says it is missing a track before counting or reading anything', async () => {
    const { supabase, calls, counted } = storage();
    const none = audioGraph(null);
    expect(await run({ supabase, graph: none.graph, nodeId: none.node.id })).toMatchObject({
      status: 'failed',
      error_message: 'The connected track has no audio yet. Run or upload it first.',
    });
    const empty = audioGraph({ storagePath: null, audioUrl: null, title: 'Voiceover take' });
    expect(await run({ supabase, graph: empty.graph, nodeId: empty.node.id })).toMatchObject({
      status: 'failed',
      error_message: 'Voiceover take has no audio yet. Run or upload it first.',
    });
    expect(counted).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe('when a utility step may start', () => {
  it('starts a step only while its whole time limit, and the room around it, fits in the function', () => {
    expect(workflowUtilityStepTimeLimitMs({ type: 'video-frame' })).toBe(MEDIA_EDIT_FRAME_TIMEOUT_MS);
    expect(workflowUtilityStepTimeLimitMs({ type: 'video-trim' })).toBe(MEDIA_EDIT_CLIP_TIMEOUT_MS);
    expect(workflowUtilityStepTimeLimitMs({ type: 'video-audio' })).toBe(MEDIA_EDIT_CLIP_TIMEOUT_MS);
    expect(workflowUtilityStepTimeLimitMs({ type: 'video-join' })).toBe(MEDIA_EDIT_JOIN_TIMEOUT_MS);
    // Seconds into a 300 s function: a join by 60 s, a trim or Add audio by 120 s, a frame by 210 s.
    expect(latestWorkflowUtilityStepStartMs({ type: 'video-join' }, 0)).toBe(60_000);
    expect(latestWorkflowUtilityStepStartMs({ type: 'video-trim' }, 0)).toBe(120_000);
    expect(latestWorkflowUtilityStepStartMs({ type: 'video-audio' }, 0)).toBe(120_000);
    expect(latestWorkflowUtilityStepStartMs({ type: 'video-frame' }, 0)).toBe(210_000);
    for (const type of ['video-frame', 'video-trim', 'video-join', 'video-audio'] as const) {
      expect(latestWorkflowUtilityStepStartMs({ type }, 1_000) + workflowUtilityStepTimeLimitMs({ type }))
        .toBeLessThan(1_000 + WORKFLOW_WORKER_INVOCATION_MS);
    }
  });

  it('holds every route that advances a run to the function time the steps are counted against', async () => {
    const { readFile: read } = await import('node:fs/promises');
    for (const route of [
      'src/app/api/workflow-canvases/[id]/run/route.ts',
      'src/app/api/workflow-canvases/[id]/runs/[runId]/approval-steps/[stepId]/approve/route.ts',
      'src/app/api/webhooks/kie/route.ts',
      'src/app/api/cron/workflow-run-steps/route.ts',
      'src/app/api/cron/backend-jobs/route.ts',
      'src/app/api/cron/generation-completions/route.ts',
    ]) {
      const source = await read(path.join(process.cwd(), route), 'utf8');
      expect(/export const maxDuration = (\d+);/.exec(source)?.[1], route).toBe(String(WORKFLOW_WORKER_INVOCATION_MS / 1000));
    }
  });
});

/** An uploaded clip into a split, set as `data` says, and a trim on its AFTER point. */
function splitGraph(data: Partial<VideoSplitNodeData> = {}) {
  const { graph: clipGraph, input } = graphWith('video-trim');
  const split = createWorkflowNode('video-split', { x: 300, y: 0 });
  const graph = normalizeWorkflowGraph({
    nodes: [clipGraph.nodes.find((node) => node.id === input.id)!, { ...split, data: { ...(split.data as VideoSplitNodeData), ...data } }],
    edges: [createCanvasEdge(input.id, 'video', split.id, 'video')],
  });
  return { graph, node: graph.nodes.find((node) => node.id === split.id)!, input };
}

describe('executeWorkflowUtilityNode: split at the cut', () => {
  it('cuts at the scene change and keeps both parts, the second beside the first', async () => {
    const { supabase, calls, uploads } = storage();
    const staged = stages(redThenBlue);
    const { graph, node, input } = splitGraph();

    const result = await run({ supabase, graph, nodeId: node.id });

    const before = `user-1/${WORKFLOW_OUTPUT_FILE_PREFIX}run-1-${node.id}.mp4`;
    const after = `user-1/${WORKFLOW_OUTPUT_FILE_PREFIX}run-1-${node.id}-after.mp4`;
    expect(result).toMatchObject({
      status: 'succeeded',
      input_snapshot: { sourceNodeId: input.id, cutAt: 'scene', atSeconds: null },
      output_snapshot: {
        outputUrl: `generated_videos/${before}`,
        outputKind: 'video',
        outputs: { 'video-after': `generated_videos/${after}` },
        cutFoundBy: 'scene',
        clipSeconds: 2,
      },
    });
    const snapshot = (result as unknown as { output_snapshot: { cutSeconds: number; durationSeconds: number; afterSeconds: number } }).output_snapshot;
    // The blue starts at 1 s; at 10 fps the cut is half a frame before it.
    expect(snapshot.cutSeconds).toBe(0.95);
    expect(snapshot.durationSeconds).toBe(0.95);
    expect(calls.filter((call) => call.startsWith('upload'))).toEqual([`upload generated_videos/${after}`, `upload generated_videos/${before}`]);
    const first = await probeUpload(uploads.find((upload) => upload.filePath === before)!.bytes, 'split-before-upload.mp4');
    const second = await probeUpload(uploads.find((upload) => upload.filePath === after)!.bytes, 'split-after-upload.mp4');
    expect(first.durationSeconds).toBeCloseTo(1, 0);
    expect(second.durationSeconds).toBeCloseTo(1, 0);
    expect(staged).toHaveBeenCalledTimes(1);
  });

  it('cuts at the creator’s time, in time mode or where the clip has no change of picture', async () => {
    const timed = storage();
    stages(redThenBlue);
    const atTime = splitGraph({ cutAt: 'time', atSeconds: 0.6 });
    expect(await run({ supabase: timed.supabase, graph: atTime.graph, nodeId: atTime.node.id })).toMatchObject({
      status: 'succeeded',
      output_snapshot: { cutSeconds: 0.6, cutFoundBy: 'time', durationSeconds: 0.6 },
    });

    // One colour throughout: no cut to find, so the time set as the fallback.
    const fallback = storage();
    stages(tallGreen);
    const noCut = splitGraph({ cutAt: 'scene', atSeconds: 0.5 });
    expect(await run({ supabase: fallback.supabase, graph: noCut.graph, nodeId: noCut.node.id })).toMatchObject({
      status: 'succeeded',
      output_snapshot: { cutSeconds: 0.5, cutFoundBy: 'time' },
    });
  });

  it('cuts at the creator’s time when looking for the cut runs out of time, and says so when there is none', async () => {
    sceneScan.outOfTime = true;
    try {
      const withTime = storage();
      stages(redThenBlue);
      const fallback = splitGraph({ cutAt: 'scene', atSeconds: 0.7 });
      expect(await run({ supabase: withTime.supabase, graph: fallback.graph, nodeId: fallback.node.id })).toMatchObject({
        status: 'succeeded',
        output_snapshot: { cutSeconds: 0.7, cutFoundBy: 'time' },
      });

      const withoutTime = storage();
      stages(redThenBlue);
      const none = splitGraph();
      expect(await run({ supabase: withoutTime.supabase, graph: none.graph, nodeId: none.node.id })).toMatchObject({
        status: 'failed',
        error_message: 'This clip took too long to look through for its cut. Set a time to split it at.',
      });
    } finally {
      sceneScan.outOfTime = false;
    }
  });

  it('says so when it finds no cut and has no time, or the time leaves too little on a side', async () => {
    const none = storage();
    stages(tallGreen);
    const noTime = splitGraph();
    expect(await run({ supabase: none.supabase, graph: noTime.graph, nodeId: noTime.node.id })).toMatchObject({
      status: 'failed',
      error_message: 'No cut was found in this clip. Set a time to split it at.',
    });
    expect(none.uploads).toEqual([]);

    const edge = storage();
    stages(redThenBlue);
    const nearEnd = splitGraph({ cutAt: 'time', atSeconds: 1.8 });
    expect(await run({ supabase: edge.supabase, graph: nearEnd.graph, nodeId: nearEnd.node.id })).toMatchObject({
      status: 'failed',
      error_message: 'The clip is 2 s long. Split it at least 0.5 s from either end.',
    });
  });

  it('hands the step after its AFTER point the second part, read by its stored name', async () => {
    const { supabase, calls } = storage();
    stages(redThenBlue);
    const split = createWorkflowNode('video-split', { x: 0, y: 0 });
    const trim = createWorkflowNode('video-trim', { x: 300, y: 0 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...split,
          data: {
            ...split.data,
            runState: {
              ...split.data.runState,
              status: 'succeeded',
              outputUrl: 'generated_videos/user-1/workflow-output-run-0-split.mp4',
              outputs: { 'video-after': 'generated_videos/user-1/workflow-output-run-0-split-after.mp4' },
            },
          },
        },
        trim,
      ],
      edges: [createCanvasEdge(split.id, 'video-after', trim.id, 'video')],
    });
    expect(await run({ supabase, graph, nodeId: trim.id })).toMatchObject({ status: 'succeeded' });
    expect(calls[0]).toBe('info generated_videos/user-1/workflow-output-run-0-split-after.mp4');
  });

  it('starts only while looking for its cut and making both parts fit the function', () => {
    expect(workflowUtilityStepTimeLimitMs({ type: 'video-split' })).toBe(150_000);
    expect(latestWorkflowUtilityStepStartMs({ type: 'video-split' }, 0)).toBe(90_000);
    expect(workflowUtilityOutputPath({ userId: 'user-1', runId: 'run-1', nodeId: 'video-split-1', extension: 'mp4', part: 'after' }))
      .toBe(`user-1/${WORKFLOW_OUTPUT_FILE_PREFIX}run-1-video-split-1-after.mp4`);
  });
});
