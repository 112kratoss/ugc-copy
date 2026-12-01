import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { isGuestUser } from '@/lib/account-identity';
import {
  BackendRateLimitError,
  enforceBackendRateLimit,
  refundBackendRateLimit,
  WORKFLOW_UTILITY_STEP_RATE_LIMIT,
} from '@/lib/backend-rate-limit';
import {
  addAudioTrack,
  assertMediaEditInput,
  assertMediaEditTrack,
  findSceneCut,
  joinVideos,
  MEDIA_EDIT_CLIP_TIMEOUT_MS,
  MEDIA_EDIT_FRAME_TIMEOUT_MS,
  MEDIA_EDIT_JOIN_MAX_INPUT_BYTES,
  MEDIA_EDIT_JOIN_TIMEOUT_MS,
  MEDIA_EDIT_MAX_INPUT_SECONDS,
  MEDIA_EDIT_SCENE_TIMEOUT_MS,
  MediaEditInputError,
  mediaEditOutputBlob,
  probeMediaEditInput,
  splitVideo,
  takeVideoFrame,
  trimVideo,
  withOwnedStoredClip,
  withOwnedStoredMedia,
  type MediaEditFramePosition,
  type MediaEditJoinInput,
  type MediaEditOutput,
} from '@/lib/media-edit';
import {
  getNodeById,
  getNodeOutputUrl,
  getNodeOutputUrlForHandle,
  getWorkflowUtilityClipEdges,
  getWorkflowUtilityTrackEdges,
  normalizeNodeData,
  WORKFLOW_JOIN_MAX_CLIPS,
  WORKFLOW_JOIN_MIN_CLIPS,
  type AudioInputNodeData,
  type VideoAudioNodeData,
  type VideoFrameNodeData,
  type VideoInputNodeData,
  type VideoJoinNodeData,
  type VideoSplitNodeData,
  type VideoTrimNodeData,
  type WorkflowCanvasGraph,
  type WorkflowCanvasNode,
  type WorkflowNodeData,
} from '@/lib/workflow-canvas';
import { WORKFLOW_OUTPUT_FILE_PREFIX } from '@/lib/workflow-upload-cleanup';

export { WORKFLOW_OUTPUT_FILE_PREFIX };

/**
 * A canvas utility step's run (docs/plans/workflow-canvas-all-tools-plan-2026-11-30.md §3.5):
 * the run worker calls it in place of a provider start, once the step's clip is ready. It reads
 * the clip through the account's own storage, holds it to the caps by its measured length, cuts
 * it with ffmpeg (media-edit.ts) and keeps the result in the account's folder, where the next
 * step reads it as it reads any input and the canvas offers it for download.
 *
 * No provider and no credits: the owner made utility steps free, with caps (2026-12-01). The
 * output stays on the canvas; it is not a creation (Creations is step 8 of the plan).
 */

/**
 * Where a step's clip may be: a canvas upload, a creation's render, or another step's output, all
 * in `generated_videos`. Never `generation_inputs`: a run's kept inputs and a bought recipe's
 * imported copies live there, and those stop being the buyer's to read once a purchase is
 * refunded or a creation is removed (migration 20261103232019, which only the generation path
 * checks again). A free cut must not hand out a copy of one (review, 2026-12-02).
 */
const UTILITY_INPUT_BUCKETS = ['generated_videos'] as const;

/** Where an Add audio step's track may be: a canvas audio upload or a voice, music or sound render. */
const UTILITY_TRACK_BUCKETS = ['generated_audio'] as const;

const OUTPUT_BUCKETS = { 'image/jpeg': 'generated_images', 'video/mp4': 'generated_videos' } as const;

export type WorkflowUtilityStepResult =
  | {
      status: 'succeeded';
      input_snapshot: Record<string, unknown>;
      output_snapshot: Record<string, unknown>;
    }
  | {
      status: 'failed';
      input_snapshot: Record<string, unknown>;
      error_message: string;
    };

/**
 * The time a function that advances a run has: `maxDuration` 300 on every route that does (the
 * run and approval routes, the Kie webhook, the worker's cron). A utility step runs inside one.
 */
export const WORKFLOW_WORKER_INVOCATION_MS = 300_000;

/**
 * What a utility step spends around ffmpeg's own limit: staging its files (a join's four, one
 * after another), probing each, keeping the result, and writing the step before the function ends.
 */
export const WORKFLOW_UTILITY_STEP_OVERHEAD_MS = 60_000;

/** What the function keeps after ffmpeg: keeping the result and writing the step. */
export const WORKFLOW_UTILITY_STEP_AFTER_FFMPEG_MS = 30_000;

/** By when ffmpeg must end in a function that began at `invocationStartedAtMs`. */
export function workflowUtilityFfmpegDeadlineMs(invocationStartedAtMs: number): number {
  return invocationStartedAtMs + WORKFLOW_WORKER_INVOCATION_MS - WORKFLOW_UTILITY_STEP_AFTER_FFMPEG_MS;
}

/**
 * A step whose clips took so long to stage that its ffmpeg could no longer end by the deadline: it
 * is left queued for the worker's next pass, in a function of its own, rather than started to be
 * killed (review, 2026-12-02).
 */
export class WorkflowUtilityStepOutOfTimeError extends Error {
  constructor() {
    super('No time is left in this function for the step to end inside it.');
    this.name = 'WorkflowUtilityStepOutOfTimeError';
  }
}

/** The longest ffmpeg may take for a utility step (media-edit.ts). */
export function workflowUtilityStepTimeLimitMs(node: Pick<WorkflowCanvasNode, 'type'>): number {
  switch (node.type) {
    case 'video-frame': return MEDIA_EDIT_FRAME_TIMEOUT_MS;
    case 'video-join': return MEDIA_EDIT_JOIN_TIMEOUT_MS;
    case 'video-split': return MEDIA_EDIT_SCENE_TIMEOUT_MS + MEDIA_EDIT_CLIP_TIMEOUT_MS;
    default: return MEDIA_EDIT_CLIP_TIMEOUT_MS;
  }
}

/**
 * The latest moment a utility step may start in a function that began at `invocationStartedAtMs`
 * and still end inside it: a join (180 s) up to 60 s in, a split (150 s) up to 90 s in, a trim or
 * an Add audio (120 s) up to 120 s in, a frame (30 s) up to 210 s in. Counted from the function's start, not the advance's:
 * the worker advances up to ten runs in one function, one after another, and the webhook first
 * imports the render that finished (review, 2026-12-02). A step past it stays queued for the
 * worker's next pass, which runs in a function of its own.
 */
export function latestWorkflowUtilityStepStartMs(node: Pick<WorkflowCanvasNode, 'type'>, invocationStartedAtMs: number): number {
  return invocationStartedAtMs + WORKFLOW_WORKER_INVOCATION_MS - WORKFLOW_UTILITY_STEP_OVERHEAD_MS - workflowUtilityStepTimeLimitMs(node);
}

/**
 * The file a step's output is kept in, named for its run and its step so a step the worker
 * tries again writes the same file, and a later run of the step a file of its own.
 */
export function workflowUtilityOutputPath(params: {
  userId: string;
  runId: string;
  nodeId: string;
  extension: MediaEditOutput['extension'];
  /** A split's second part, kept as `…-after` beside its first. */
  part?: 'after';
}): string {
  const node = params.nodeId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);
  const run = params.runId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  return `${params.userId}/${WORKFLOW_OUTPUT_FILE_PREFIX}${run}-${node}${params.part ? `-${params.part}` : ''}.${params.extension}`;
}

/**
 * A clip's stored name, which the step stages: an upload's `storagePath`, which a canvas save
 * holds to the account's own uploads (workflow-upload-consumption.ts), never its `videoUrl`,
 * which a save keeps as any text; or the output the step before it ended with in this run.
 */
function clipLink(source: WorkflowCanvasNode, sourceHandle?: string | null): string | null {
  if (source.type === 'video-input') {
    const data = normalizeNodeData('video-input', source.data as Partial<WorkflowNodeData>) as VideoInputNodeData;
    return data.storagePath;
  }
  const outputUrl = getNodeOutputUrlForHandle(source, sourceHandle);
  return outputUrl ? storedPathOfMediaRouteLink(outputUrl) : null;
}

/** A track's stored name, read the same way: an audio upload's `storagePath`, or a render's output. */
function trackLink(source: WorkflowCanvasNode): string | null {
  if (source.type === 'audio-input') {
    const data = normalizeNodeData('audio-input', source.data as Partial<WorkflowNodeData>) as AudioInputNodeData;
    return data.storagePath;
  }
  const outputUrl = getNodeOutputUrl(source);
  return outputUrl ? storedPathOfMediaRouteLink(outputUrl) : null;
}

/**
 * The stored name inside a media route link (`/api/media?bucket=…&path=…`), which a render's
 * output reads as when its link could not be signed (`resolveOwnedStoredMediaUrl`); any other
 * value as it is. The ownership check reads the name either way.
 */
export function storedPathOfMediaRouteLink(link: string): string {
  if (!link.startsWith('/api/media?')) return link;
  const params = new URLSearchParams(link.slice('/api/media?'.length));
  const bucket = params.get('bucket');
  const filePath = params.get('path');
  return bucket && filePath ? `${bucket}/${filePath}` : link;
}

function framePosition(data: VideoFrameNodeData): MediaEditFramePosition {
  if (data.position === 'first') return { at: 'first' };
  if (data.position === 'at') return { at: 'seconds', seconds: data.atSeconds };
  return { at: 'last' };
}

function formatSeconds(seconds: number): string {
  return `${Math.round(seconds * 10) / 10} s`;
}

/**
 * Runs a utility step. A clip the step cannot use ends it `failed` with the reason in
 * words for the creator; storage or the machine failing throws, and the worker tries the
 * step again.
 */
export async function executeWorkflowUtilityNode(params: {
  supabase: SupabaseClient;
  userId: string;
  runId: string;
  node: WorkflowCanvasNode;
  graph: WorkflowCanvasGraph;
  /** By when ffmpeg must end (`workflowUtilityFfmpegDeadlineMs`): checked again just before it starts. */
  ffmpegDeadlineMs?: number;
}): Promise<WorkflowUtilityStepResult> {
  const { supabase, userId, runId, node, graph } = params;
  // Checked once the clips are staged and read: staging and the probe have limits of their own.
  const ensureTimeForFfmpeg = () => {
    if (params.ffmpegDeadlineMs !== undefined && Date.now() + workflowUtilityStepTimeLimitMs(node) > params.ffmpegDeadlineMs) {
      throw new WorkflowUtilityStepOutOfTimeError();
    }
  };
  const clipEdges = getWorkflowUtilityClipEdges(graph, node.id);
  const clipSources = clipEdges.map((edge) => getNodeById(graph, edge.source));
  const [trackEdge] = getWorkflowUtilityTrackEdges(graph, node.id);
  const trackSource = trackEdge ? getNodeById(graph, trackEdge.source) : undefined;
  const frame = node.type === 'video-frame'
    ? normalizeNodeData('video-frame', node.data as Partial<WorkflowNodeData>) as VideoFrameNodeData
    : null;
  const trim = node.type === 'video-trim'
    ? normalizeNodeData('video-trim', node.data as Partial<WorkflowNodeData>) as VideoTrimNodeData
    : null;
  const join = node.type === 'video-join'
    ? normalizeNodeData('video-join', node.data as Partial<WorkflowNodeData>) as VideoJoinNodeData
    : null;
  const audio = node.type === 'video-audio'
    ? normalizeNodeData('video-audio', node.data as Partial<WorkflowNodeData>) as VideoAudioNodeData
    : null;
  const split = node.type === 'video-split'
    ? normalizeNodeData('video-split', node.data as Partial<WorkflowNodeData>) as VideoSplitNodeData
    : null;
  const inputSnapshot: Record<string, unknown> = {
    ...(join
      ? { sourceNodeIds: clipSources.map((source) => source?.id ?? null), fit: join.fit }
      : { sourceNodeId: clipSources[0]?.id ?? null }),
    ...(frame ? { position: frame.position, ...(frame.position === 'at' ? { atSeconds: frame.atSeconds } : {}) } : {}),
    ...(trim ? { startSeconds: trim.startSeconds, endSeconds: trim.endSeconds } : {}),
    ...(audio ? { trackNodeId: trackSource?.id ?? null, mode: audio.mode, loop: audio.loop, trackVolume: audio.trackVolume } : {}),
    ...(split ? { cutAt: split.cutAt, atSeconds: split.atSeconds } : {}),
  };
  const failed = (message: string): WorkflowUtilityStepResult => ({
    status: 'failed',
    input_snapshot: inputSnapshot,
    error_message: message,
  });
  if (!frame && !trim && !join && !audio && !split) {
    return failed('This step cannot run here.');
  }

  // The files the step reads, named before anything is counted.
  if (join && clipSources.length < WORKFLOW_JOIN_MIN_CLIPS) {
    return failed(`${node.data.title || 'Join clips'} needs at least ${WORKFLOW_JOIN_MIN_CLIPS} clips. Connect them to its CLIP points in the order they play.`);
  }
  // Never more than its points: `getWorkflowUtilityClipEdges` keeps one clip per point.
  if (join && clipSources.length > WORKFLOW_JOIN_MAX_CLIPS) {
    return failed(`${node.data.title || 'Join clips'} takes at most ${WORKFLOW_JOIN_MAX_CLIPS} clips.`);
  }
  const clipLinks = clipSources.map((source, index) => (source ? clipLink(source, clipEdges[index]!.sourceHandle) : null));
  const missingClip = clipLinks.findIndex((link) => !link);
  if (clipLinks.length === 0 || missingClip >= 0) {
    const source = clipSources[Math.max(0, missingClip)];
    return failed(`${source?.data.title || 'The connected clip'} has no video yet. Run or upload it first.`);
  }
  const trackLinkValue = audio && trackSource ? trackLink(trackSource) : null;
  if (audio && !trackLinkValue) {
    return failed(`${trackSource?.data.title || 'The connected track'} has no audio yet. Run or upload it first.`);
  }

  // A guest identity costs nothing to make, so a free cut is for accounts: otherwise each new
  // guest session would bring its own count of free cuts (review, 2026-12-02).
  const { data: account, error: accountError } = await supabase.auth.admin.getUserById(userId);
  if (accountError) throw accountError;
  if (!account?.user || isGuestUser(account.user)) {
    return failed('Editing clips is free for signed-in accounts. Sign in, then run this step again.');
  }

  // Counted before a byte of a file is read: the step is free, so its count is what holds it.
  let counted: Awaited<ReturnType<typeof enforceBackendRateLimit>>;
  try {
    counted = await enforceBackendRateLimit(supabase, { ...WORKFLOW_UTILITY_STEP_RATE_LIMIT, key: userId });
  } catch (error) {
    if (error instanceof BackendRateLimitError) {
      const minutes = Math.max(1, Math.ceil(error.retryAfterSeconds / 60));
      return failed(`You have made ${WORKFLOW_UTILITY_STEP_RATE_LIMIT.limit} edits in the last ${WORKFLOW_UTILITY_STEP_RATE_LIMIT.windowSeconds / 60} minutes. Run this step again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`);
    }
    throw error;
  }

  const upload = async (output: MediaEditOutput, part?: 'after'): Promise<string> => {
    const bucket = OUTPUT_BUCKETS[output.contentType];
    const filePath = workflowUtilityOutputPath({ userId, runId, nodeId: node.id, extension: output.extension, ...(part ? { part } : {}) });
    const { error } = await supabase.storage.from(bucket).upload(filePath, await mediaEditOutputBlob(output), {
      contentType: output.contentType,
      upsert: true,
    });
    if (error) {
      // Storage refusing the file's size is the file's, and no try will change it.
      if (isStorageSizeRefusal(error)) {
        throw new MediaEditInputError('too-large', 'The result would be larger than a step can keep. Use a shorter part of the clip.');
      }
      throw new Error(`The step's output could not be stored: ${error.message}`);
    }
    return `${bucket}/${filePath}`;
  };
  const store = async (output: MediaEditOutput, extra: Record<string, unknown>): Promise<WorkflowUtilityStepResult> => ({
    status: 'succeeded',
    input_snapshot: inputSnapshot,
    output_snapshot: {
      outputUrl: await upload(output),
      outputKind: output.contentType === 'image/jpeg' ? 'image' : 'video',
      bytes: output.bytes,
      ...extra,
    },
  });
  const rounded = (seconds: number) => Math.round(seconds * 1000) / 1000;

  try {
    if (join) {
      // Each clip staged in turn, inside one budget for all of them: the scratch space holds
      // about one upload's worth at a time.
      const budgetMessage = `Clips of up to ${Math.floor(MEDIA_EDIT_JOIN_MAX_INPUT_BYTES / 1024 / 1024)} MB together can be joined.`;
      const stageFrom = async (index: number, staged: MediaEditJoinInput[]): Promise<WorkflowUtilityStepResult> => {
        if (index === clipLinks.length) {
          const seconds = staged.map((clip) => clip.probe.durationSeconds ?? 0);
          ensureTimeForFfmpeg();
          return joinVideos(staged, (made) => store(made, {
            clipSeconds: seconds.map(rounded),
            durationSeconds: rounded(seconds.reduce((total, value) => total + value, 0)),
          }), join.fit);
        }
        const used = staged.reduce((total, clip) => total + (clip.bytes ?? 0), 0);
        return withOwnedStoredClip({
          supabase,
          userId,
          link: clipLinks[index]!,
          allowedBuckets: UTILITY_INPUT_BUCKETS,
          maxBytes: MEDIA_EDIT_JOIN_MAX_INPUT_BYTES - used,
          overBudgetMessage: budgetMessage,
        }, async (input) => {
          const probe = await probeMediaEditInput(input);
          assertMediaEditInput(probe);
          return stageFrom(index + 1, [...staged, { ...input, probe }]);
        });
      };
      return await stageFrom(0, []);
    }

    if (audio) {
      return await withOwnedStoredClip({ supabase, userId, link: clipLinks[0]!, allowedBuckets: UTILITY_INPUT_BUCKETS }, async (clip) => {
        const clipProbe = await probeMediaEditInput(clip);
        const clipSeconds = assertMediaEditInput(clipProbe);
        return withOwnedStoredMedia({
          supabase,
          userId,
          link: trackLinkValue!,
          allowedBuckets: UTILITY_TRACK_BUCKETS,
          kind: 'audio',
        }, async (track) => {
          assertMediaEditTrack(await probeMediaEditInput(track, 'audio'));
          ensureTimeForFfmpeg();
          return addAudioTrack(clip, track, {
            clipSeconds,
            clipHasAudio: clipProbe.hasAudio,
            mode: audio.mode,
            loop: audio.loop,
            trackVolume: audio.trackVolume,
          }, (made) => store(made, { clipSeconds: rounded(clipSeconds), durationSeconds: rounded(clipSeconds) }));
        });
      });
    }

    if (split) {
      return await withOwnedStoredClip({ supabase, userId, link: clipLinks[0]!, allowedBuckets: UTILITY_INPUT_BUCKETS }, async (input) => {
        const probe = await probeMediaEditInput(input);
        const clipSeconds = assertMediaEditInput(probe);
        ensureTimeForFfmpeg();
        // The strongest change of picture, or the creator's time where there is none or they chose one.
        let found: number | null = null;
        if (split.cutAt === 'scene') {
          try {
            found = await findSceneCut(input, clipSeconds, probe.frameRate);
          } catch (error) {
            // A scan that ran out of time cuts at the creator's time when they set one (review, 2026-12-02).
            if (!(error instanceof MediaEditInputError && error.problem === 'too-slow' && split.atSeconds !== null)) throw error;
          }
        }
        const cutSeconds = found ?? split.atSeconds;
        if (cutSeconds === null) {
          throw new MediaEditInputError('out-of-range', 'No cut was found in this clip. Set a time to split it at.');
        }
        const end = Math.min(clipSeconds, MEDIA_EDIT_MAX_INPUT_SECONDS);
        // The second part is made and kept first: a retry writes both files again, under the same names.
        let afterUrl = '';
        return splitVideo(input, cutSeconds, clipSeconds, {
          after: async (after) => { afterUrl = await upload(after, 'after'); },
          before: (before) => store(before, {
            clipSeconds: rounded(clipSeconds),
            cutSeconds: rounded(cutSeconds),
            cutFoundBy: found !== null ? 'scene' : 'time',
            durationSeconds: rounded(cutSeconds),
            afterSeconds: rounded(end - cutSeconds),
            outputs: { 'video-after': afterUrl },
          }),
        });
      });
    }

    return await withOwnedStoredClip({ supabase, userId, link: clipLinks[0]!, allowedBuckets: UTILITY_INPUT_BUCKETS }, async (input) => {
      const clipSeconds = assertMediaEditInput(await probeMediaEditInput(input));
      const clipFacts = { clipSeconds: rounded(clipSeconds) };

      if (frame) {
        if (frame.position === 'at' && frame.atSeconds >= clipSeconds) {
          throw new MediaEditInputError('out-of-range', `The clip is ${formatSeconds(clipSeconds)} long. Pick a time inside it.`);
        }
        ensureTimeForFfmpeg();
        return takeVideoFrame(input, framePosition(frame), (made) => store(made, clipFacts));
      }

      const range = trim!;
      if (range.startSeconds >= clipSeconds) {
        throw new MediaEditInputError('out-of-range', `The clip is ${formatSeconds(clipSeconds)} long. Start the trim inside it.`);
      }
      // A range that runs past the clip keeps it to its end: a generator's length is what it was
      // asked for, and the clip it made can be a frame shorter.
      const endSeconds = range.endSeconds === null ? null : Math.min(range.endSeconds, clipSeconds);
      if (endSeconds !== null && endSeconds <= range.startSeconds) {
        throw new MediaEditInputError('out-of-range', 'The trim has to end after it starts.');
      }
      const lengthSeconds = (endSeconds ?? clipSeconds) - range.startSeconds;
      ensureTimeForFfmpeg();
      return trimVideo(input, { startSeconds: range.startSeconds, endSeconds }, (made) => store(made, {
        ...clipFacts,
        durationSeconds: rounded(lengthSeconds),
      }));
    });
  } catch (error) {
    if (error instanceof MediaEditInputError) {
      return failed(error.message);
    }
    // The worker tries the step again, which counts it again: this try's count is given back.
    await refundBackendRateLimit(supabase, {
      scope: WORKFLOW_UTILITY_STEP_RATE_LIMIT.scope,
      key: userId,
      windowSeconds: WORKFLOW_UTILITY_STEP_RATE_LIMIT.windowSeconds,
      resetAt: counted.resetAt,
    }).catch(() => false);
    throw error;
  }
}

/** Storage turning a file away for its size: a 413, as the storage API answers it. */
function isStorageSizeRefusal(error: { message?: string; status?: unknown; statusCode?: unknown }): boolean {
  return error.status === 413
    || String(error.statusCode ?? '') === '413'
    || /maximum allowed size|payload too large|entity too large/i.test(error.message ?? '');
}
