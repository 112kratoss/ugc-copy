import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  type ApprovalGateNodeData,
  type AudioInputNodeData,
  createCanvasEdge,
  createWorkflowNode,
  type ImageInputNodeData,
  normalizeNodeData,
  normalizeWorkflowGraph,
  type TextInputNodeData,
  type VideoGenerateNodeData,
  type VideoInputNodeData,
  type WorkflowCanvasGraph,
  type WorkflowCanvasRunStepRecord,
  type WorkflowNodeKind,
} from '@/lib/workflow-canvas';
import {
  getPublicGenerationStartFailure,
  markHeldProviderSubmission,
  PROVIDER_INPUT_REFUSED,
} from '@/lib/generation-public-failure';
import { planMotionRunInputs } from '@/lib/creator-run-inputs';
import {
  buildGenerationModelCatalog,
  quoteGenerationModel,
  type CatalogInputMode,
  type GenerationModelQuoteInput,
} from '@/lib/generation-model-catalog';
import { buildCodeGenerationModelOperations } from '@/lib/generation-model-runtime';
import { GenerationServiceError } from '@/lib/generation-service-core';
import { getVideoCost } from '@/lib/models';
import { createSeedanceAssetMetadata } from '@/lib/seedance-assets';
import { soundEffectStartCost, voiceoverStartCost } from '@/lib/audio-generation-billing';
import type { SoundEffectModelId, VoiceoverModelId } from '@/lib/models';
import { planWorkflowAudioStepPrice } from '@/lib/workflow-audio-step-quote';
import { priceWorkflowAudioQuote } from '@/lib/workflow-audio-quote-route-adapter-service';
import { ROLLBACK_KLING_3_MOTION_MODES } from './fixtures/production-motion-descriptors';

// The runner reads generations service-role (authenticated has no SELECT on
// the table), so the service client must serve the same state-backed
// tables as the user client. Capture the latest built mock and hand it out.
const lastSupabaseMockRef: { current: unknown } = { current: null };
const createServiceClientMock = vi.fn(() => lastSupabaseMockRef.current ?? { role: 'service' });
const resolveOwnedStoredMediaUrlMock = vi.fn(
  async (_adminClient: unknown, outputUrl: string, ownerUserId: string) =>
    outputUrl.split('/')[1] === ownerUserId
      ? `https://signed.example.com/${encodeURIComponent(outputUrl)}`
      : null
);
const quoteGenerationModelMock = vi.fn((input: { modelId: string; catalogRevision?: string | null }) => ({
  modelId: input.modelId,
  catalogRevision: input.catalogRevision ?? 'current-revision',
  normalizedSettings: {},
  costCredits: 77,
}));
type StartVideoGenerationResult = {
  predictionId: string;
  remainingCredits: number;
  cost: number;
  generationId: string;
};
type ResolveVideoStart = (value: StartVideoGenerationResult) => void;
const startVideoGenerationMock = vi.fn(async (..._args: unknown[]): Promise<StartVideoGenerationResult> => {
  void _args;
  return {
    predictionId: 'pred-video',
    remainingCredits: 42,
    cost: 30,
    generationId: 'gen-video',
  };
});
const syncGenerationStatusesMock = vi.fn(async () => undefined);
// A motion step is priced at its clip's measured length: the clip resolves the
// way the provider fetches it, and ffmpeg's reading is decided per test.
const resolveGenerationMediaSourceMock = vi.fn(async (_client: unknown, url: string, ..._rest: unknown[]) => {
  void _rest;
  return url.startsWith('https://') ? url : `https://signed.example.com/${encodeURIComponent(url)}`;
});
const probeMediaDurationSecondsMock = vi.fn(async (..._args: unknown[]): Promise<number | null> => {
  void _args;
  return 10;
});
// A step that sends clips reads its model from the release it is quoted at, to
// know which lengths the price and the model's limits read. Each test that
// gets that far says which release it is.
const loadGenerationModelOperationByRevisionMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => {
  void _args;
  throw new Error('This test loads no catalog release.');
});
const startCatalogGenerationMock = vi.fn(async (..._args: unknown[]) => {
  void _args;
  return { predictionId: 'pred-catalog', remainingCredits: 42, cost: 64, generationId: 'gen-catalog' };
});

vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => createServiceClientMock(),
  resolveOwnedStoredMediaUrl: (...args: Parameters<typeof resolveOwnedStoredMediaUrlMock>) =>
    resolveOwnedStoredMediaUrlMock(...args),
}));

vi.mock('@/lib/generation-status-sync', () => ({
  syncGenerationStatuses: (...args: unknown[]) =>
    (syncGenerationStatusesMock as (...a: unknown[]) => unknown)(...args),
}));

vi.mock('@/lib/generation-services', () => ({
  resolveGenerationMediaSource: (...args: Parameters<typeof resolveGenerationMediaSourceMock>) =>
    resolveGenerationMediaSourceMock(...args),
  startCatalogGeneration: (...args: unknown[]) => startCatalogGenerationMock(...args),
  startImageGeneration: vi.fn(),
  startMotionGeneration: vi.fn(),
  startSoundEffectGeneration: vi.fn(),
  startVideoGeneration: (...args: Parameters<typeof startVideoGenerationMock>) =>
    startVideoGenerationMock(...args),
  startVoiceoverGeneration: vi.fn(),
}));

vi.mock('@/lib/video-rendition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/video-rendition')>()),
  probeMediaDurationSeconds: (...args: Parameters<typeof probeMediaDurationSecondsMock>) =>
    probeMediaDurationSecondsMock(...args),
}));

vi.mock('@/lib/generation-model-catalog-store', () => ({
  quotePublishedGenerationModel: (input: Parameters<typeof quoteGenerationModelMock>[0]) =>
    quoteGenerationModelMock(input),
  loadGenerationModelOperationByRevision: (...args: unknown[]) =>
    loadGenerationModelOperationByRevisionMock(...args),
}));

// A utility step's cut is workflow-utility-steps.test.ts's own (ffmpeg on real clips); here
// each test says what it made.
const executeWorkflowUtilityNodeMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => {
  void _args;
  throw new Error('This test runs no utility step.');
});
vi.mock('@/lib/workflow-utility-steps', async (importOriginal) => ({
  // The time a step may start by is the real one.
  ...(await importOriginal<typeof import('@/lib/workflow-utility-steps')>()),
  executeWorkflowUtilityNode: (...args: unknown[]) => executeWorkflowUtilityNodeMock(...args),
}));


type RunnerTestState = {
  run: {
    id: string;
    canvas_id: string;
    user_id: string;
    start_node_id: string;
    mode: 'node' | 'branch';
    status: 'processing' | 'awaiting_approval' | 'succeeded' | 'failed';
    created_at: string;
    finished_at: string | null;
    catalog_revision: string | null;
    graph_snapshot: WorkflowCanvasGraph | null;
  };
  graph: WorkflowCanvasGraph;
  /** The canvas's owner, when it is not the run's. */
  canvasUserId?: string;
  steps: WorkflowCanvasRunStepRecord[];
  generations: Array<{
    id: string;
    user_id: string;
    status: string;
    output_url: string | null;
    error_message?: string | null;
  }>;
};

/**
 * An uploaded clip whose last frame starts the next clip: a branch run from the frame step, both
 * steps queued, the clip ready.
 */
function createFrameChainState(): RunnerTestState & { frameNodeId: string; videoNodeId: string } {
  const clip = createWorkflowNode('video-input', { x: 40, y: 40 });
  const frame = createWorkflowNode('video-frame', { x: 280, y: 40 });
  const prompt = createWorkflowNode('text-input', { x: 280, y: 240 });
  const video = createWorkflowNode('video-generate', { x: 520, y: 40 });
  const graph = normalizeWorkflowGraph({
    nodes: [
      {
        ...clip,
        data: {
          ...(clip.data as VideoInputNodeData),
          storagePath: 'generated_videos/user-1/workflow-input-1-clip.mp4',
          videoUrl: 'https://project.supabase.co/storage/v1/object/sign/generated_videos/user-1/workflow-input-1-clip.mp4?token=t',
          durationSeconds: 8,
        },
      },
      frame,
      { ...prompt, data: { ...(prompt.data as TextInputNodeData), text: 'Carry on from here' } },
      video,
    ],
    edges: [
      createCanvasEdge(clip.id, 'video', frame.id, 'video'),
      createCanvasEdge(frame.id, 'image', video.id, 'start-frame'),
      createCanvasEdge(prompt.id, 'text', video.id, 'prompt'),
    ],
  });

  return {
    frameNodeId: frame.id,
    videoNodeId: video.id,
    run: {
      id: 'run-1',
      canvas_id: 'canvas-1',
      user_id: 'user-1',
      start_node_id: frame.id,
      mode: 'branch',
      status: 'processing',
      created_at: '2026-12-02T10:00:00.000Z',
      finished_at: null,
      catalog_revision: 'catalog-rev-1',
      graph_snapshot: normalizeWorkflowGraph(graph),
    },
    graph,
    steps: [
      { id: 'step-frame', node_id: frame.id, status: 'queued', generation_id: null, input_snapshot: null, output_snapshot: null, error_message: null, started_at: null, finished_at: null },
      { id: 'step-video', node_id: video.id, status: 'queued', generation_id: null, input_snapshot: null, output_snapshot: null, error_message: null, started_at: null, finished_at: null },
    ],
    generations: [],
  };
}

function createQueuedWorkflowState(): RunnerTestState & {
  imageNodeId: string;
  videoNodeId: string;
} {
  const promptNode = createWorkflowNode('text-input', { x: 40, y: 40 });
  const imageNode = createWorkflowNode('image-generate', { x: 280, y: 40 });
  const videoNode = createWorkflowNode('video-generate', { x: 520, y: 40 });
  const graph = normalizeWorkflowGraph({
    nodes: [
      {
        ...promptNode,
        data: {
          ...(promptNode.data as TextInputNodeData),
          text: 'Launch video prompt',
        },
      },
      imageNode,
      videoNode,
    ],
    edges: [
      createCanvasEdge(promptNode.id, 'text', imageNode.id, 'prompt'),
      createCanvasEdge(promptNode.id, 'text', videoNode.id, 'prompt'),
      createCanvasEdge(imageNode.id, 'image', videoNode.id, 'start-frame'),
    ],
  });

  return {
    imageNodeId: imageNode.id,
    videoNodeId: videoNode.id,
    run: {
      id: 'run-1',
      canvas_id: 'canvas-1',
      user_id: 'user-1',
      start_node_id: imageNode.id,
      mode: 'branch',
      status: 'processing',
      created_at: '2026-04-01T10:00:00.000Z',
      finished_at: null,
      catalog_revision: 'catalog-rev-1',
      graph_snapshot: normalizeWorkflowGraph(graph),
    },
    graph,
    steps: [
      {
        id: 'step-image',
        node_id: imageNode.id,
        status: 'processing',
        generation_id: 'gen-image',
        input_snapshot: {
          prompt: 'Launch video prompt',
        },
        output_snapshot: {
          predictionId: 'pred-image',
        },
        error_message: null,
        started_at: '2026-04-01T10:00:00.000Z',
        finished_at: null,
      },
      {
        id: 'step-video',
        node_id: videoNode.id,
        status: 'queued',
        generation_id: null,
        input_snapshot: {
          prompt: 'Launch video prompt',
        },
        output_snapshot: null,
        error_message: 'Waiting for upstream image output.',
        started_at: null,
        finished_at: null,
      },
    ],
    generations: [
      {
        id: 'gen-image',
        user_id: 'user-1',
        status: 'succeeded',
        output_url: 'generated_images/user-1/hero-frame.png',
      },
    ],
  };
}

function createAwaitingApprovalState(): RunnerTestState & {
  approvalNodeId: string;
  videoNodeId: string;
} {
  const promptNode = createWorkflowNode('text-input', { x: 40, y: 40 });
  const imageNode = createWorkflowNode('image-input', { x: 40, y: 240 });
  const approvalNode = createWorkflowNode('approval-gate', { x: 300, y: 240 });
  const videoNode = createWorkflowNode('video-generate', { x: 560, y: 120 });
  const graph = normalizeWorkflowGraph({
    nodes: [
      {
        ...promptNode,
        data: { ...(promptNode.data as TextInputNodeData), text: 'Approved frame video' },
      },
      {
        ...imageNode,
        data: {
          ...(imageNode.data as ImageInputNodeData),
          imageUrl: 'uploads/user-1/review-frame.png',
          storagePath: 'uploads/user-1/review-frame.png',
        },
      },
      {
        ...approvalNode,
        data: {
          ...(approvalNode.data as ApprovalGateNodeData),
          mediaKind: 'image',
          label: 'Review opening frame',
        },
      },
      videoNode,
    ],
    edges: [
      createCanvasEdge(promptNode.id, 'text', videoNode.id, 'prompt'),
      createCanvasEdge(imageNode.id, 'image', approvalNode.id, 'image'),
      createCanvasEdge(approvalNode.id, 'image', videoNode.id, 'start-frame'),
    ],
  });

  return {
    approvalNodeId: approvalNode.id,
    videoNodeId: videoNode.id,
    run: {
      id: 'run-approval',
      canvas_id: 'canvas-approval',
      user_id: 'user-1',
      start_node_id: imageNode.id,
      mode: 'branch',
      status: 'awaiting_approval',
      created_at: '2026-04-01T10:00:00.000Z',
      finished_at: null,
      catalog_revision: 'catalog-rev-1',
      graph_snapshot: normalizeWorkflowGraph(graph),
    },
    graph,
    steps: [
      {
        id: 'step-input',
        node_id: imageNode.id,
        status: 'succeeded',
        generation_id: null,
        input_snapshot: null,
        output_snapshot: { outputUrl: 'uploads/user-1/review-frame.png' },
        error_message: null,
        started_at: '2026-04-01T10:00:00.000Z',
        finished_at: '2026-04-01T10:00:00.000Z',
      },
      {
        id: 'step-approval',
        node_id: approvalNode.id,
        status: 'awaiting_approval',
        generation_id: null,
        input_snapshot: null,
        output_snapshot: {
          pendingOutputUrl: 'uploads/user-1/review-frame.png',
          mediaKind: 'image',
          label: 'Review opening frame',
        },
        error_message: null,
        started_at: '2026-04-01T10:00:01.000Z',
        finished_at: null,
      },
      {
        id: 'step-video',
        node_id: videoNode.id,
        status: 'queued',
        generation_id: null,
        input_snapshot: null,
        output_snapshot: null,
        error_message: 'Waiting for approval.',
        started_at: null,
        finished_at: null,
      },
    ],
    generations: [],
  };
}

function createSupabaseMock(state: RunnerTestState) {
  const removed: Array<{ bucket: string; paths: string[] }> = [];
  const mock = {
    /** Files removed from storage, by bucket. */
    removed,
    storage: {
      from: (bucket: string) => ({
        remove: async (paths: string[]) => {
          removed.push({ bucket, paths });
          return { data: [], error: null };
        },
      }),
    },
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name !== 'approve_workflow_checkpoint') throw new Error(`Unexpected RPC: ${name}`);
      const step = state.steps.find(candidate => candidate.id === args.p_step_id)!;
      step.status = 'succeeded';
      step.output_snapshot = { ...step.output_snapshot, outputUrl: step.output_snapshot?.pendingOutputUrl };
      state.run.status = 'processing';
      return { data: 'approved', error: null };
    }),
    from(table: string) {
      if (table === 'workflow_canvas_runs') {
        return {
          select() {
            const filters = new Map<string, unknown>();
            const query = {
              eq(column: string, value: unknown) {
                filters.set(column, value);
                return query;
              },
              async single() {
                const matchesRun =
                  filters.get('id') === state.run.id &&
                  filters.get('canvas_id') === state.run.canvas_id &&
                  (!filters.has('user_id') || filters.get('user_id') === state.run.user_id);

                return matchesRun
                  ? { data: { ...state.run }, error: null }
                  : { data: null, error: { message: 'Workflow run not found.' } };
              },
            };

            return query;
          },
          update(updates: Record<string, unknown>) {
            return {
              eq(column: string, value: unknown) {
                if (column === 'id' && value === state.run.id) {
                  Object.assign(state.run, updates);
                }

                return this;
              },
            };
          },
        };
      }

      if (table === 'workflow_canvases') {
        return {
          select() {
            const filters = new Map<string, unknown>();
            const query = {
              eq(column: string, value: unknown) {
                filters.set(column, value);
                return query;
              },
              async single() {
                const matchesCanvas = filters.get('id') === state.run.canvas_id && (
                  !filters.has('user_id') || filters.get('user_id') === (state.canvasUserId ?? state.run.user_id)
                );
                return matchesCanvas
                  ? { data: { graph: state.graph }, error: null }
                  : { data: null, error: { message: 'Workflow canvas not found.' } };
              },
            };

            return query;
          },
          update(updates: Record<string, unknown>) {
            return {
              eq(column: string, value: unknown) {
                if (column === 'id' && value === state.run.canvas_id) {
                  if (updates.graph) {
                    state.graph = updates.graph as WorkflowCanvasGraph;
                  }
                }

                return this;
              },
            };
          },
        };
      }

      if (table === 'workflow_canvas_run_steps') {
        return {
          select() {
            const filters = new Map<string, unknown>();
            const query = {
              eq(column: string, value: unknown) {
                filters.set(column, value);
                return query;
              },
              async order() {
                const matchesRun = filters.get('run_id') === state.run.id;
                return {
                  data: matchesRun ? state.steps.map((step) => ({ ...step })) : [],
                  error: null,
                };
              },
            };

            return query;
          },
          update(updates: Record<string, unknown>) {
            let matched = false;
            const chain = {
              eq(column: string, value: unknown) {
                if (column === 'id') {
                  const step = state.steps.find((current) => current.id === value);
                  if (step) {
                    Object.assign(step, updates);
                    matched = true;
                  }
                }

                return chain;
              },
              // The rows an update reached, as PostgREST answers `.select()` after one.
              select: async () => ({ data: matched ? [{ id: 'updated' }] : [], error: null }),
            };
            return chain;
          },
        };
      }

      if (table === 'generations') {
        return {
          select(columns: string) {
            // Like PostgREST, hand back only the columns that were asked for.
            const selected = columns.split(',').map((column) => column.trim());
            const filters = new Map<string, unknown>();
            const query = {
              eq(column: string, value: unknown) {
                filters.set(column, value);
                return query;
              },
              async in(column: string, values: string[]) {
                if (column !== 'id') {
                  throw new Error(`Unexpected generations lookup column: ${column}`);
                }

                return {
                  data: values
                    .map((id) => state.generations.find((generation) => generation.id === id))
                    .filter((generation): generation is RunnerTestState['generations'][number] => Boolean(generation))
                    .filter((generation) => (
                      !filters.has('user_id') || filters.get('user_id') === generation.user_id
                    ))
                    .map((generation) => Object.fromEntries(
                      selected.map((column) => [
                        column,
                        (generation as Record<string, unknown>)[column] ?? null,
                      ]),
                    )),
                  error: null,
                };
              },
            };

            return query;
          },
        };
      }

      throw new Error(`Unexpected table access: ${table}`);
    },
  };

  lastSupabaseMockRef.current = mock;
  return mock;
}

// The worker starts a step with a key made from the run and the node, so a
// start it repeats finds the generation its first try reserved. The start
// service raises this when that generation is still active with no provider
// task (`in_progress`), and names it: the step lost its link, not its
// generation.
async function earlierStartStillUnresolved(generationId: string) {
  const { markGenerationStartInProgress } = await import('@/lib/generation-public-failure');
  const { GenerationServiceError } = await import('@/lib/generation-service-core');
  const error = new GenerationServiceError(
    'A generation with this idempotency key is already starting. Retry shortly.',
    409,
  );
  markGenerationStartInProgress(error, generationId);
  return error;
}

/** The worker's record of taking a generation back, as the structured logger wrote it. */
function relinkWarnings(spy: { mock: { calls: unknown[][] } }) {
  return spy.mock.calls
    .map(([line]) => String(line))
    .filter((line) => line.includes('workflow_run_step_relinked_to_earlier_start'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

type StepStartService =
  | 'startImageGeneration'
  | 'startVideoGeneration'
  | 'startMotionGeneration'
  | 'startVoiceoverGeneration'
  | 'startSoundEffectGeneration';

// Which start service a step of each kind goes to. A kind added to the canvas
// has to be listed here before the tests typecheck, and a start listed here has
// to be shown to carry the step's request key: without it, every start the
// worker repeats holds the credits again and asks the provider for another
// render. A model run through the catalog has one more start, held to the
// same in `workflow-remote-model.test.ts`.
const STEP_START_SERVICES: Record<WorkflowNodeKind, StepStartService | null> = {
  'text-input': null,
  'image-input': null,
  'video-input': null,
  'audio-input': null,
  'image-generate': 'startImageGeneration',
  'video-generate': 'startVideoGeneration',
  'motion-generate': 'startMotionGeneration',
  'voiceover-generate': 'startVoiceoverGeneration',
  // Refused as blocked until music has a start of its own.
  'music-generate': null,
  'sound-effects-generate': 'startSoundEffectGeneration',
  'approval-gate': null,
  note: null,
  group: null,
  // Cut by the worker itself on the server, never through a start (workflow-utility-steps.ts).
  'video-frame': null,
  'video-trim': null,
  'video-join': null,
  'video-audio': null,
  'video-split': null,
};

/** One node of the kind as the canvas makes it, with the inputs it needs to start. */
function createSingleStepGraph(kind: WorkflowNodeKind, characterUrl = 'https://cdn.example.com/character.png') {
  const step = createWorkflowNode(kind, { x: 320, y: 40 });
  const prompt = createWorkflowNode('text-input', { x: 40, y: 40 });
  const character = createWorkflowNode('image-input', { x: 40, y: 240 });
  const performance = createWorkflowNode('video-input', { x: 40, y: 440 });
  const graph = normalizeWorkflowGraph(kind === 'motion-generate'
    ? {
        nodes: [
          {
            ...character,
            data: { ...(character.data as ImageInputNodeData), imageUrl: characterUrl },
          },
          {
            ...performance,
            data: { ...(performance.data as VideoInputNodeData), videoUrl: 'https://cdn.example.com/reference.mp4' },
          },
          step,
        ],
        edges: [
          createCanvasEdge(character.id, 'image', step.id, 'reference-image'),
          createCanvasEdge(performance.id, 'video', step.id, 'reference-video'),
        ],
      }
    : {
        nodes: [
          { ...prompt, data: { ...(prompt.data as TextInputNodeData), text: 'A short, clear line.' } },
          step,
        ],
        edges: [createCanvasEdge(prompt.id, 'text', step.id, 'prompt')],
      });

  return { graph, node: graph.nodes.find((node) => node.id === step.id)! };
}

describe('workflow-runner recovery', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    quoteGenerationModelMock.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('quotes a private template video step as the frames run it starts, its two frames counted', async () => {
    const prompt = createWorkflowNode('text-input', { x: 0, y: 0 });
    const start = createWorkflowNode('image-input', { x: 0, y: 160 });
    const end = createWorkflowNode('image-input', { x: 0, y: 320 });
    const video = createWorkflowNode('video-generate', { x: 320, y: 120 });
    const graph = normalizeWorkflowGraph({
      nodes: [
        {
          ...prompt,
          data: { ...(prompt.data as TextInputNodeData), text: 'Transform smoothly.' },
        },
        {
          ...start,
          data: {
            ...(start.data as ImageInputNodeData),
            imageUrl: 'https://signed.example/start.png',
            storagePath: 'template_inputs/user/run/final/start.png',
          },
        },
        {
          ...end,
          data: {
            ...(end.data as ImageInputNodeData),
            imageUrl: 'https://signed.example/end.png',
            storagePath: 'template_inputs/user/run/final/end.png',
          },
        },
        video,
      ],
      edges: [
        createCanvasEdge(prompt.id, 'text', video.id, 'prompt'),
        createCanvasEdge(start.id, 'image', video.id, 'start-frame'),
        createCanvasEdge(end.id, 'image', video.id, 'end-frame'),
      ],
    });

    const { executeWorkflowRunnableNode } = await import('@/lib/workflow-runner');
    await executeWorkflowRunnableNode({
      supabase: {} as never,
      userId: 'user-1',
      graph,
      node: graph.nodes.find((node) => node.id === video.id)!,
      catalogRevision: 'catalog-rev-1',
      clientRequestKeyHash: 'a'.repeat(64),
      persistInputMedia: false,
      privateRecipe: true,
      templateContext: { runId: 'run-1', stepId: 'step-1' },
    });

    // Frames, not references: the start sends them as the run's first and last frame.
    expect(quoteGenerationModelMock).toHaveBeenCalledWith(expect.objectContaining({
      settings: expect.objectContaining({ referenceMode: 'frames' }),
      inputCounts: { images: 2, videos: 0, audios: 0 },
    }));
    expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
      references: [],
      startImageUrl: 'https://signed.example/start.png',
      endImageUrl: 'https://signed.example/end.png',
      persistInputMedia: false,
      privateRecipe: true,
      templateContext: { runId: 'run-1', stepId: 'step-1' },
      clientRequestKeyHash: 'a'.repeat(64),
    }));
  });

  describe('a motion step', () => {
    async function runMotionStep(
      templateContext?: { runId: string; stepId: string; templateId?: string; templateVersionId?: string | null },
      characterUrl?: string,
    ) {
      const services = await import('@/lib/generation-services');
      vi.mocked(services.startMotionGeneration).mockResolvedValue({
        predictionId: 'pred-motion', remainingCredits: 40, cost: 88, generationId: 'gen-motion',
      });
      const { graph, node } = createSingleStepGraph('motion-generate', characterUrl);
      const { executeWorkflowRunnableNode } = await import('@/lib/workflow-runner');
      const result = await executeWorkflowRunnableNode({
        supabase: { role: 'runner' } as never,
        userId: 'user-1',
        graph,
        node,
        catalogRevision: 'catalog-rev-1',
        clientRequestKeyHash: 'b'.repeat(64),
        ...(templateContext ? { templateContext } : {}),
      });
      return { result, startMotionGeneration: vi.mocked(services.startMotionGeneration) };
    }

    it('is quoted and started at its clip’s measured length, rounded up', async () => {
      probeMediaDurationSecondsMock.mockResolvedValueOnce(7.3);

      const { result, startMotionGeneration } = await runMotionStep();

      expect(resolveGenerationMediaSourceMock).toHaveBeenCalledWith(
        { role: 'runner' },
        'https://cdn.example.com/reference.mp4',
        'user-1',
        { recipeCopyReads: expect.any(Map) },
      );
      expect(probeMediaDurationSecondsMock).toHaveBeenCalledWith('https://cdn.example.com/reference.mp4');
      expect(quoteGenerationModelMock).toHaveBeenCalledWith(expect.objectContaining({
        kind: 'motion',
        settings: expect.objectContaining({ duration: 8 }),
      }));
      expect(startMotionGeneration).toHaveBeenCalledWith(expect.objectContaining({
        duration: 8,
        // The measured length too, so the start can hold it to Kie's 3 s floor: a 2.4 s clip
        // rounds up to 3 and would pass on the whole seconds alone.
        referenceVideoSeconds: 7.3,
        quotedCostCredits: 77,
      }));
      expect(result).toMatchObject({ status: 'processing', generation_id: 'gen-motion' });
    });

    it('is blocked, with nothing quoted or held, when the clip’s length cannot be verified', async () => {
      probeMediaDurationSecondsMock.mockResolvedValueOnce(null);

      const { result, startMotionGeneration } = await runMotionStep();

      expect(result).toEqual({
        status: 'blocked',
        generation_id: null,
        input_snapshot: null,
        output_snapshot: null,
        error_message: 'The reference clip’s length could not be verified.',
      });
      expect(quoteGenerationModelMock).not.toHaveBeenCalled();
      expect(startMotionGeneration).not.toHaveBeenCalled();
    });

    // A step's motion start sent its inputs as given (2026-11-03 re-review): a character restored from
    // a recipe's copy reached the provider with no unlock read, and the clip measured was not the link
    // sent. The start resolves both now, importing such a copy and refusing one whose unlock is gone
    // before anything is held (generation-services.test.ts): the step hands it the character as the
    // canvas holds it, the clip with the link it measured, and the reads of each unlock that measuring made.
    it('hands the start a character that may be a recipe file as given, with the unlock reads its clip was measured under', async () => {
      const copy = 'https://project.supabase.co/storage/v1/object/sign/post_resource_files/seller-9/generation-references/gen-0/00-character-image-row-1.png?token=old';
      const measured = 'https://signed.example.com/reference.mp4?token=measured';
      resolveGenerationMediaSourceMock.mockImplementation(async (_client: unknown, url: string) => (
        url === 'https://cdn.example.com/reference.mp4' ? measured : url
      ));
      onTestFinished(() => {
        resolveGenerationMediaSourceMock.mockReset().mockImplementation(async (_client: unknown, url: string) => (
          url.startsWith('https://') ? url : `https://signed.example.com/${encodeURIComponent(url)}`
        ));
      });

      const { startMotionGeneration } = await runMotionStep(undefined, copy);

      expect(resolveGenerationMediaSourceMock.mock.calls.map(([, url]) => url)).toEqual(['https://cdn.example.com/reference.mp4']);
      const clipReads = (resolveGenerationMediaSourceMock.mock.calls[0] as [unknown, string, string, { recipeCopyReads?: unknown }])[3].recipeCopyReads;
      expect(clipReads).toBeInstanceOf(Map);
      expect(startMotionGeneration).toHaveBeenCalledWith(expect.objectContaining({
        characterImageUrl: copy,
        referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
        resolvedMediaSources: new Map([['https://cdn.example.com/reference.mp4', measured]]),
      }));
      const [{ recipeCopyReads }] = vi.mocked(startMotionGeneration).mock.calls[0] as unknown as [{ recipeCopyReads?: unknown }];
      expect(recipeCopyReads).toBe(clipReads);
    });

    it('sends a character that can be no recipe file as it was given', async () => {
      const { startMotionGeneration } = await runMotionStep();

      expect(resolveGenerationMediaSourceMock.mock.calls.map(([, url]) => url)).toEqual(['https://cdn.example.com/reference.mp4']);
      expect(startMotionGeneration).toHaveBeenCalledWith(expect.objectContaining({ characterImageUrl: 'https://cdn.example.com/character.png' }));
    });

    it('reads a template run’s clip within that template’s assets', async () => {
      await runMotionStep({ runId: 'run-1', stepId: 'step-1', templateId: 'template-1', templateVersionId: 'version-1' });

      expect(resolveGenerationMediaSourceMock).toHaveBeenCalledWith(
        { role: 'runner' },
        'https://cdn.example.com/reference.mp4',
        'user-1',
        { templateAssetScope: { templateId: 'template-1', templateVersionId: 'version-1' }, recipeCopyReads: expect.any(Map) },
      );
    });

    // The motion start resolves the step's inputs, as POST /api/generations' does: handed the link the
    // clip was measured from, it sends that, and it signs the picture again from the object it names,
    // within the template's assets for a template run. The step handed it the links the canvas held,
    // which it sent on as they were: a run of a workflow saved more than an hour before failed on Kie
    // after its credits were held, and was refunded.
    it('hands the start the link its clip was measured from, and its template’s assets to resolve the picture in', async () => {
      resolveGenerationMediaSourceMock.mockImplementationOnce(async (_client: unknown, url: string) => `${url}?token=measured`);

      const { startMotionGeneration } = await runMotionStep({ runId: 'run-1', stepId: 'step-1', templateId: 'template-1', templateVersionId: 'version-1' });

      expect(startMotionGeneration).toHaveBeenCalledWith(expect.objectContaining({
        supabase: { role: 'runner' },
        referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
        characterImageUrl: 'https://cdn.example.com/character.png',
        resolvedMediaSources: new Map([['https://cdn.example.com/reference.mp4', 'https://cdn.example.com/reference.mp4?token=measured']]),
        templateAssetScope: { templateId: 'template-1', templateVersionId: 'version-1' },
      }));
    });
  });

  // POST /api/generations measures every clip whose length a price or a limit
  // reads; a workflow step is held to the same, with the code catalog standing
  // in for the release the step is quoted at.
  describe('a step’s reference clips', () => {
    const codeCatalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
    const codeOperations = new Map(buildCodeGenerationModelOperations().map((entry) => [entry.modelId, entry]));
    const UNVERIFIED_LENGTH = 'The length of a reference file could not be verified. Upload it again, then retry.';

    beforeEach(() => {
      loadGenerationModelOperationByRevisionMock.mockImplementation(async (...args: unknown[]) => {
        const { modelId } = args[0] as { modelId: string };
        return { catalog: codeCatalog, operation: codeOperations.get(modelId), releaseId: null };
      });
    });

    /** A video step given a prompt and one uploaded clip, which the canvas recorded as 2 s long. */
    async function runClipStep(model: VideoGenerateNodeData['model'], clip: Partial<VideoInputNodeData> = {}) {
      const prompt = createWorkflowNode('text-input', { x: 40, y: 40 });
      const upload = createWorkflowNode('video-input', { x: 40, y: 240 });
      const step = createWorkflowNode('video-generate', { x: 320, y: 40 });
      const graph = normalizeWorkflowGraph({
        nodes: [
          { ...prompt, data: { ...(prompt.data as TextInputNodeData), text: 'Follow this camera move.' } },
          {
            ...upload,
            data: {
              ...(upload.data as VideoInputNodeData),
              videoUrl: 'https://cdn.example.com/clip.mp4',
              durationSeconds: 2,
              ...clip,
            },
          },
          { ...step, data: { ...(step.data as VideoGenerateNodeData), model } },
        ],
        edges: [
          createCanvasEdge(prompt.id, 'text', step.id, 'prompt'),
          createCanvasEdge(upload.id, 'video', step.id, 'reference-video'),
        ],
      });
      const { executeWorkflowRunnableNode } = await import('@/lib/workflow-runner');
      return executeWorkflowRunnableNode({
        supabase: { role: 'runner' } as never,
        userId: 'user-1',
        graph,
        node: graph.nodes.find((candidate) => candidate.id === step.id)!,
        catalogRevision: 'catalog-rev-1',
        clientRequestKeyHash: 'c'.repeat(64),
      });
    }

    it('quotes a clip priced by its seconds at its measured length and sends it', async () => {
      probeMediaDurationSecondsMock.mockResolvedValueOnce(7.3);

      const result = await runClipStep('minimax-h3');

      expect(resolveGenerationMediaSourceMock).toHaveBeenCalledWith(
        { role: 'runner' },
        'https://cdn.example.com/clip.mp4',
        'user-1',
        {},
      );
      expect(probeMediaDurationSecondsMock).toHaveBeenCalledWith('https://cdn.example.com/clip.mp4');
      expect(quoteGenerationModelMock).toHaveBeenCalledWith(expect.objectContaining({
        kind: 'video',
        modelId: 'minimax-h3',
        inputCounts: expect.objectContaining({ videos: 1 }),
        inputMetadata: { referenceVideoDurationsSeconds: [7.3] },
      }));
      expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
        model: 'minimax-h3',
        referenceVideoUrls: ['https://cdn.example.com/clip.mp4'],
        quotedCostCredits: 77,
        // The start reuses the link the clip was measured from, rather than resolving it again.
        resolvedMediaSources: new Map([['https://cdn.example.com/clip.mp4', 'https://cdn.example.com/clip.mp4']]),
      }));
      expect(resolveGenerationMediaSourceMock).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ status: 'processing', generation_id: 'gen-video' });
    });

    // Refused as the start services refuse it, under the code a run worker reads: a
    // `blocked` step reads to a template run as a missing input, and its words were lost.
    it('refuses the step with the reason, with nothing quoted or held, when a clip is shorter than the model takes', async () => {
      // minimax-h3/reference-to-video: each clip 2 to 15 seconds. Kie would refuse it after the hold.
      probeMediaDurationSecondsMock.mockResolvedValueOnce(1.5);

      await expect(runClipStep('minimax-h3')).rejects.toMatchObject({
        status: 400,
        failureCode: PROVIDER_INPUT_REFUSED,
        message: 'MiniMax H3 reference videos must be at least 2 seconds long. Reference video 1 runs 1.5 seconds.',
      });
      expect(quoteGenerationModelMock).not.toHaveBeenCalled();
      expect(startVideoGenerationMock).not.toHaveBeenCalled();
    });

    it('measures a Kling 3.0 element and refuses the step when it is shorter than 3 s', async () => {
      probeMediaDurationSecondsMock.mockResolvedValueOnce(2);

      await expect(runClipStep('kling-3.0-video')).rejects.toMatchObject({
        status: 400,
        failureCode: PROVIDER_INPUT_REFUSED,
        message: 'Kling 3.0 Cinematic video elements must be at least 3 seconds long. Video input runs 2 seconds.',
      });
      expect(quoteGenerationModelMock).not.toHaveBeenCalled();
      expect(startVideoGenerationMock).not.toHaveBeenCalled();
    });

    it('sends a Kling 3.0 element of 3 s or more as before', async () => {
      probeMediaDurationSecondsMock.mockResolvedValueOnce(4);

      const result = await runClipStep('kling-3.0-video');

      expect(result).toMatchObject({ status: 'processing' });
      expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
        model: 'kling-3.0-video',
        klingVideoElements: [expect.objectContaining({ url: 'https://cdn.example.com/clip.mp4' })],
      }));
    });

    // The release caps reference audio by length: each track to the slot's ceiling, and
    // all of them together by a combined-duration rule (15 s for Seedance 2, Fast, Mini
    // and MiniMax H3, 30 s for Seedance 2.5, 10 s for Wan 2.7's one voice). A step's
    // quote counts kind totals and cannot carry a track's length: naming the audio slot
    // in it would switch it to counting named slots alone. So the caps are read from the
    // same release and held to the tracks the step measured.
    describe('a step’s reference audio', () => {
      // Each test below measures and quotes in its own way; the tests after them get the
      // mocks' own implementations back.
      const probeAsCreated = probeMediaDurationSecondsMock.getMockImplementation()!;
      const quoteAsCreated = quoteGenerationModelMock.getMockImplementation()!;
      afterEach(() => {
        probeMediaDurationSecondsMock.mockImplementation(probeAsCreated);
        quoteGenerationModelMock.mockImplementation(quoteAsCreated);
      });

      /** A video step given a prompt, a clip of `clipSeconds` and a track of each length. */
      async function runTrackStep(
        model: VideoGenerateNodeData['model'],
        trackSeconds: number[],
        { clipSeconds = 6, settings = {} }: { clipSeconds?: number; settings?: Partial<VideoGenerateNodeData> } = {},
      ) {
        const lengths = new Map<string, number>([['https://cdn.example.com/clip.mp4', clipSeconds]]);
        trackSeconds.forEach((seconds, index) => lengths.set(`https://cdn.example.com/track-${index + 1}.mp3`, seconds));
        probeMediaDurationSecondsMock.mockImplementation(async (...args: unknown[]) => lengths.get(String(args[0])) ?? null);

        const prompt = createWorkflowNode('text-input', { x: 40, y: 40 });
        const clip = createWorkflowNode('video-input', { x: 40, y: 200 });
        const tracks = trackSeconds.map((_, index) => createWorkflowNode('audio-input', { x: 40, y: 360 + index * 160 }));
        const step = createWorkflowNode('video-generate', { x: 320, y: 40 });
        const graph = normalizeWorkflowGraph({
          nodes: [
            { ...prompt, data: { ...(prompt.data as TextInputNodeData), text: 'Dance to the beat, as in the clip.' } },
            { ...clip, data: { ...(clip.data as VideoInputNodeData), videoUrl: 'https://cdn.example.com/clip.mp4' } },
            ...tracks.map((track, index) => ({
              ...track,
              data: { ...(track.data as AudioInputNodeData), audioUrl: `https://cdn.example.com/track-${index + 1}.mp3` },
            })),
            { ...step, data: { ...(step.data as VideoGenerateNodeData), model, ...settings } },
          ],
          edges: [
            createCanvasEdge(prompt.id, 'text', step.id, 'prompt'),
            createCanvasEdge(clip.id, 'video', step.id, 'reference-video'),
            ...tracks.map((track) => createCanvasEdge(track.id, 'audio', step.id, 'reference-audio')),
          ],
        });
        const node = graph.nodes.find((candidate) => candidate.id === step.id)!;
        const { executeWorkflowRunnableNode } = await import('@/lib/workflow-runner');
        return {
          data: node.data as VideoGenerateNodeData,
          run: () => executeWorkflowRunnableNode({
            supabase: { role: 'runner' } as never,
            userId: 'user-1',
            graph,
            node,
            catalogRevision: 'catalog-rev-1',
            clientRequestKeyHash: 'd'.repeat(64),
          }),
        };
      }

      it.each([
        // Each track within its slot's ceiling, together over the rule's total.
        { model: 'seedance-2-5', tracks: [16, 15], message: 'Reference audio may be at most 30 seconds in total.' },
        { model: 'seedance-2', tracks: [8, 7.5], message: 'Reference audio may be at most 15 seconds in total.' },
        { model: 'seedance-2-fast', tracks: [10, 5.5], message: 'Reference audio may be at most 15 seconds in total.' },
        { model: 'seedance-2-mini', tracks: [11, 2, 2.5], message: 'Reference audio may be at most 15 seconds in total.' },
        { model: 'minimax-h3', tracks: [9, 9], message: 'Reference audio may be at most 15 seconds in total.' },
        // One track over its slot's own ceiling.
        { model: 'seedance-2-5', tracks: [31], message: 'Reference audio assets must be at most 30 seconds each.' },
        { model: 'wan-2.7', tracks: [10.4], message: 'Reference audio assets must be at most 10 seconds each.' },
      ] as const)('refuses $model tracks of $tracks s before the hold', async ({ model, tracks, message }) => {
        const step = await runTrackStep(model, [...tracks]);

        await expect(step.run()).rejects.toMatchObject({ status: 400, failureCode: PROVIDER_INPUT_REFUSED, message });
        expect(startVideoGenerationMock).not.toHaveBeenCalled();
      });

      it.each([
        { model: 'seedance-2-5', tracks: [15, 15] },
        { model: 'seedance-2', tracks: [7.5, 7.5] },
        { model: 'minimax-h3', tracks: [15] },
        { model: 'wan-2.7', tracks: [10] },
      ] as const)('starts $model with tracks of $tracks s, at their caps', async ({ model, tracks }) => {
        const step = await runTrackStep(model, [...tracks]);

        await expect(step.run()).resolves.toMatchObject({ status: 'processing', generation_id: 'gen-video' });
        expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
          model,
          referenceAudioUrls: tracks.map((_, index) => `https://cdn.example.com/track-${index + 1}.mp3`),
        }));
      });

      // Pricing and counts stay those of the kind-total quote every canvas step has had; the
      // references mode it now names is the one the quote read such a step in before.
      it('quotes a step with tracks as it always has: kind totals, the clip’s length, and no slot named', async () => {
        // The code catalog stands in for the step's release.
        const realQuote = (input: GenerationModelQuoteInput) => quoteGenerationModel(
          { ...input, catalogRevision: null },
          { catalog: codeCatalog, operations: codeOperations },
        );
        quoteGenerationModelMock.mockImplementation((input) => realQuote(input as GenerationModelQuoteInput));
        const step = await runTrackStep('seedance-2-5', [12, 9], {
          clipSeconds: 7,
          settings: { aspectRatio: '16:9', duration: 5, resolution: '720p' },
        });

        await step.run();

        const expectedInput: GenerationModelQuoteInput = {
          kind: 'video',
          modelId: 'seedance-2-5',
          settings: {
            mode: step.data.mode,
            aspectRatio: step.data.aspectRatio,
            sound: step.data.sound,
            duration: step.data.duration,
            resolution: step.data.resolution,
            fixedLens: step.data.fixedLens,
            isMultiShot: step.data.isMultiShot,
            referenceMode: 'elements',
          },
          inputCounts: { images: 0, videos: 1, audios: 2 },
          inputMetadata: { referenceVideoDurationsSeconds: [7] },
          catalogRevision: 'catalog-rev-1',
        };
        expect(quoteGenerationModelMock).toHaveBeenCalledTimes(1);
        expect(quoteGenerationModelMock.mock.calls[0][0]).toEqual(expectedInput);
        const settingsBefore = { ...expectedInput.settings };
        delete settingsBefore.referenceMode;
        expect(realQuote(expectedInput)).toEqual(realQuote({ ...expectedInput, settings: settingsBefore }));
        expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
          referenceVideoUrls: ['https://cdn.example.com/clip.mp4'],
          referenceAudioUrls: ['https://cdn.example.com/track-1.mp3', 'https://cdn.example.com/track-2.mp3'],
          quotedCostCredits: realQuote(expectedInput).costCredits,
        }));
      });

      it('quotes a step with no tracks exactly as before', async () => {
        const step = await runTrackStep('seedance-2-5', [], { clipSeconds: 7 });

        await step.run();

        expect(quoteGenerationModelMock.mock.calls[0][0]).toEqual(expect.objectContaining({
          inputCounts: { images: 0, videos: 1, audios: 0 },
          inputMetadata: { referenceVideoDurationsSeconds: [7] },
        }));
        expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({ referenceAudioUrls: [], quotedCostCredits: 77 }));
      });
    });

    it('is blocked, with nothing quoted or held, when a clip’s length cannot be verified', async () => {
      probeMediaDurationSecondsMock.mockResolvedValueOnce(null);

      const result = await runClipStep('wan-3.0');

      expect(result).toEqual({
        status: 'blocked',
        generation_id: null,
        input_snapshot: null,
        output_snapshot: null,
        error_message: UNVERIFIED_LENGTH,
      });
      expect(quoteGenerationModelMock).not.toHaveBeenCalled();
      expect(startVideoGenerationMock).not.toHaveBeenCalled();
    });

    it('measures a prepared Seedance clip by its own link and still sends the asset', async () => {
      probeMediaDurationSecondsMock.mockResolvedValueOnce(4.2);

      await runClipStep('seedance-2', {
        seedanceAsset: createSeedanceAssetMetadata({
          assetId: 'asset-clip-1',
          assetType: 'Video',
          status: 'active',
          sourceUrl: 'https://cdn.example.com/clip.mp4',
        }),
      });

      expect(probeMediaDurationSecondsMock).toHaveBeenCalledWith('https://cdn.example.com/clip.mp4');
      expect(quoteGenerationModelMock).toHaveBeenCalledWith(expect.objectContaining({
        inputMetadata: { referenceVideoDurationsSeconds: [4.2] },
      }));
      expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
        referenceVideoUrls: ['asset-clip-1'],
      }));
    });

    it.each(['wan-2.7', 'wan-3.0-prime', 'gemini-omni-video', 'gemini-omni-1.1-flash'] as const)(
      'quotes and sends the clip a %s step is shown with',
      async (model) => {
        const result = await runClipStep(model);

        expect(quoteGenerationModelMock).toHaveBeenCalledWith(expect.objectContaining({
          modelId: model,
          inputCounts: expect.objectContaining({ videos: 1 }),
        }));
        expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
          model,
          referenceVideoUrls: ['https://cdn.example.com/clip.mp4'],
        }));
        expect(result).toMatchObject({ status: 'processing' });
      },
    );

    it('starts a catalog motion step at its clip’s measured length, rounded up', async () => {
      probeMediaDurationSecondsMock.mockResolvedValueOnce(7.3);
      quoteGenerationModelMock.mockImplementationOnce((input) => ({
        modelId: input.modelId,
        catalogRevision: input.catalogRevision ?? 'current-revision',
        normalizedSettings: (input as { settings?: Record<string, unknown> }).settings ?? {},
        costCredits: 77,
      }));
      const { graph, node } = createSingleStepGraph('motion-generate');
      // Catalog-only settings send a bundled model down the catalog branch, and
      // the release runs it through the generic task adapter.
      const step = { ...node, data: { ...node.data, catalogSettings: { resolution: '720p' } } };
      const modelId = String((step.data as { model?: unknown }).model);
      loadGenerationModelOperationByRevisionMock.mockImplementationOnce(async () => ({
        catalog: codeCatalog,
        operation: { ...codeOperations.get(modelId)!, adapterKey: 'kie-task-v1' },
        releaseId: null,
      }));

      const { executeWorkflowRunnableNode } = await import('@/lib/workflow-runner');
      const result = await executeWorkflowRunnableNode({
        supabase: { role: 'runner' } as never,
        userId: 'user-1',
        graph: { ...graph, nodes: graph.nodes.map((candidate) => (candidate.id === step.id ? step : candidate)) },
        node: step,
        catalogRevision: 'catalog-rev-1',
      });

      expect(probeMediaDurationSecondsMock).toHaveBeenCalledWith('https://cdn.example.com/reference.mp4');
      expect(quoteGenerationModelMock).toHaveBeenCalledWith(expect.objectContaining({
        kind: 'motion',
        settings: expect.objectContaining({ duration: 8 }),
      }));
      expect(startCatalogGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
        settings: expect.objectContaining({ duration: 8 }),
        inputs: expect.arrayContaining([expect.objectContaining({ kind: 'video', durationSeconds: 7.3 })]),
        quotedCostCredits: 77,
      }));
      expect(result).toMatchObject({ status: 'processing', generation_id: 'gen-catalog' });
    });

    // A catalog motion step places its picture and clip by the motion rule the web motion page
    // places its own by (protocol's catalogMotionInputSlots). It used to rename each standard
    // handle to the model's one slot of its kind, which agreed on every published model, and
    // left `characterImage`, a slot such a model does not declare, beside two image slots. These
    // run the step on the catalog path (`kie-task-v1`) with the slots each case publishes; Kling 3.0
    // itself runs on `motion-v1`, whose step quotes by kind totals and sends no slots.
    describe('a catalog motion step’s slots', () => {
      async function slotsSent(inputModes?: CatalogInputMode[]) {
        const { graph, node } = createSingleStepGraph('motion-generate');
        const step = { ...node, data: { ...node.data, catalogSettings: { resolution: '720p' } } };
        const modelId = String((step.data as { model?: unknown }).model);
        const descriptor = codeCatalog.models.find((model) => model.id === modelId && model.kind === 'motion')!;
        const published = inputModes ? { ...descriptor, inputModes } : descriptor;
        loadGenerationModelOperationByRevisionMock.mockImplementationOnce(async () => ({
          catalog: { ...codeCatalog, models: codeCatalog.models.map((model) => (model === descriptor ? published : model)) },
          operation: { ...codeOperations.get(modelId)!, adapterKey: 'kie-task-v1' },
          releaseId: null,
        }));
        probeMediaDurationSecondsMock.mockResolvedValueOnce(7.3);
        startCatalogGenerationMock.mockClear();

        const { executeWorkflowRunnableNode } = await import('@/lib/workflow-runner');
        await executeWorkflowRunnableNode({
          supabase: { role: 'runner' } as never,
          userId: 'user-1',
          graph: { ...graph, nodes: graph.nodes.map((candidate) => (candidate.id === step.id ? step : candidate)) },
          node: step,
          catalogRevision: 'catalog-rev-1',
        });
        expect(startCatalogGenerationMock).toHaveBeenCalledTimes(1);
        const { inputs, settings } = startCatalogGenerationMock.mock.calls[0][0] as {
          inputs: Array<{ slot: string; kind: string; url?: string }>;
          settings: Record<string, string | number>;
        };
        return {
          sent: inputs.map((input) => `${input.slot}:${input.kind}:${input.url}`),
          // The web motion page's plan of the same run.
          planned: planMotionRunInputs(published, settings).map((input) => input.slot),
        };
      }

      it('sends the code catalog’s motion-inputs slots', async () => {
        const { sent, planned } = await slotsSent();
        expect(sent).toEqual(['characterImage:image:https://cdn.example.com/character.png', 'referenceVideo:video:https://cdn.example.com/reference.mp4']);
        expect(planned).toEqual(['characterImage', 'referenceVideo']);
      });

      // Production's Kling 3.0 publishes the code catalog's slots (the case above) since release
      // kling-3-motion-inputs-20261101; a rollback of it serves the plain reference slots again.
      it('sends the plain reference slots Kling 3.0 has on a rollback, as the web motion page does', async () => {
        const { sent, planned } = await slotsSent(ROLLBACK_KLING_3_MOTION_MODES);
        expect(sent).toEqual(['imageReferences:image:https://cdn.example.com/character.png', 'videoReferences:video:https://cdn.example.com/reference.mp4']);
        expect(planned).toEqual(['imageReferences', 'videoReferences']);
      });

      it('puts the picture in the slot the run must fill when the model has two image slots', async () => {
        const { sent, planned } = await slotsSent([{
          key: 'default',
          label: 'Default',
          default: true,
          slots: [
            { key: 'imageReferences', label: 'Reference images', kind: 'image', role: 'reference', min: 0, max: 2 },
            { key: 'portrait', label: 'Character', kind: 'image', role: 'reference', min: 1, max: 1 },
            { key: 'videoReferences', label: 'Reference videos', kind: 'video', role: 'reference', min: 1, max: 1 },
          ],
        }]);
        expect(sent).toEqual(['portrait:image:https://cdn.example.com/character.png', 'videoReferences:video:https://cdn.example.com/reference.mp4']);
        expect(planned).toEqual(['portrait', 'videoReferences']);
      });

      // The canvas passes on an image input it has no file for, as a reference without a
      // link. The step's guard took any image reference, and the run then left that one out,
      // so the step reached its quote with the clip alone.
      it('is blocked, with nothing quoted or held, when its picture input carries no file', async () => {
        const { graph, node } = createSingleStepGraph('motion-generate');
        const step = { ...node, data: { ...node.data, catalogSettings: { resolution: '720p' } } };
        const modelId = String((step.data as { model?: unknown }).model);
        loadGenerationModelOperationByRevisionMock.mockImplementationOnce(async () => ({
          catalog: codeCatalog,
          operation: { ...codeOperations.get(modelId)!, adapterKey: 'kie-task-v1' },
          releaseId: null,
        }));
        probeMediaDurationSecondsMock.mockResolvedValueOnce(7.3);
        quoteGenerationModelMock.mockClear();
        startCatalogGenerationMock.mockClear();
        const nodes = graph.nodes.map((candidate) => {
          if (candidate.id === step.id) return step;
          if (candidate.type !== 'image-input') return candidate;
          return { ...candidate, data: { ...(candidate.data as ImageInputNodeData), imageUrl: null, storagePath: null } };
        });

        const { executeWorkflowRunnableNode } = await import('@/lib/workflow-runner');
        const result = await executeWorkflowRunnableNode({
          supabase: { role: 'runner' } as never,
          userId: 'user-1',
          graph: { ...graph, nodes } as WorkflowCanvasGraph,
          node: step,
          catalogRevision: 'catalog-rev-1',
        });

        expect(result).toMatchObject({ status: 'blocked', error_message: 'Motion control requires both an image input and a video input.' });
        expect(quoteGenerationModelMock).not.toHaveBeenCalled();
        expect(startCatalogGenerationMock).not.toHaveBeenCalled();
      });

      it('keeps the motion-inputs slot for a picture the model opens no slot for, and its quote says why', async () => {
        const { sent, planned } = await slotsSent([{
          key: 'default',
          label: 'Default',
          default: true,
          slots: [
            { key: 'imageReferences', label: 'Reference images', kind: 'image', role: 'reference', min: 0, max: 0 },
            { key: 'videoReferences', label: 'Reference videos', kind: 'video', role: 'reference', min: 1, max: 1 },
          ],
        }]);
        expect(sent).toEqual(['characterImage:image:https://cdn.example.com/character.png', 'videoReferences:video:https://cdn.example.com/reference.mp4']);
        expect(planned).toEqual(['characterImage', 'videoReferences']);
      });
    });
  });

  // A step's quote is its credit hold, so it is asked about the run the step starts: the
  // mode the video start routes it to and the pictures it sends, its frames among them.
  // Vidu Q4 and Hailuo 2.3 have no run without a picture, and a quote that counted no
  // frames refused every step of theirs that had a start frame alone.
  describe('a video step’s frames', () => {
    const codeCatalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
    const codeOperations = new Map(buildCodeGenerationModelOperations().map((entry) => [entry.modelId, entry]));
    const quoteAsCreated = quoteGenerationModelMock.getMockImplementation()!;
    // The release loader and the probe go back to what they were before each test here, not
    // to their first implementations: a later test leans on the release an earlier one left.
    let loadBefore = loadGenerationModelOperationByRevisionMock.getMockImplementation();
    let probeBefore = probeMediaDurationSecondsMock.getMockImplementation();

    beforeEach(() => {
      loadBefore = loadGenerationModelOperationByRevisionMock.getMockImplementation();
      probeBefore = probeMediaDurationSecondsMock.getMockImplementation();
      // The code catalog stands in for the step's release, for its quote and for the limits
      // a step that sends tracks measures them against.
      quoteGenerationModelMock.mockImplementation((input) => quoteGenerationModel(
        { ...(input as GenerationModelQuoteInput), catalogRevision: null },
        { catalog: codeCatalog, operations: codeOperations },
      ));
      loadGenerationModelOperationByRevisionMock.mockImplementation(async (...args: unknown[]) => {
        const { modelId } = args[0] as { modelId: string };
        return { catalog: codeCatalog, operation: codeOperations.get(modelId), releaseId: null };
      });
    });

    afterEach(() => {
      quoteGenerationModelMock.mockImplementation(quoteAsCreated);
      if (loadBefore) loadGenerationModelOperationByRevisionMock.mockImplementation(loadBefore);
      if (probeBefore) probeMediaDurationSecondsMock.mockImplementation(probeBefore);
    });

    /** A video step given a prompt and an uploaded picture on each frame input named. */
    async function runFrameStep(model: VideoGenerateNodeData['model'], frames: Array<'start-frame' | 'end-frame'>) {
      const prompt = createWorkflowNode('text-input', { x: 40, y: 40 });
      const pictures = frames.map((_, index) => createWorkflowNode('image-input', { x: 40, y: 200 + index * 160 }));
      const step = createWorkflowNode('video-generate', { x: 320, y: 40 });
      const graph = normalizeWorkflowGraph({
        nodes: [
          { ...prompt, data: { ...(prompt.data as TextInputNodeData), text: 'The camera pushes in slowly.' } },
          ...pictures.map((picture, index) => ({
            ...picture,
            data: { ...(picture.data as ImageInputNodeData), imageUrl: `https://cdn.example.com/frame-${index + 1}.png` },
          })),
          { ...step, data: { ...(step.data as VideoGenerateNodeData), model } },
        ],
        edges: [
          createCanvasEdge(prompt.id, 'text', step.id, 'prompt'),
          ...pictures.map((picture, index) => createCanvasEdge(picture.id, 'image', step.id, frames[index])),
        ],
      });
      const node = graph.nodes.find((candidate) => candidate.id === step.id)!;
      const { executeWorkflowRunnableNode } = await import('@/lib/workflow-runner');
      return {
        data: node.data as VideoGenerateNodeData,
        run: () => executeWorkflowRunnableNode({
          supabase: {} as never,
          userId: 'user-1',
          graph,
          node,
          catalogRevision: 'catalog-rev-1',
          clientRequestKeyHash: 'e'.repeat(64),
        }),
      };
    }

    it.each(['vidu-q4', 'hailuo-2.3'] as const)('quotes a %s step given a start frame alone, and holds the price of its run', async (model) => {
      const step = await runFrameStep(model, ['start-frame']);

      await expect(step.run()).resolves.toMatchObject({ status: 'processing', generation_id: 'gen-video' });
      // The video start's own price for the run it sends: a picture, so an image-to-video run.
      const price = getVideoCost(model, {
        mode: step.data.mode,
        sound: step.data.sound,
        durationSeconds: step.data.duration,
        resolution: step.data.resolution,
        hasReferenceImage: true,
      });
      expect(price).toBeGreaterThan(0);
      expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
        model,
        startImageUrl: 'https://cdn.example.com/frame-1.png',
        endImageUrl: null,
        references: [],
        referenceMode: 'frames',
        quotedCostCredits: price,
      }));
    });

    type StepHandle = 'start-frame' | 'end-frame' | 'image-reference' | 'reference-audio';

    /** A video step given a prompt and an uploaded file on each input named. */
    async function runStepWith(model: VideoGenerateNodeData['model'], handles: StepHandle[]) {
      probeMediaDurationSecondsMock.mockImplementation(async () => 5);
      const prompt = createWorkflowNode('text-input', { x: 40, y: 40 });
      const sources = handles.map((handle, index) => {
        const position = { x: 40, y: 200 + index * 160 };
        if (handle === 'reference-audio') {
          const track = createWorkflowNode('audio-input', position);
          return { ...track, data: { ...(track.data as AudioInputNodeData), audioUrl: `https://cdn.example.com/track-${index + 1}.mp3` } };
        }
        const picture = createWorkflowNode('image-input', position);
        return { ...picture, data: { ...(picture.data as ImageInputNodeData), imageUrl: `https://cdn.example.com/picture-${index + 1}.png` } };
      });
      const step = createWorkflowNode('video-generate', { x: 320, y: 40 });
      const graph = normalizeWorkflowGraph({
        nodes: [
          { ...prompt, data: { ...(prompt.data as TextInputNodeData), text: 'The camera pushes in slowly.' } },
          ...sources,
          { ...step, data: { ...(step.data as VideoGenerateNodeData), model } },
        ],
        edges: [
          createCanvasEdge(prompt.id, 'text', step.id, 'prompt'),
          ...sources.map((source, index) => createCanvasEdge(
            source.id,
            handles[index] === 'reference-audio' ? 'audio' : 'image',
            step.id,
            handles[index]!,
          )),
        ],
      });
      const node = graph.nodes.find((candidate) => candidate.id === step.id)!;
      const { executeWorkflowRunnableNode } = await import('@/lib/workflow-runner');
      return {
        graph,
        node,
        run: () => executeWorkflowRunnableNode({
          supabase: {} as never,
          userId: 'user-1',
          graph,
          node,
          catalogRevision: 'catalog-rev-1',
          clientRequestKeyHash: 'f'.repeat(64),
        }),
      };
    }

    // Wan 2.7 and Grok Imagine Video 1.5 keep a start frame beside their references only in a
    // references run: started in the frames mode, such a step was refused on every run.
    it('starts a Wan 2.7 step with a start frame and reference pictures in the references mode it was quoted in', async () => {
      const step = await runStepWith('wan-2.7', ['start-frame', 'image-reference', 'image-reference']);

      await expect(step.run()).resolves.toMatchObject({ status: 'processing' });
      expect(quoteGenerationModelMock.mock.calls[0][0]).toEqual(expect.objectContaining({
        settings: expect.objectContaining({ referenceMode: 'elements' }),
        inputCounts: { images: 2, videos: 0, audios: 0 },
      }));
      expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
        model: 'wan-2.7',
        startImageUrl: 'https://cdn.example.com/picture-1.png',
        references: [expect.anything(), expect.anything()],
        referenceMode: 'elements',
      }));
    });

    // The canvas and a template price a step from its connections; the runner holds the quote of
    // what it sends. The two must read one step alike, or a price shown is not the price held.
    it.each([
      { model: 'vidu-q4', handles: ['start-frame'] },
      { model: 'kling-3.0-video', handles: ['start-frame', 'end-frame'] },
      { model: 'seedance-2', handles: ['start-frame', 'end-frame'] },
      { model: 'wan-2.7', handles: ['start-frame', 'image-reference', 'image-reference'] },
      { model: 'gemini-omni-video', handles: Array<StepHandle>(5).fill('image-reference') },
      { model: 'gemini-omni-video', handles: ['image-reference', 'reference-audio'] },
    ] as Array<{ model: VideoGenerateNodeData['model']; handles: StepHandle[] }>)(
      'reads a $model step with $handles as the canvas prices it',
      async ({ model, handles }) => {
        const step = await runStepWith(model, handles);
        const { planWorkflowStepPrice } = await import('@/app/create-workflow/useWorkflowRunPrices');
        const plan = planWorkflowStepPrice(step.graph, step.node);
        if (plan.kind !== 'quote') throw new Error(`the canvas has no price: ${plan.kind}`);

        // A step its quote refuses is refused here too; the quote is asked either way.
        await step.run().catch(() => undefined);

        expect(quoteGenerationModelMock).toHaveBeenCalledTimes(1);
        const held = quoteGenerationModelMock.mock.calls[0][0] as GenerationModelQuoteInput;
        expect({ mode: held.settings?.referenceMode, counts: held.inputCounts })
          .toEqual({ mode: plan.input.settings?.referenceMode, counts: plan.input.inputCounts });
      },
    );

    it('sends a Kling O3 step its named subjects, quoted in the subjects mode by their pictures', async () => {
      const prompt = createWorkflowNode('text-input', { x: 40, y: 40 });
      const handles = ['maya', 'leo', 'maya', 'leo', 'leo'];
      const pictures = handles.map((_, index) => createWorkflowNode('image-input', { x: 40, y: 200 + index * 160 }));
      const step = createWorkflowNode('video-generate', { x: 320, y: 40 });
      const graph = normalizeWorkflowGraph({
        nodes: [
          { ...prompt, data: { ...(prompt.data as TextInputNodeData), text: '@maya and @leo dance in the rain.' } },
          ...pictures.map((picture, index) => ({
            ...picture,
            data: {
              ...(picture.data as ImageInputNodeData),
              imageUrl: `https://cdn.example.com/subject-${index + 1}.png`,
              referenceHandle: handles[index],
            },
          })),
          { ...step, data: { ...(step.data as VideoGenerateNodeData), model: 'kling-o3' } },
        ],
        edges: [
          createCanvasEdge(prompt.id, 'text', step.id, 'prompt'),
          ...pictures.map((picture) => createCanvasEdge(picture.id, 'image', step.id, 'subject-image')),
        ],
      });
      const node = graph.nodes.find((candidate) => candidate.id === step.id)!;
      const { executeWorkflowRunnableNode } = await import('@/lib/workflow-runner');

      await executeWorkflowRunnableNode({
        supabase: {} as never,
        userId: 'user-1',
        graph,
        node,
        catalogRevision: 'catalog-rev-1',
        clientRequestKeyHash: 'f'.repeat(64),
      });

      expect(quoteGenerationModelMock).toHaveBeenCalledTimes(1);
      expect(quoteGenerationModelMock.mock.calls[0][0]).toEqual(expect.objectContaining({
        settings: expect.objectContaining({ referenceMode: 'subjects' }),
        inputCounts: { images: 5, videos: 0, audios: 0 },
      }));
      expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
        model: 'kling-o3',
        klingSubjects: [
          { handle: '@maya', displayName: 'maya', images: [{ url: 'https://cdn.example.com/subject-1.png', storagePath: null }, { url: 'https://cdn.example.com/subject-3.png', storagePath: null }] },
          {
            handle: '@leo',
            displayName: 'leo',
            images: [
              { url: 'https://cdn.example.com/subject-2.png', storagePath: null },
              { url: 'https://cdn.example.com/subject-4.png', storagePath: null },
              { url: 'https://cdn.example.com/subject-5.png', storagePath: null },
            ],
          },
        ],
        references: [],
        startImageUrl: null,
        referenceMode: 'elements',
      }));
    });

    it.each(['kling-3.0-video', 'seedance-2', 'seedance-2-5'] as const)(
      'asks the quote about the frames a %s step sends, in the mode it sends them',
      async (model) => {
        const step = await runFrameStep(model, ['start-frame', 'end-frame']);

        await step.run();

        expect(quoteGenerationModelMock).toHaveBeenCalledTimes(1);
        expect(quoteGenerationModelMock.mock.calls[0][0]).toEqual(expect.objectContaining({
          settings: expect.objectContaining({ referenceMode: 'frames' }),
          inputCounts: { images: 2, videos: 0, audios: 0 },
        }));
        // The Seedance 2 family's frame pair goes as frames (first_frame_url, last_frame_url),
        // not as reference pictures.
        expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
          model,
          startImageUrl: 'https://cdn.example.com/frame-1.png',
          endImageUrl: 'https://cdn.example.com/frame-2.png',
          references: [],
          referenceMode: 'frames',
        }));
      },
    );
  });

  describe('the request key a step is run with', () => {
    const stepStarts = Object.entries(STEP_START_SERVICES) as Array<[WorkflowNodeKind, StepStartService | null]>;

    /** Runs one node of the kind with a request key, and says what each start service was asked. */
    async function runSingleStep(kind: WorkflowNodeKind) {
      const services = await import('@/lib/generation-services');
      const starts: Record<StepStartService, ReturnType<typeof vi.fn>> = {
        startImageGeneration: vi.mocked(services.startImageGeneration),
        startVideoGeneration: startVideoGenerationMock,
        startMotionGeneration: vi.mocked(services.startMotionGeneration),
        startVoiceoverGeneration: vi.mocked(services.startVoiceoverGeneration),
        startSoundEffectGeneration: vi.mocked(services.startSoundEffectGeneration),
      };
      for (const start of Object.values(starts)) {
        start.mockResolvedValue({ predictionId: 'pred-step', remainingCredits: 42, cost: 7, generationId: 'gen-step' });
      }
      const { graph, node } = createSingleStepGraph(kind);

      const { executeWorkflowRunnableNode } = await import('@/lib/workflow-runner');
      const result = await executeWorkflowRunnableNode({
        supabase: {} as never,
        userId: 'user-1',
        graph,
        node,
        catalogRevision: 'catalog-rev-1',
        clientRequestKeyHash: 'a'.repeat(64),
      });

      return { result, starts };
    }

    it.each(
      stepStarts.filter((entry): entry is [WorkflowNodeKind, StepStartService] => entry[1] !== null),
    )('reaches the %s start', async (kind, startService) => {
      const { result, starts } = await runSingleStep(kind);

      for (const [name, start] of Object.entries(starts)) {
        expect(start, name).toHaveBeenCalledTimes(name === startService ? 1 : 0);
      }
      expect(starts[startService]).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'user-1',
        clientRequestKeyHash: 'a'.repeat(64),
      }));
      expect(result).toMatchObject({ status: 'processing', generation_id: 'gen-step' });
    });

    it.each(
      stepStarts.filter(([, startService]) => startService === null).map(([kind]) => kind),
    )('starts nothing for %s', async (kind) => {
      const { result, starts } = await runSingleStep(kind);

      for (const [name, start] of Object.entries(starts)) {
        expect(start, name).not.toHaveBeenCalled();
      }
      expect(result).toMatchObject({ status: 'blocked', generation_id: null });
    });
  });

  // F12 moved advancing off the read path. These tests exercise the runner's
  // advance logic, so they drive advanceWorkflowRunOnce directly -- which is
  // what the durable queue worker calls. The pure-read contract of
  // getWorkflowRunDetails is pinned separately below.
  it('advances a processing run so queued downstream nodes resume when the worker claims it', async () => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    startVideoGenerationMock.mockResolvedValue({
      predictionId: 'pred-video',
      remainingCredits: 42,
      cost: 30,
      generationId: 'gen-video',
    });

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    const run = await advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    expect(syncGenerationStatusesMock).toHaveBeenCalledTimes(1);
    // The worker is where a failed step's "Your … failed" push is sent from when
    // the provider callback never arrived, so it must not switch that off.
    expect(syncGenerationStatusesMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ notifyFailures: false }),
    );
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
    expect(startVideoGenerationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: 'Launch video prompt',
        startImageUrl: 'https://signed.example.com/generated_images%2Fuser-1%2Fhero-frame.png',
      })
    );
    expect(run.status).toBe('processing');
    expect(run.steps?.find((step) => step.node_id === state.imageNodeId)).toMatchObject({
      status: 'succeeded',
      generation_id: 'gen-image',
    });
    expect(run.steps?.find((step) => step.node_id === state.videoNodeId)).toMatchObject({
      status: 'processing',
      generation_id: 'gen-video',
    });
    expect(state.graph.nodes.find((node) => node.id === state.videoNodeId)?.data.runState.status).toBe('idle');
  });

  describe('a utility step', () => {
    const FRAME_OUTPUT = 'generated_images/user-1/workflow-output-run-1-frame.jpg';

    it('is cut inside the worker, and the step after it starts from what it made in the same advance', async () => {
      const state = createFrameChainState();
      const supabase = createSupabaseMock(state);
      executeWorkflowUtilityNodeMock.mockResolvedValueOnce({
        status: 'succeeded',
        input_snapshot: { sourceNodeId: 'clip', position: 'last' },
        output_snapshot: { outputUrl: FRAME_OUTPUT, outputKind: 'image', bytes: 2048, clipSeconds: 8 },
      });

      const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
      const run = await advanceWorkflowRunOnce({ supabase: supabase as never, canvasId: state.run.canvas_id, runId: state.run.id });

      expect(executeWorkflowUtilityNodeMock).toHaveBeenCalledTimes(1);
      const [call] = executeWorkflowUtilityNodeMock.mock.calls[0] as [{ userId: string; runId: string; node: { id: string }; graph: WorkflowCanvasGraph; supabase: unknown }];
      expect(call).toMatchObject({ userId: 'user-1', runId: 'run-1', node: { id: state.frameNodeId } });
      expect(call.supabase).toBe(supabase);
      expect(call.graph.nodes.some((node) => node.type === 'video-input')).toBe(true);

      const frameStep = state.steps.find((step) => step.id === 'step-frame')!;
      expect(frameStep).toMatchObject({
        status: 'succeeded',
        generation_id: null,
        output_snapshot: { outputUrl: FRAME_OUTPUT, outputKind: 'image' },
        error_message: null,
      });
      expect(frameStep.started_at).toEqual(expect.any(String));
      expect(frameStep.finished_at).toEqual(expect.any(String));

      // The next step is handed the frame's stored path, which its start resolves through the
      // account's own storage (resolveGenerationMediaSource) and keeps as the input's source.
      expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
      expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
        prompt: 'Carry on from here',
        startImageUrl: FRAME_OUTPUT,
      }));
      expect(run.steps?.find((step) => step.node_id === state.videoNodeId)).toMatchObject({ status: 'processing', generation_id: 'gen-video' });
    });

    it('ends failed, in the words it gave, when its clip cannot be used, and nothing after it starts', async () => {
      const state = createFrameChainState();
      const supabase = createSupabaseMock(state);
      executeWorkflowUtilityNodeMock.mockResolvedValueOnce({
        status: 'failed',
        input_snapshot: { sourceNodeId: 'clip', position: 'last' },
        error_message: 'Clips of up to 60 s can be edited; this one is 75 s.',
      });

      const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
      const run = await advanceWorkflowRunOnce({ supabase: supabase as never, canvasId: state.run.canvas_id, runId: state.run.id });

      expect(state.steps.find((step) => step.id === 'step-frame')).toMatchObject({
        status: 'failed',
        output_snapshot: null,
        error_message: 'Clips of up to 60 s can be edited; this one is 75 s.',
      });
      expect(state.steps.find((step) => step.id === 'step-video')).toMatchObject({ status: 'blocked' });
      expect(startVideoGenerationMock).not.toHaveBeenCalled();
      expect(run.status).toBe('failed');
    });

    it('stays queued for the worker’s next try when storage or the machine fails it', async () => {
      const state = createFrameChainState();
      const supabase = createSupabaseMock(state);
      executeWorkflowUtilityNodeMock.mockRejectedValueOnce(new Error('The step\'s output could not be stored: upstream connect error'));

      const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
      await expect(advanceWorkflowRunOnce({ supabase: supabase as never, canvasId: state.run.canvas_id, runId: state.run.id }))
        .rejects.toThrow('could not be stored');

      expect(state.steps.find((step) => step.id === 'step-frame')).toMatchObject({ status: 'queued', output_snapshot: null });
      expect(startVideoGenerationMock).not.toHaveBeenCalled();
    });

    it('starts no cut late in an advance, and leaves it queued for the run’s next pickup', async () => {
      const state = createFrameChainState();
      // A second frame step from the same clip, after the first.
      const second = createWorkflowNode('video-frame', { x: 280, y: 400 });
      const clip = state.graph.nodes.find((node) => node.type === 'video-input')!;
      state.graph = normalizeWorkflowGraph({
        ...state.graph,
        nodes: [...state.graph.nodes, { ...second, id: 'video-frame-z' }],
        edges: [...state.graph.edges, createCanvasEdge(clip.id, 'video', 'video-frame-z', 'video')],
      });
      state.run.graph_snapshot = normalizeWorkflowGraph(state.graph);
      // A branch run from the clip, so both frame steps are in it, the first ordered first.
      state.run.start_node_id = clip.id;
      state.steps.unshift({ id: 'step-clip', node_id: clip.id, status: 'queued', generation_id: null, input_snapshot: null, output_snapshot: null, error_message: null, started_at: null, finished_at: null });
      state.steps.push({ id: 'step-frame-z', node_id: 'video-frame-z', status: 'queued', generation_id: null, input_snapshot: null, output_snapshot: null, error_message: null, started_at: null, finished_at: null });
      const supabase = createSupabaseMock(state);
      const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
      const { latestWorkflowUtilityStepStartMs } = await import('@/lib/workflow-utility-steps');
      let now = Date.parse('2026-12-02T10:00:00.000Z');
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      // The first cut takes the function's time up to past the latest a frame may start.
      executeWorkflowUtilityNodeMock.mockImplementationOnce(async () => {
        now = latestWorkflowUtilityStepStartMs({ type: 'video-frame' }, now) + 1;
        return {
          status: 'succeeded',
          input_snapshot: { position: 'last' },
          output_snapshot: { outputUrl: FRAME_OUTPUT, outputKind: 'image' },
        };
      });

      const run = await advanceWorkflowRunOnce({ supabase: supabase as never, canvasId: state.run.canvas_id, runId: state.run.id });

      expect(executeWorkflowUtilityNodeMock).toHaveBeenCalledTimes(1);
      expect((executeWorkflowUtilityNodeMock.mock.calls[0]![0] as { node: { id: string } }).node.id).toBe(state.frameNodeId);
      expect(state.steps.find((step) => step.id === 'step-frame')).toMatchObject({ status: 'succeeded' });
      expect(state.steps.find((step) => step.id === 'step-frame-z')).toMatchObject({ status: 'queued', output_snapshot: null });
      // A generator after the budget still starts: only cuts wait for the next pickup.
      expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
      expect(run.status).toBe('processing');

      // Without the budget spent, the second frame is cut in the same advance.
      const fresh = createFrameChainState();
      const freshClip = fresh.graph.nodes.find((node) => node.type === 'video-input')!;
      fresh.graph = normalizeWorkflowGraph({
        ...fresh.graph,
        nodes: [...fresh.graph.nodes, { ...second, id: 'video-frame-z' }],
        edges: [...fresh.graph.edges, createCanvasEdge(freshClip.id, 'video', 'video-frame-z', 'video')],
      });
      fresh.run.graph_snapshot = normalizeWorkflowGraph(fresh.graph);
      fresh.run.start_node_id = freshClip.id;
      fresh.steps.unshift({ id: 'step-clip', node_id: freshClip.id, status: 'queued', generation_id: null, input_snapshot: null, output_snapshot: null, error_message: null, started_at: null, finished_at: null });
      fresh.steps.push({ id: 'step-frame-z', node_id: 'video-frame-z', status: 'queued', generation_id: null, input_snapshot: null, output_snapshot: null, error_message: null, started_at: null, finished_at: null });
      executeWorkflowUtilityNodeMock.mockResolvedValue({
        status: 'succeeded',
        input_snapshot: { position: 'last' },
        output_snapshot: { outputUrl: FRAME_OUTPUT, outputKind: 'image' },
      });
      await advanceWorkflowRunOnce({ supabase: createSupabaseMock(fresh) as never, canvasId: fresh.run.canvas_id, runId: fresh.run.id });
      expect(executeWorkflowUtilityNodeMock).toHaveBeenCalledTimes(3);
      expect(fresh.steps.find((step) => step.id === 'step-frame-z')).toMatchObject({ status: 'succeeded' });
    });

    it('hands a split’s AFTER part to the step on that point, in the same advance', async () => {
      const state = createFrameChainState();
      const clip = state.graph.nodes.find((node) => node.type === 'video-input')!;
      const split = createWorkflowNode('video-split', { x: 160, y: 40 });
      // The frame now takes its clip from the split's AFTER point.
      state.graph = normalizeWorkflowGraph({
        ...state.graph,
        nodes: [...state.graph.nodes, { ...split, id: 'video-split-1' }],
        edges: [
          ...state.graph.edges.filter((edge) => edge.target !== state.frameNodeId),
          createCanvasEdge(clip.id, 'video', 'video-split-1', 'video'),
          createCanvasEdge('video-split-1', 'video-after', state.frameNodeId, 'video'),
        ],
      });
      state.run.graph_snapshot = normalizeWorkflowGraph(state.graph);
      state.run.start_node_id = 'video-split-1';
      state.steps.unshift({ id: 'step-split', node_id: 'video-split-1', status: 'queued', generation_id: null, input_snapshot: null, output_snapshot: null, error_message: null, started_at: null, finished_at: null });
      executeWorkflowUtilityNodeMock
        .mockResolvedValueOnce({
          status: 'succeeded',
          input_snapshot: { cutAt: 'scene' },
          output_snapshot: {
            outputUrl: 'generated_videos/user-1/workflow-output-run-1-video-split-1.mp4',
            outputKind: 'video',
            outputs: { 'video-after': 'generated_videos/user-1/workflow-output-run-1-video-split-1-after.mp4' },
          },
        })
        .mockResolvedValueOnce({
          status: 'succeeded',
          input_snapshot: { position: 'last' },
          output_snapshot: { outputUrl: FRAME_OUTPUT, outputKind: 'image' },
        });

      const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
      await advanceWorkflowRunOnce({ supabase: createSupabaseMock(state) as never, canvasId: state.run.canvas_id, runId: state.run.id });

      expect(executeWorkflowUtilityNodeMock).toHaveBeenCalledTimes(2);
      const [frameCall] = executeWorkflowUtilityNodeMock.mock.calls[1] as [{ node: { id: string }; graph: WorkflowCanvasGraph }];
      expect(frameCall.node.id).toBe(state.frameNodeId);
      const splitNode = frameCall.graph.nodes.find((node) => node.id === 'video-split-1')!;
      expect(splitNode.data.runState.outputs).toEqual({ 'video-after': 'generated_videos/user-1/workflow-output-run-1-video-split-1-after.mp4' });
      expect(state.steps.find((step) => step.id === 'step-split')).toMatchObject({
        status: 'succeeded',
        output_snapshot: { outputs: { 'video-after': 'generated_videos/user-1/workflow-output-run-1-video-split-1-after.mp4' } },
      });
    });

    it('says it held a cut back for time, so the run is passed over again while a gate awaits approval', async () => {
      const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
      const { latestWorkflowUtilityStepStartMs } = await import('@/lib/workflow-utility-steps');
      const now = Date.parse('2026-12-02T10:00:00.000Z');
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      const state = createFrameChainState();
      const clip = state.graph.nodes.find((node) => node.type === 'video-input')!;
      const gate = createWorkflowNode('approval-gate', { x: 280, y: 400 });
      state.graph = normalizeWorkflowGraph({
        ...state.graph,
        nodes: [...state.graph.nodes, { ...gate, id: 'gate', data: { ...gate.data, mediaKind: 'video' } }],
        edges: [...state.graph.edges, createCanvasEdge(clip.id, 'video', 'gate', 'video')],
      });
      state.run.graph_snapshot = normalizeWorkflowGraph(state.graph);
      state.steps.push({ id: 'step-gate', node_id: 'gate', status: 'awaiting_approval', generation_id: null, input_snapshot: null, output_snapshot: null, error_message: null, started_at: '2026-12-02T09:59:00.000Z', finished_at: null });

      const run = await advanceWorkflowRunOnce({
        supabase: createSupabaseMock(state) as never,
        canvasId: state.run.canvas_id,
        runId: state.run.id,
        invocationStartedAtMs: now - latestWorkflowUtilityStepStartMs({ type: 'video-frame' }, 0) - 1,
      });

      expect(executeWorkflowUtilityNodeMock).not.toHaveBeenCalled();
      expect(state.steps.find((step) => step.id === 'step-frame')).toMatchObject({ status: 'queued' });
      expect(run).toMatchObject({ status: 'awaiting_approval', heldForTime: true });
    });

    it('holds a cut whose staging used the time ffmpeg needed, and keeps the run for its next pass', async () => {
      const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
      const { WorkflowUtilityStepOutOfTimeError } = await import('@/lib/workflow-utility-steps');
      const state = createFrameChainState();
      executeWorkflowUtilityNodeMock.mockRejectedValueOnce(new WorkflowUtilityStepOutOfTimeError());

      const run = await advanceWorkflowRunOnce({ supabase: createSupabaseMock(state) as never, canvasId: state.run.canvas_id, runId: state.run.id });

      // Told by when its ffmpeg must end, and left queued, not failed, when it could not.
      expect(executeWorkflowUtilityNodeMock.mock.calls[0]![0]).toMatchObject({ ffmpegDeadlineMs: expect.any(Number) });
      expect(state.steps.find((step) => step.id === 'step-frame')).toMatchObject({ status: 'queued', error_message: null });
      expect(run).toMatchObject({ status: 'processing', heldForTime: true });
    });

    it('counts its time from the start of the function the advance runs in, not of the advance', async () => {
      const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
      const { latestWorkflowUtilityStepStartMs } = await import('@/lib/workflow-utility-steps');
      const now = Date.parse('2026-12-02T10:00:00.000Z');
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      // How far into a function a frame may still start (its 30 s, and the room around it).
      const frameRoom = latestWorkflowUtilityStepStartMs({ type: 'video-frame' }, 0);

      // A worker pass whose function began too long ago for a frame to end inside it: the advance
      // itself has only just begun (the runs before it in the batch took the time).
      const late = createFrameChainState();
      await advanceWorkflowRunOnce({
        supabase: createSupabaseMock(late) as never,
        canvasId: late.run.canvas_id,
        runId: late.run.id,
        invocationStartedAtMs: now - frameRoom - 1,
      });
      expect(executeWorkflowUtilityNodeMock).not.toHaveBeenCalled();
      expect(late.steps.find((step) => step.id === 'step-frame')).toMatchObject({ status: 'queued', output_snapshot: null });

      // A moment later in the same function's life, it is cut.
      executeWorkflowUtilityNodeMock.mockResolvedValueOnce({
        status: 'succeeded',
        input_snapshot: { position: 'last' },
        output_snapshot: { outputUrl: FRAME_OUTPUT, outputKind: 'image' },
      });
      const early = createFrameChainState();
      await advanceWorkflowRunOnce({
        supabase: createSupabaseMock(early) as never,
        canvasId: early.run.canvas_id,
        runId: early.run.id,
        invocationStartedAtMs: now - frameRoom + 1,
      });
      expect(executeWorkflowUtilityNodeMock).toHaveBeenCalledTimes(1);
      expect(early.steps.find((step) => step.id === 'step-frame')).toMatchObject({ status: 'succeeded' });
    });

    it('removes what it cut when its run went while it was cutting', async () => {
      const state = createFrameChainState();
      const supabase = createSupabaseMock(state);
      executeWorkflowUtilityNodeMock.mockImplementationOnce(async () => {
        // The canvas is deleted, and its runs and steps with it, mid-cut.
        state.steps = [];
        return {
          status: 'succeeded',
          input_snapshot: { position: 'last' },
          output_snapshot: { outputUrl: FRAME_OUTPUT, outputKind: 'image' },
        };
      });

      const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
      await advanceWorkflowRunOnce({ supabase: supabase as never, canvasId: state.run.canvas_id, runId: state.run.id });

      expect(supabase.removed).toEqual([
        { bucket: 'generated_images', paths: ['user-1/workflow-output-run-1-frame.jpg'] },
      ]);
    });

    it('waits, without being cut, while its clip is still being made', async () => {
      const state = createFrameChainState();
      // The clip is made by a video step still rendering, not uploaded.
      const render = createWorkflowNode('video-generate', { x: 40, y: 400 });
      const prompt = state.graph.nodes.find((node) => node.type === 'text-input')!;
      state.graph = normalizeWorkflowGraph({
        ...state.graph,
        nodes: [...state.graph.nodes.filter((node) => node.type !== 'video-input'), render],
        edges: [
          ...state.graph.edges.filter((edge) => edge.targetHandle !== 'video'),
          createCanvasEdge(prompt.id, 'text', render.id, 'prompt'),
          createCanvasEdge(render.id, 'video', state.frameNodeId, 'video'),
        ],
      });
      state.run.graph_snapshot = normalizeWorkflowGraph(state.graph);
      state.run.start_node_id = render.id;
      state.steps.unshift({ id: 'step-render', node_id: render.id, status: 'processing', generation_id: 'gen-render', input_snapshot: null, output_snapshot: null, error_message: null, started_at: '2026-12-02T10:00:00.000Z', finished_at: null });
      state.generations.push({ id: 'gen-render', user_id: 'user-1', status: 'processing', output_url: null });
      const supabase = createSupabaseMock(state);

      const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
      const run = await advanceWorkflowRunOnce({ supabase: supabase as never, canvasId: state.run.canvas_id, runId: state.run.id });

      expect(executeWorkflowUtilityNodeMock).not.toHaveBeenCalled();
      expect(state.steps.find((step) => step.id === 'step-frame')).toMatchObject({ status: 'queued' });
      expect(run.status).toBe('processing');
    });
  });

  it('keeps provider admission backpressure queued for a durable retry', async () => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    startVideoGenerationMock.mockRejectedValueOnce({
      status: 429,
      failureCode: 'provider_busy',
      message: 'provider capacity is full',
    });

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    const run = await advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    expect(run.status).toBe('processing');
    expect(run.steps?.find((step) => step.node_id === state.videoNodeId)).toMatchObject({
      status: 'queued',
      generation_id: null,
      error_message: expect.stringContaining('busy'),
    });
    expect(state.run.status).toBe('processing');
  });

  // A motion start refuses a character picture it cannot send before anything is held, in words that
  // say what to do; the step showed the words for an unreadable upload instead. The step's own start
  // here stands in for it: the step's failure is read from the refusal alone.
  it('ends a step whose start refuses its character picture with the picture’s own words', async () => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    const { MOTION_CHARACTER_PICTURE_REFUSAL } = await import('@/lib/generation-public-failure');
    startVideoGenerationMock.mockRejectedValueOnce({ status: 422, failureCode: 'invalid_input_media', message: MOTION_CHARACTER_PICTURE_REFUSAL });

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    const run = await advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    expect(run.steps?.find((step) => step.node_id === state.videoNodeId)).toMatchObject({
      status: 'failed',
      generation_id: null,
      error_message: MOTION_CHARACTER_PICTURE_REFUSAL,
    });
  });

  it.each([true, false])('links an ambiguous submission without duplicating work (marker confirmed: %s)', async (confirmed) => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    const ambiguous = new Error('provider response timed out');
    markHeldProviderSubmission(ambiguous, 'gen-held-video', { confirmed });
    startVideoGenerationMock.mockRejectedValueOnce(ambiguous);

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    const run = await advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    expect(run.status).toBe('processing');
    expect(run.steps?.find((step) => step.node_id === state.videoNodeId)).toMatchObject({
      status: 'processing',
      generation_id: 'gen-held-video',
      output_snapshot: { submissionPending: true },
      error_message: expect.stringContaining(confirmed ? 'credits stay reserved' : 'current status'),
    });
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
  });

  it('takes back the generation its own earlier start left unresolved', async () => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    startVideoGenerationMock.mockRejectedValueOnce(await earlierStartStillUnresolved('gen-earlier-video'));

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    const run = await advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    expect(run.status).toBe('processing');
    expect(state.run).toMatchObject({ status: 'processing', finished_at: null });
    // Exactly the step a held submission leaves, so it follows that generation
    // to its callback or to the reaper and says what a held step says. The
    // repeated start's own error would read as "check your inputs".
    const takenBack = {
      status: 'processing',
      generation_id: 'gen-earlier-video',
      output_snapshot: { submissionPending: true },
      error_message: expect.stringMatching(/may still be running.*credits stay reserved/i),
      started_at: expect.any(String),
      finished_at: null,
    };
    expect(run.steps?.find((step) => step.node_id === state.videoNodeId)).toMatchObject(takenBack);
    expect(state.steps.find((step) => step.id === 'step-video')).toMatchObject(takenBack);
    expect(state.steps.find((step) => step.id === 'step-video')?.error_message).not.toMatch(/retry|could not accept/i);
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
    expect(relinkWarnings(warn)).toEqual([expect.objectContaining({
      level: 'warn',
      runId: 'run-1',
      stepId: 'step-video',
      nodeId: state.videoNodeId,
      generationId: 'gen-earlier-video',
    })]);
  });

  it('does not start a step again once it has its generation back', async () => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // The earlier start reserved the row before the step lost it, and it is
    // still `pending` when the repeated start finds it.
    state.generations.push({
      id: 'gen-earlier-video',
      user_id: state.run.user_id,
      status: 'pending',
      output_url: null,
    });
    startVideoGenerationMock.mockRejectedValueOnce(await earlierStartStillUnresolved('gen-earlier-video'));

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    const advance = () => advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });
    await advance();
    const run = await advance();

    expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
    expect(run.status).toBe('processing');
    expect(state.steps.find((step) => step.id === 'step-video')).toMatchObject({
      status: 'processing',
      generation_id: 'gen-earlier-video',
      finished_at: null,
    });
    expect(relinkWarnings(warn)).toHaveLength(1);
  });

  it.each([
    [
      'the key belongs to a generation that already ended without a task',
      { status: 409, message: 'This idempotency key was already used by a failed generation start. Retry with a new key.' },
    ],
    [
      'the catalog the run was quoted against has been replaced',
      { status: 409, code: 'CATALOG_CHANGED', message: 'The model catalog has changed. Refresh settings before generating.' },
    ],
    [
      'the catalog release the run names is gone',
      { status: 409, code: 'CATALOG_CHANGED', message: 'This item was published against a model catalog release that is no longer available.' },
    ],
    [
      'the error only says the same words, and the start service named no generation',
      { status: 409, message: 'A generation with this idempotency key is already starting. Retry shortly.' },
    ],
  ])('still ends a step on a 409 that names no live generation: %s', async (_case, refusal) => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    startVideoGenerationMock.mockRejectedValueOnce(refusal);

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    const run = await advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    // None of these resolves by waiting, and a step left queued keeps its run
    // `processing` until the 24-hour cap.
    expect(run.status).toBe('failed');
    expect(state.run).toMatchObject({ status: 'failed', finished_at: expect.any(String) });
    expect(state.steps.find((step) => step.id === 'step-video')).toMatchObject({
      status: 'failed',
      generation_id: null,
      finished_at: expect.any(String),
    });
    expect(relinkWarnings(warn)).toEqual([]);
  });

  // The quote turns these away in the catalog's own error class, before any
  // credits are held. Its code for a model that has left the catalog is
  // MODEL_UNAVAILABLE, and the public classifier takes the word "unavailable"
  // for a provider outage: read that way the step stays queued and is tried
  // again on every tick for as long as a busy provider is waited on, though no
  // later tick can find the model, and then ends under the note for an outage.
  // The classifier does end the other two, with the copy for a request the
  // provider refused.
  it.each([
    [
      'its model has left the published catalog',
      { message: 'This model is no longer available.', code: 'MODEL_UNAVAILABLE', status: 409 },
      /no longer available.*choose another model/i,
    ],
    [
      'its model has no published configuration',
      { message: 'This model is not configured for generation.', code: 'MODEL_UNAVAILABLE', status: 409 },
      /no longer available.*choose another model/i,
    ],
    [
      'the catalog has moved on from the revision the run was priced at',
      { message: 'The model catalog has changed. Refresh settings before generating.', code: 'CATALOG_CHANGED', status: 409 },
      /model settings have changed.*reload the page/i,
    ],
    [
      'a setting it uses has been withdrawn',
      { message: 'Some model settings are no longer available.', code: 'INVALID_MODEL_SETTINGS', status: 422 },
      /model settings for this step.*update them/i,
    ],
  ] as const)('ends a step the catalog refuses and says what to change: %s', async (_case, refusal, remedy) => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    // From the module registry the runner loads from: `instanceof` is what the
    // worker tests, and beforeEach has reset the registry.
    const { CatalogError } = await import('@/lib/generation-model-catalog');
    quoteGenerationModelMock.mockImplementationOnce(() => {
      throw new CatalogError(refusal.message, refusal.code, refusal.status);
    });

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    const advance = () => advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });
    const run = await advance();

    expect(run.status).toBe('failed');
    expect(state.run).toMatchObject({ status: 'failed', finished_at: expect.any(String) });
    const ended = {
      status: 'failed',
      generation_id: null,
      error_message: expect.stringMatching(remedy),
      started_at: expect.any(String),
      finished_at: expect.any(String),
    };
    expect(run.steps?.find((step) => step.node_id === state.videoNodeId)).toMatchObject(ended);
    expect(state.steps.find((step) => step.id === 'step-video')).toMatchObject(ended);
    // Neither the note a busy provider leaves nor the one for a request the
    // provider refused: the provider was never asked.
    expect(state.steps.find((step) => step.id === 'step-video')?.error_message)
      .not.toMatch(/provider|temporarily|shortly|template inputs/i);
    expect(startVideoGenerationMock).not.toHaveBeenCalled();

    // Nothing is left for a later tick to try.
    await advance();
    expect(quoteGenerationModelMock).toHaveBeenCalledTimes(1);
  });

  it('still waits when the catalog could not be read at all', async () => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    // The database behind the catalog did not answer. That passes, unlike a
    // refusal the catalog made, so the step keeps its place in the queue.
    quoteGenerationModelMock.mockImplementationOnce(() => {
      throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
    });

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    const advance = () => advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });
    const run = await advance();

    expect(run.status).toBe('processing');
    expect(state.run).toMatchObject({ status: 'processing', finished_at: null });
    expect(state.steps.find((step) => step.id === 'step-video')).toMatchObject({
      status: 'queued',
      generation_id: null,
      error_message: expect.stringContaining('temporarily unavailable'),
      finished_at: null,
    });

    // The next tick quotes again, and this time the catalog answers.
    await advance();
    expect(quoteGenerationModelMock).toHaveBeenCalledTimes(2);
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
    expect(state.steps.find((step) => step.id === 'step-video')).toMatchObject({
      status: 'processing',
      generation_id: 'gen-video',
    });
  });

  it('continues from the immutable run snapshot when the source canvas changes', async () => {
    const state = createQueuedWorkflowState();
    state.graph = normalizeWorkflowGraph({
      ...state.graph,
      nodes: state.graph.nodes.map((node) => node.type === 'text-input'
        ? {
            ...node,
            data: {
              ...(node.data as TextInputNodeData),
              text: 'Edited canvas prompt that must not affect the active run',
            },
          }
        : node),
    });
    const supabase = createSupabaseMock(state);

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    await advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
      prompt: 'Launch video prompt',
    }));
  });

  it('passes connected Kling video references as named video elements when a queued video node resumes', async () => {
    const state = createQueuedWorkflowState();
    const referenceVideo = createWorkflowNode('video-input', { x: 260, y: 220 });
    state.graph = normalizeWorkflowGraph({
      ...state.graph,
      nodes: [
        ...state.graph.nodes.map((node) => {
          if (node.id !== state.videoNodeId) return node;
          const videoData = node.data as VideoGenerateNodeData;
          return {
            ...node,
            data: {
              ...videoData,
              model: 'kling-3.0-video' as VideoGenerateNodeData['model'],
            } satisfies VideoGenerateNodeData,
          };
        }),
        {
          ...referenceVideo,
          data: {
            ...(referenceVideo.data as VideoInputNodeData),
            title: 'Motion ref',
            videoUrl: 'uploads/user-1/motion-ref.mp4',
            storagePath: 'uploads/user-1/motion-ref.mp4',
          } satisfies VideoInputNodeData,
        },
      ],
      edges: [
        ...state.graph.edges,
        createCanvasEdge(referenceVideo.id, 'video', state.videoNodeId, 'reference-video'),
      ],
    });
    state.run.graph_snapshot = normalizeWorkflowGraph(state.graph);
    const supabase = createSupabaseMock(state);

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    await advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    expect(startVideoGenerationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'kling-3.0-video',
        klingVideoElements: [
          expect.objectContaining({
            url: 'uploads/user-1/motion-ref.mp4',
            handle: '@motion_ref',
            displayName: 'Motion ref',
            storagePath: 'uploads/user-1/motion-ref.mp4',
          }),
        ],
      })
    );
  });

  it('quotes queued media nodes with the workflow run catalog revision before charging', async () => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    await advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    expect(quoteGenerationModelMock).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'video',
      modelId: 'kling-3.0-video',
      catalogRevision: 'catalog-rev-1',
    }));
    expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
      quotedCostCredits: 77,
    }));
  });

  it('reads a processing run without advancing it, charging it, or syncing the provider', async () => {
    // F12: getWorkflowRunDetails used to call advanceWorkflowRunOnce whenever
    // the run was processing, so polling a run executed nodes, inserted steps,
    // ran the provider status sync and settled credits. A client refresh could
    // therefore start paid work, and forward progress depended on someone
    // watching. Advancing belongs to the durable queue worker now.
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    const stepsBefore = JSON.parse(JSON.stringify(state.steps));
    const runStatusBefore = state.run.status;

    const { getWorkflowRunDetails } = await import('@/lib/workflow-runner');
    const run = await getWorkflowRunDetails({
      supabase: supabase as never,
      userId: state.run.user_id,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    expect(startVideoGenerationMock).not.toHaveBeenCalled();
    expect(quoteGenerationModelMock).not.toHaveBeenCalled();
    // syncGenerationStatuses writes -- it polls the provider and settles
    // credits -- so a pure read must not reach it.
    expect(syncGenerationStatusesMock).not.toHaveBeenCalled();
    expect(state.steps).toEqual(stepsBefore);
    expect(state.run.status).toBe(runStatusBefore);
    // It still has to be a useful read: the queued node is reported as queued
    // rather than omitted.
    expect(run.steps?.find((step) => step.node_id === state.videoNodeId)).toMatchObject({
      status: 'queued',
    });
  });

  it('never hydrates or signs a generation owned by someone other than the run owner', async () => {
    const state = createQueuedWorkflowState();
    state.generations[0].user_id = 'user-2';
    state.generations[0].output_url = 'generated_images/user-2/private-frame.png';
    const supabase = createSupabaseMock(state);

    const { getWorkflowRunDetails } = await import('@/lib/workflow-runner');
    const run = await getWorkflowRunDetails({
      supabase: supabase as never,
      userId: state.run.user_id,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    expect(resolveOwnedStoredMediaUrlMock).not.toHaveBeenCalled();
    expect(syncGenerationStatusesMock).not.toHaveBeenCalled();
    expect(run.steps.find((step) => step.id === 'step-image')).toMatchObject({
      status: 'processing',
      generation_id: 'gen-image',
      output_snapshot: { predictionId: 'pred-image' },
    });
  });

  it('never sends a foreign step generation through privileged provider synchronization', async () => {
    const state = createQueuedWorkflowState();
    state.generations[0].user_id = 'user-2';
    state.generations[0].output_url = 'generated_images/user-2/private-frame.png';
    const supabase = createSupabaseMock(state);

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    const run = await advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    expect(syncGenerationStatusesMock).not.toHaveBeenCalled();
    expect(resolveOwnedStoredMediaUrlMock).not.toHaveBeenCalled();
    expect(startVideoGenerationMock).not.toHaveBeenCalled();
    expect(run.status).toBe('processing');
  });

  it('does not sign a corrupted owned generation path under another owner prefix', async () => {
    const state = createQueuedWorkflowState();
    state.generations[0].output_url = 'generated_images/user-2/private-frame.png';
    const supabase = createSupabaseMock(state);

    const { getWorkflowRunDetails } = await import('@/lib/workflow-runner');
    const run = await getWorkflowRunDetails({
      supabase: supabase as never,
      userId: state.run.user_id,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    expect(resolveOwnedStoredMediaUrlMock).toHaveBeenCalledWith(
      expect.anything(),
      'generated_images/user-2/private-frame.png',
      'user-1',
    );
    expect(run.steps.find((step) => step.id === 'step-image')?.output_snapshot).toMatchObject({
      outputUrl: null,
    });
  });

  it('fails closed before hydration when the owner-scoped run lookup does not match', async () => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);

    const { getWorkflowRunDetails } = await import('@/lib/workflow-runner');
    await expect(getWorkflowRunDetails({
      supabase: supabase as never,
      userId: 'user-2',
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    })).rejects.toThrow('Workflow run not found.');

    expect(resolveOwnedStoredMediaUrlMock).not.toHaveBeenCalled();
  });

  // The run is read service-role, so the rule RLS held a client read to
  // (workflow_parent_owned) is the code's: a run of the caller's on a canvas
  // that is not theirs is not found.
  it('does not find a run of the caller on a canvas someone else owns', async () => {
    const state = createAwaitingApprovalState();
    state.canvasUserId = 'user-2';
    const supabase = createSupabaseMock(state);
    const stepBefore = structuredClone(state.steps.find((step) => step.id === 'step-approval'));

    const { approveWorkflowRunStep, getWorkflowRunDetails } = await import('@/lib/workflow-runner');
    const owner = { userId: state.run.user_id, canvasId: state.run.canvas_id, runId: state.run.id };
    await expect(getWorkflowRunDetails({ supabase: supabase as never, ...owner }))
      .rejects.toThrow('Workflow run not found.');
    await expect(approveWorkflowRunStep({ supabase: supabase as never, ...owner, stepId: 'step-approval' }))
      .rejects.toThrow('Workflow run not found.');

    expect(state.steps.find((step) => step.id === 'step-approval')).toEqual(stepBefore);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('does not find another user\'s run on a canvas of the caller', async () => {
    const state = createAwaitingApprovalState();
    const caller = state.run.user_id;
    state.canvasUserId = caller;
    state.run.user_id = 'user-2';
    const supabase = createSupabaseMock(state);

    const { approveWorkflowRunStep, getWorkflowRunDetails } = await import('@/lib/workflow-runner');
    const ids = { userId: caller, canvasId: state.run.canvas_id, runId: state.run.id };
    await expect(getWorkflowRunDetails({ supabase: supabase as never, ...ids }))
      .rejects.toThrow('Workflow run not found.');
    await expect(approveWorkflowRunStep({ supabase: supabase as never, ...ids, stepId: 'step-approval' }))
      .rejects.toThrow('Workflow run not found.');
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  // A run's steps that could not be read are not a run without steps: that
  // derives as `failed`, which the creator's poll takes as the end of the run
  // and the worker stores for good. The read failing has to fail the call.
  function failStepsRead(supabase: ReturnType<typeof createSupabaseMock>, { after = 0 } = {}) {
    const from = supabase.from.bind(supabase);
    let reads = 0;
    supabase.from = (table: string) => (table === 'workflow_canvas_run_steps' && reads++ >= after
      ? {
        select: () => ({
          eq: () => ({
            order: async () => ({
              data: null,
              error: { code: '42501', message: 'permission denied for table generations' },
            }),
          }),
        }),
      } as never
      : from(table));
  }

  it('fails the run details read when the run steps cannot be read', async () => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    failStepsRead(supabase);

    const { getWorkflowRunDetails } = await import('@/lib/workflow-runner');
    await expect(getWorkflowRunDetails({
      supabase: supabase as never,
      userId: state.run.user_id,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    })).rejects.toMatchObject({ code: '42501' });
  });

  it('leaves a run in progress when a worker tick cannot read its steps', async () => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    failStepsRead(supabase);
    const runBefore = structuredClone(state.run);

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    await expect(advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    })).rejects.toMatchObject({ code: '42501' });

    expect(state.run).toEqual(runBefore);
    expect(startVideoGenerationMock).not.toHaveBeenCalled();
  });

  // The approval is committed once the RPC answers: a read after it that fails
  // must not answer the approval as failed, or the creator is shown an error
  // and a second click finds the step no longer waiting.
  it('answers a committed approval without a run when the read after it fails', async () => {
    const state = createAwaitingApprovalState();
    const supabase = createSupabaseMock(state);
    failStepsRead(supabase, { after: 1 });

    const { approveWorkflowRunStep } = await import('@/lib/workflow-runner');
    await expect(approveWorkflowRunStep({
      supabase: supabase as never,
      userId: state.run.user_id,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
      stepId: 'step-approval',
    })).resolves.toBeNull();

    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(state.steps.find((step) => step.id === 'step-approval')?.status).toBe('succeeded');
  });

  // The service client reads any run, so the caller filters must apply for any
  // given caller id, even an empty one, never only for a truthy one.
  it('finds no run for an empty caller id', async () => {
    const state = createAwaitingApprovalState();
    const supabase = createSupabaseMock(state);

    const { approveWorkflowRunStep, getWorkflowRunDetails } = await import('@/lib/workflow-runner');
    const ids = { userId: '', canvasId: state.run.canvas_id, runId: state.run.id };
    await expect(getWorkflowRunDetails({ supabase: supabase as never, ...ids }))
      .rejects.toThrow('Workflow run not found.');
    await expect(approveWorkflowRunStep({ supabase: supabase as never, ...ids, stepId: 'step-approval' }))
      .rejects.toThrow('Workflow run not found.');
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  // A run from before graph snapshots reads its canvas's graph. That read
  // failing is not an empty graph, in which no step has a node: the approval
  // would answer that the step is not a checkpoint.
  it('fails an approval when the graph of a run without a snapshot cannot be read', async () => {
    const state = createAwaitingApprovalState();
    state.run.graph_snapshot = null;
    const supabase = createSupabaseMock(state);
    const from = supabase.from.bind(supabase);
    supabase.from = (table: string) => {
      const source = from(table);
      if (table !== 'workflow_canvases') return source;
      return {
        ...source,
        select: (columns?: string) => (columns === 'graph'
          ? { eq: () => ({ eq: () => ({ single: async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }) }) }) }
          : (source as { select: (columns?: string) => unknown }).select(columns)),
      } as never;
    };

    const { approveWorkflowRunStep } = await import('@/lib/workflow-runner');
    await expect(approveWorkflowRunStep({
      supabase: supabase as never,
      userId: state.run.user_id,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
      stepId: 'step-approval',
    })).rejects.toMatchObject({ code: '57014' });
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('approves a checkpoint and durably queues its downstream branch', async () => {
    const state = createAwaitingApprovalState();
    const supabase = createSupabaseMock(state);

    const { approveWorkflowRunStep } = await import('@/lib/workflow-runner');
    const run = await approveWorkflowRunStep({
      supabase: supabase as never,
      userId: state.run.user_id,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
      stepId: 'step-approval',
    });

    expect(state.steps.find((step) => step.id === 'step-approval')).toMatchObject({
      status: 'succeeded',
      output_snapshot: expect.objectContaining({
        outputUrl: 'uploads/user-1/review-frame.png',
      }),
    });
    expect(startVideoGenerationMock).not.toHaveBeenCalled();
    expect(supabase.rpc).toHaveBeenCalledWith('approve_workflow_checkpoint', {
      p_canvas_id: state.run.canvas_id, p_run_id: state.run.id,
      p_step_id: 'step-approval', p_user_id: state.run.user_id,
    });
    expect(run?.steps?.find((step) => step.node_id === state.videoNodeId)).toMatchObject({
      status: 'queued',
    });
  });

  it('does not approve a step of a run that is not the caller\'s', async () => {
    const state = createAwaitingApprovalState();
    const supabase = createSupabaseMock(state);
    const stepBefore = structuredClone(state.steps.find((step) => step.id === 'step-approval'));

    const { approveWorkflowRunStep } = await import('@/lib/workflow-runner');
    await expect(approveWorkflowRunStep({
      supabase: supabase as never,
      userId: 'user-2',
      canvasId: state.run.canvas_id,
      runId: state.run.id,
      stepId: 'step-approval',
    })).rejects.toThrow('Workflow run not found.');

    expect(state.steps.find((step) => step.id === 'step-approval')).toEqual(stepBefore);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('dedupes concurrent recovery polls for the same run', async () => {
    const state = createQueuedWorkflowState();
    const supabase = createSupabaseMock(state);
    let resolveVideoStart: ResolveVideoStart | null = null;

    startVideoGenerationMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveVideoStart = resolve;
        })
    );

    const { advanceWorkflowRunOnce } = await import('@/lib/workflow-runner');
    const firstPoll = advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });
    const secondPoll = advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });

    await vi.waitFor(() => {
      expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
    });

    const finishVideoStart = resolveVideoStart as unknown as ResolveVideoStart;
    expect(finishVideoStart).toBeTruthy();
    finishVideoStart({
      predictionId: 'pred-video',
      remainingCredits: 42,
      cost: 30,
      generationId: 'gen-video',
    });

    const [firstRun, secondRun] = await Promise.all([firstPoll, secondPoll]);
    expect(syncGenerationStatusesMock).toHaveBeenCalledTimes(1);
    expect(firstRun).toEqual(secondRun);
  });
});

// A step reaches its generation through hydrateRunSteps, on every worker tick
// and on every read. A generations row is `pending` until a provider task is
// attached (a held submission stays there), `processing` after that, and
// `waiting` when the status sync finds the task queued at the provider. Only
// `succeeded` and `failed` end it, so only those may end the step: a failed
// step fails the run and blocks everything downstream, and nothing wakes a
// finished run again.
describe('workflow-runner: a step follows its generation', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    // Back to the implementations the mocks were created with: the suite above
    // leaves a start that never resolves behind.
    startVideoGenerationMock.mockReset();
    syncGenerationStatusesMock.mockReset();
  });

  // What the reaper writes on a held row it settles after its 45 minutes.
  const REAPED_MESSAGE = getPublicGenerationStartFailure({
    status: 504,
    message: 'Generation start timed out before a provider task was created.',
  }).message;

  function heldSubmissionNote(confirmed = true) {
    const held = new Error('provider response timed out');
    markHeldProviderSubmission(held, 'gen-held', { confirmed });
    return getPublicGenerationStartFailure(held).message;
  }

  function storedStep(state: RunnerTestState, id: string) {
    const step = state.steps.find((candidate) => candidate.id === id);
    if (!step) throw new Error(`No stored step ${id}`);
    return step;
  }

  /** The image step as the worker's catch leaves it once it has linked a held
   * submission, with the video step waiting on its output. */
  function createHeldImageStepState() {
    const state = createQueuedWorkflowState();
    Object.assign(storedStep(state, 'step-image'), {
      output_snapshot: { submissionPending: true },
      error_message: heldSubmissionNote(),
    });
    Object.assign(state.generations[0], { status: 'pending', output_url: null });
    return state;
  }

  async function loadRunner(state: RunnerTestState) {
    const supabase = createSupabaseMock(state);
    const runner = await import('@/lib/workflow-runner');
    return {
      advance: () => runner.advanceWorkflowRunOnce({
        supabase: supabase as never,
        canvasId: state.run.canvas_id,
        runId: state.run.id,
      }),
      read: () => runner.getWorkflowRunDetails({
        supabase: supabase as never,
        userId: state.run.user_id,
        canvasId: state.run.canvas_id,
        runId: state.run.id,
      }),
    };
  }

  it.each([true, false])(
    'keeps following a held submission on the next tick (marker confirmed: %s)',
    async (confirmed) => {
      const state = createQueuedWorkflowState();
      const ambiguous = new Error('provider response timed out');
      markHeldProviderSubmission(ambiguous, 'gen-held-video', { confirmed });
      // The start RPC reserves the generation before the provider is called, so
      // the held row is already there, still `pending`, when the start throws.
      startVideoGenerationMock.mockImplementationOnce(async () => {
        state.generations.push({
          id: 'gen-held-video',
          user_id: state.run.user_id,
          status: 'pending',
          output_url: null,
        });
        throw ambiguous;
      });
      const { advance } = await loadRunner(state);

      await advance();
      const run = await advance();

      expect(run.status).toBe('processing');
      expect(run.steps.find((step) => step.id === 'step-video')).toMatchObject({
        status: 'processing',
        generation_id: 'gen-held-video',
        finished_at: null,
      });
      expect(state.run).toMatchObject({ status: 'processing', finished_at: null });
      expect(storedStep(state, 'step-video')).toMatchObject({
        status: 'processing',
        generation_id: 'gen-held-video',
        output_snapshot: { submissionPending: true },
        error_message: expect.stringContaining('It may still be running'),
        finished_at: null,
      });
      expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['pending', 'waiting', 'processing'])(
    'reads a %s generation as a step that is still running',
    async (status) => {
      const state = createQueuedWorkflowState();
      Object.assign(state.generations[0], { status, output_url: null });
      const { advance } = await loadRunner(state);

      const run = await advance();

      expect(run.status).toBe('processing');
      expect(state.run).toMatchObject({ status: 'processing', finished_at: null });
      expect(storedStep(state, 'step-image')).toMatchObject({ status: 'processing', finished_at: null });
      // `blocked` is never queued again, so what depends on the step has to wait.
      expect(storedStep(state, 'step-video')).toMatchObject({ status: 'queued', finished_at: null });
      expect(startVideoGenerationMock).not.toHaveBeenCalled();
    },
  );

  it('keeps a step running when the tick finds its task queued at the provider', async () => {
    const state = createQueuedWorkflowState();
    Object.assign(state.generations[0], { status: 'processing', output_url: null });
    // The worker polls the provider before it reads the row, and that sync
    // writes `waiting` for a task the provider reports as waiting or queuing.
    syncGenerationStatusesMock.mockImplementationOnce(async () => {
      state.generations[0].status = 'waiting';
      return undefined;
    });
    const { advance } = await loadRunner(state);

    const run = await advance();

    expect(syncGenerationStatusesMock).toHaveBeenCalledTimes(1);
    expect(run.status).toBe('processing');
    expect(storedStep(state, 'step-image')).toMatchObject({ status: 'processing', finished_at: null });
    expect(storedStep(state, 'step-video')).toMatchObject({ status: 'queued' });
    expect(state.run.status).toBe('processing');
  });

  it('does not end a step on a generation status it does not know', async () => {
    const state = createQueuedWorkflowState();
    // `waiting` was once a status this code had never heard of.
    Object.assign(state.generations[0], { status: 'a-status-added-later', output_url: null });
    const { advance } = await loadRunner(state);

    const run = await advance();

    expect(run.status).toBe('processing');
    expect(storedStep(state, 'step-image')).toMatchObject({ status: 'processing', finished_at: null });
    expect(storedStep(state, 'step-video')).toMatchObject({ status: 'queued' });
  });

  it('fails a step whose generation failed and blocks what depends on it', async () => {
    const state = createQueuedWorkflowState();
    Object.assign(state.generations[0], {
      status: 'failed',
      output_url: null,
      error_message: 'The provider reported a failure.',
    });
    const { advance } = await loadRunner(state);

    const run = await advance();

    expect(run.status).toBe('failed');
    expect(state.run.status).toBe('failed');
    expect(storedStep(state, 'step-image')).toMatchObject({
      status: 'failed',
      // Only a held-submission note is replaced, and this step never had one.
      error_message: null,
    });
    expect(storedStep(state, 'step-video')).toMatchObject({ status: 'blocked' });
    expect(startVideoGenerationMock).not.toHaveBeenCalled();
  });

  it('picks the run back up when a held submission turns out to have succeeded', async () => {
    const state = createHeldImageStepState();
    const { advance, read } = await loadRunner(state);

    const heldRun = await advance();
    expect(heldRun.status).toBe('processing');
    expect(storedStep(state, 'step-image')).toMatchObject({
      status: 'processing',
      error_message: heldSubmissionNote(),
      finished_at: null,
    });
    expect(storedStep(state, 'step-video')).toMatchObject({ status: 'queued' });
    expect(startVideoGenerationMock).not.toHaveBeenCalled();

    // The provider's callback arrives late and the render completes.
    Object.assign(state.generations[0], {
      status: 'succeeded',
      output_url: 'generated_images/user-1/hero-frame.png',
    });

    // A read before the worker's next tick already says so, without writing.
    const seen = (await read()).steps.find((step) => step.id === 'step-image');
    expect(seen).toMatchObject({
      status: 'succeeded',
      error_message: null,
      output_snapshot: {
        outputUrl: 'https://signed.example.com/generated_images%2Fuser-1%2Fhero-frame.png',
      },
    });
    expect(seen?.output_snapshot).not.toHaveProperty('submissionPending');
    expect(storedStep(state, 'step-image').status).toBe('processing');

    const resumedRun = await advance();

    // What the worker stores is what the read showed.
    expect(storedStep(state, 'step-image')).toMatchObject({
      status: 'succeeded',
      error_message: null,
      output_snapshot: seen?.output_snapshot,
    });
    expect(storedStep(state, 'step-image').output_snapshot).not.toHaveProperty('submissionPending');
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
    expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
      startImageUrl: 'https://signed.example.com/generated_images%2Fuser-1%2Fhero-frame.png',
    }));
    expect(storedStep(state, 'step-video')).toMatchObject({
      status: 'processing',
      generation_id: 'gen-video',
    });
    expect(resumedRun.status).toBe('processing');
    expect(state.run.status).toBe('processing');
  });

  it('fails the step, and says why, once a held submission is settled as failed', async () => {
    const state = createHeldImageStepState();
    const { advance, read } = await loadRunner(state);

    await advance();
    expect(storedStep(state, 'step-image')).toMatchObject({ status: 'processing', finished_at: null });
    expect(state.run.status).toBe('processing');

    // No callback came: the reaper returns the credits and fails the generation.
    Object.assign(state.generations[0], { status: 'failed', error_message: REAPED_MESSAGE });

    const seenRun = await read();
    const seen = seenRun.steps.find((step) => step.id === 'step-image');
    expect(seenRun.status).toBe('failed');
    expect(seen).toMatchObject({ status: 'failed', error_message: REAPED_MESSAGE });
    expect(storedStep(state, 'step-image').status).toBe('processing');

    const run = await advance();

    expect(run.status).toBe('failed');
    expect(state.run.status).toBe('failed');
    // The step no longer says the request may still be running.
    expect(REAPED_MESSAGE).not.toContain('may still be running');
    expect(storedStep(state, 'step-image')).toMatchObject({
      status: 'failed',
      error_message: REAPED_MESSAGE,
      output_snapshot: seen?.output_snapshot,
    });
    expect(storedStep(state, 'step-image').output_snapshot).not.toHaveProperty('submissionPending');
    expect(storedStep(state, 'step-video')).toMatchObject({ status: 'blocked' });
    expect(startVideoGenerationMock).not.toHaveBeenCalled();
  });

  // The same public copy the template worker gives a failed step: a provider's
  // own wording never reaches the step.
  const PUBLIC_FAILURE = getPublicGenerationStartFailure({
    message: 'This generation could not be completed.',
  }).message;

  it.each([
    ['the reason the reaper stored', REAPED_MESSAGE, REAPED_MESSAGE],
    ['a provider’s own wording', 'upstream rejected task 9931 at https://provider.example/tasks/9931', PUBLIC_FAILURE],
    ['no stored reason', null, PUBLIC_FAILURE],
  ])('words a failed held step from %s', async (_source, storedReason, expected) => {
    const state = createHeldImageStepState();
    Object.assign(state.generations[0], { status: 'failed', error_message: storedReason });
    const { advance } = await loadRunner(state);

    await advance();

    expect(storedStep(state, 'step-image')).toMatchObject({ status: 'failed', error_message: expected });
    expect(expected).not.toContain('provider.example');
  });

  it.each([
    [
      'its render succeeds',
      { status: 'succeeded', output_url: 'generated_videos/user-1/late.mp4' },
      { status: 'succeeded', error_message: null },
      'succeeded',
    ],
    [
      'the reaper settles it',
      { status: 'failed', error_message: REAPED_MESSAGE },
      { status: 'failed', error_message: REAPED_MESSAGE },
      'failed',
    ],
  ] as const)('finishes a step that took its earlier generation back when %s', async (_ending, generationEnd, stepEnd, runEnd) => {
    const state = createQueuedWorkflowState();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    state.generations.push({
      id: 'gen-earlier-video',
      user_id: state.run.user_id,
      status: 'pending',
      output_url: null,
    });
    startVideoGenerationMock.mockRejectedValueOnce(await earlierStartStillUnresolved('gen-earlier-video'));
    const { advance } = await loadRunner(state);

    await advance();
    Object.assign(state.generations[1], generationEnd);
    const run = await advance();

    // The same endings as a held step whose link was never lost.
    expect(storedStep(state, 'step-video')).toMatchObject({ ...stepEnd, generation_id: 'gen-earlier-video' });
    expect(storedStep(state, 'step-video').output_snapshot).not.toHaveProperty('submissionPending');
    expect(run.status).toBe(runEnd);
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
  });

  it.each(['pending', 'waiting'])(
    'shows a step following a %s generation as running to whoever reads the run',
    async (status) => {
      const state = createHeldImageStepState();
      state.generations[0].status = status;
      const stepsBefore = structuredClone(state.steps);
      const { read } = await loadRunner(state);

      const run = await read();

      expect(run.status).toBe('processing');
      expect(run.finished_at).toBeNull();
      expect(run.steps.find((step) => step.id === 'step-image')).toMatchObject({
        status: 'processing',
        error_message: heldSubmissionNote(),
        finished_at: null,
      });
      // Still a pure read.
      expect(state.steps).toEqual(stepsBefore);
      expect(syncGenerationStatusesMock).not.toHaveBeenCalled();
    },
  );
});

// A start the provider, or our own gate in front of it, is too busy for is a
// scheduling condition, so the step stays queued and the run's job brings the
// worker back to start it again. That wait had no end of its own: the only
// limit was the run's 24 hours, and the job comes back every minute. Each try
// that gets as far as the credit hold returns the credits and leaves a failed
// generation in the creator's library. The classifier also reads any error
// that says "unavailable" as an outage, including ones no later try can get
// past.
describe('workflow-runner: a step the provider keeps turning away', () => {
  const MINUTE = 60_000;
  // How long a run's job keeps coming back for an unfinished run.
  const RUN_LIFETIME_MINUTES = 24 * 60;
  const FIRST_REFUSAL = Date.parse('2026-04-01T10:05:00.000Z');
  const BUSY = { status: 429, failureCode: 'provider_busy', message: 'provider capacity is full' };
  const BUSY_NOTE = getPublicGenerationStartFailure(BUSY).message;
  const DOWN = { status: 503, message: 'Service Unavailable' };
  const DOWN_NOTE = getPublicGenerationStartFailure(DOWN).message;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    // Back to the implementations the mocks were created with.
    startVideoGenerationMock.mockReset();
    syncGenerationStatusesMock.mockReset();
    quoteGenerationModelMock.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(FIRST_REFUSAL);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    quoteGenerationModelMock.mockReset();
  });

  const iso = (time: number) => new Date(time).toISOString();

  function videoStep(state: RunnerTestState) {
    const step = state.steps.find((candidate) => candidate.id === 'step-video');
    if (!step) throw new Error('No stored video step');
    return step;
  }

  async function loadRunner(state: RunnerTestState) {
    const supabase = createSupabaseMock(state);
    const runner = await import('@/lib/workflow-runner');
    const advance = () => runner.advanceWorkflowRunOnce({
      supabase: supabase as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });
    return {
      advance,
      read: () => runner.getWorkflowRunDetails({
        supabase: supabase as never,
        userId: state.run.user_id,
        canvasId: state.run.canvas_id,
        runId: state.run.id,
      }),
      window: runner.WORKFLOW_RUN_STEP_BUSY_RETRY_WINDOW_MS,
      /** One tick a minute, as the run's job is deferred, until the run ends or its lifetime is up. */
      async tickUntilTheRunEnds() {
        let run = await advance();
        for (let minute = 1; run.status === 'processing' && minute < RUN_LIFETIME_MINUTES; minute += 1) {
          vi.advanceTimersByTime(MINUTE);
          run = await advance();
        }
        return run;
      },
    };
  }

  /** The worker's record of giving a step up, as the structured logger wrote it. */
  function waitEndedWarnings() {
    return vi.mocked(console.warn).mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.includes('workflow_run_step_busy_wait_ended'))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  }

  it('ends a step that is turned away as busy on every tick, once the retry window has passed', async () => {
    const state = createQueuedWorkflowState();
    startVideoGenerationMock.mockRejectedValue(BUSY);
    const { tickUntilTheRunEnds, window } = await loadRunner(state);

    const run = await tickUntilTheRunEnds();

    // Not still in the queue when the run's own 24 hours run out.
    expect(videoStep(state)).toMatchObject({
      status: 'failed',
      generation_id: null,
      error_message: BUSY_NOTE,
      started_at: expect.any(String),
      finished_at: iso(FIRST_REFUSAL + window),
    });
    expect(run.status).toBe('failed');
    expect(run.steps.find((step) => step.id === 'step-video')).toMatchObject({
      status: 'failed',
      error_message: BUSY_NOTE,
    });
    expect(state.run).toMatchObject({ status: 'failed', finished_at: iso(FIRST_REFUSAL + window) });
  });

  it('stops starting the step: a try a minute for the window and the one that ended it, not one for every minute of the run', async () => {
    const state = createQueuedWorkflowState();
    startVideoGenerationMock.mockRejectedValue(BUSY);
    const { tickUntilTheRunEnds, advance, window } = await loadRunner(state);

    await tickUntilTheRunEnds();

    expect(startVideoGenerationMock).toHaveBeenCalledTimes(window / MINUTE + 1);

    // Nothing is left for a later tick to try.
    vi.advanceTimersByTime(MINUTE);
    await advance();
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(window / MINUTE + 1);
  });

  it('gives a step thirty minutes, well inside the run’s own lifetime', async () => {
    const { window } = await loadRunner(createQueuedWorkflowState());

    // The time the template worker gives its steps. A change here changes how
    // long a creator waits and how many refused generations a step can leave
    // in their library.
    expect(window).toBe(30 * MINUTE);
    expect(window).toBeLessThan(RUN_LIFETIME_MINUTES * MINUTE);
  });

  it('tries the step for the whole window and gives it up on the first refusal after it', async () => {
    const state = createQueuedWorkflowState();
    startVideoGenerationMock.mockRejectedValue(BUSY);
    const { advance, window } = await loadRunner(state);

    await advance();
    vi.setSystemTime(FIRST_REFUSAL + window - 1);
    const waiting = await advance();

    expect(waiting.status).toBe('processing');
    expect(state.run).toMatchObject({ status: 'processing', finished_at: null });
    expect(videoStep(state)).toMatchObject({
      status: 'queued',
      generation_id: null,
      error_message: BUSY_NOTE,
      started_at: null,
      finished_at: null,
    });

    vi.setSystemTime(FIRST_REFUSAL + window);
    const ended = await advance();

    expect(ended.status).toBe('failed');
    expect(videoStep(state)).toMatchObject({
      status: 'failed',
      error_message: BUSY_NOTE,
      finished_at: iso(FIRST_REFUSAL + window),
    });
    // The step is tried on the tick that gives it up: only a refusal ends it.
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(3);
  });

  it('keeps the time of the first refusal on the step and does not move it on a later one', async () => {
    const state = createQueuedWorkflowState();
    startVideoGenerationMock.mockRejectedValue(BUSY);
    const { advance, read } = await loadRunner(state);

    await advance();
    expect(videoStep(state).output_snapshot).toEqual({ busySince: iso(FIRST_REFUSAL) });

    // Moved to the latest refusal, the window would never run out.
    vi.advanceTimersByTime(10 * MINUTE);
    await advance();
    expect(videoStep(state).output_snapshot).toEqual({ busySince: iso(FIRST_REFUSAL) });
    expect(videoStep(state)).toMatchObject({ status: 'queued', error_message: BUSY_NOTE });

    // Whoever reads the run sees a step that is waiting, as before.
    const seen = (await read()).steps.find((step) => step.id === 'step-video');
    expect(seen).toMatchObject({ status: 'queued', generation_id: null, error_message: BUSY_NOTE });
  });

  it('starts the step when the provider takes it inside the window, and forgets the wait', async () => {
    const state = createQueuedWorkflowState();
    startVideoGenerationMock.mockRejectedValueOnce(BUSY).mockRejectedValueOnce(BUSY);
    const { advance, window } = await loadRunner(state);

    await advance();
    vi.advanceTimersByTime(MINUTE);
    await advance();
    vi.setSystemTime(FIRST_REFUSAL + window - MINUTE);
    const run = await advance();

    expect(run.status).toBe('processing');
    expect(videoStep(state)).toMatchObject({
      status: 'processing',
      generation_id: 'gen-video',
      error_message: null,
      started_at: iso(FIRST_REFUSAL + window - MINUTE),
      finished_at: null,
    });
    expect(videoStep(state).output_snapshot).toEqual({ predictionId: 'pred-video', cost: 30 });
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(3);
    expect(waitEndedWarnings()).toEqual([]);
  });

  it('does not end the wait on a read: only a refusal the worker meets does', async () => {
    const state = createQueuedWorkflowState();
    startVideoGenerationMock.mockRejectedValue(BUSY);
    const { advance, read, window } = await loadRunner(state);

    await advance();
    vi.setSystemTime(FIRST_REFUSAL + 2 * window);
    const stepsBefore = structuredClone(state.steps);
    const run = await read();

    expect(run.status).toBe('processing');
    expect(run.steps.find((step) => step.id === 'step-video')).toMatchObject({ status: 'queued' });
    expect(state.steps).toEqual(stepsBefore);
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
  });

  it('gives a step that was already waiting under the busy note a full window from its next refusal', async () => {
    const state = createQueuedWorkflowState();
    // As the worker left it before this limit: a note and no time on the step.
    Object.assign(videoStep(state), { error_message: BUSY_NOTE, output_snapshot: null });
    startVideoGenerationMock.mockRejectedValue(BUSY);
    const { advance, window } = await loadRunner(state);

    const run = await advance();

    expect(run.status).toBe('processing');
    expect(videoStep(state)).toMatchObject({
      status: 'queued',
      output_snapshot: { busySince: iso(FIRST_REFUSAL) },
      finished_at: null,
    });

    vi.setSystemTime(FIRST_REFUSAL + window);
    expect((await advance()).status).toBe('failed');
  });

  it('keeps whatever else the step’s snapshot holds while it waits', async () => {
    const state = createQueuedWorkflowState();
    Object.assign(videoStep(state), { output_snapshot: { cost: 30 } });
    startVideoGenerationMock.mockRejectedValue(BUSY);
    const { advance } = await loadRunner(state);

    await advance();

    expect(videoStep(state).output_snapshot).toEqual({ cost: 30, busySince: iso(FIRST_REFUSAL) });
  });

  it.each([
    ['is not a time', 'some time yesterday'],
    ['is empty', ''],
    ['is not text', FIRST_REFUSAL - 24 * 60 * MINUTE],
  ])('starts the window from this refusal when the stored start %s', async (_case, storedStart) => {
    const state = createQueuedWorkflowState();
    Object.assign(videoStep(state), { error_message: BUSY_NOTE, output_snapshot: { busySince: storedStart } });
    startVideoGenerationMock.mockRejectedValue(BUSY);
    const { advance, window } = await loadRunner(state);

    const run = await advance();

    // Neither given up on sight nor left with a start nothing can be measured from.
    expect(run.status).toBe('processing');
    expect(videoStep(state)).toMatchObject({ status: 'queued', error_message: BUSY_NOTE });
    expect(videoStep(state).output_snapshot).toEqual({ busySince: iso(FIRST_REFUSAL) });

    vi.setSystemTime(FIRST_REFUSAL + window);
    expect((await advance()).status).toBe('failed');
  });

  it('ends a step the provider is down for, with the note for an outage', async () => {
    const state = createQueuedWorkflowState();
    startVideoGenerationMock.mockRejectedValue(DOWN);
    const { tickUntilTheRunEnds, window } = await loadRunner(state);

    const run = await tickUntilTheRunEnds();

    expect(run.status).toBe('failed');
    expect(videoStep(state)).toMatchObject({
      status: 'failed',
      error_message: DOWN_NOTE,
      finished_at: iso(FIRST_REFUSAL + window),
    });
    expect(DOWN_NOTE).toContain('temporarily unavailable');
  });

  // No later try gets past these, and each is read as an outage for the word
  // "unavailable" in its text. They are thrown before any credits are held.
  it.each([
    ['a release with a default it does not list', 'Published web default imagen-4 is unavailable.'],
    ['a catalog revision no release has', 'Generation model catalog revision catalog-rev-1 is unavailable.'],
    ['a price that cannot be worked out', 'Pricing duration is unavailable.'],
  ])('stops asking after the window when the error is one of ours that only says "unavailable": %s', async (_case, message) => {
    const state = createQueuedWorkflowState();
    quoteGenerationModelMock.mockImplementation(() => {
      throw new Error(message);
    });
    const { tickUntilTheRunEnds, window } = await loadRunner(state);

    const run = await tickUntilTheRunEnds();

    expect(run.status).toBe('failed');
    expect(videoStep(state)).toMatchObject({
      status: 'failed',
      generation_id: null,
      error_message: DOWN_NOTE,
      finished_at: iso(FIRST_REFUSAL + window),
    });
    expect(quoteGenerationModelMock).toHaveBeenCalledTimes(window / MINUTE + 1);
    expect(startVideoGenerationMock).not.toHaveBeenCalled();
    // What the error really said is kept for whoever reads the log.
    expect(waitEndedWarnings()).toEqual([expect.objectContaining({ errorMessage: message })]);
  });

  it('measures one window across busy and unavailable refusals, and ends with the last one’s note', async () => {
    const state = createQueuedWorkflowState();
    startVideoGenerationMock.mockRejectedValueOnce(BUSY).mockRejectedValue(DOWN);
    const { advance, window } = await loadRunner(state);

    await advance();
    expect(videoStep(state)).toMatchObject({ status: 'queued', error_message: BUSY_NOTE });

    vi.advanceTimersByTime(MINUTE);
    await advance();
    expect(videoStep(state)).toMatchObject({
      status: 'queued',
      error_message: DOWN_NOTE,
      output_snapshot: { busySince: iso(FIRST_REFUSAL) },
    });

    vi.setSystemTime(FIRST_REFUSAL + window);
    const run = await advance();

    expect(run.status).toBe('failed');
    expect(videoStep(state)).toMatchObject({ status: 'failed', error_message: DOWN_NOTE });
  });

  it('ends the step at once on a refusal that waiting cannot change, whatever is left of the window', async () => {
    const state = createQueuedWorkflowState();
    const refused = { message: 'The request was not accepted.' };
    startVideoGenerationMock.mockRejectedValueOnce(BUSY).mockRejectedValueOnce(refused);
    const { advance } = await loadRunner(state);

    await advance();
    vi.advanceTimersByTime(MINUTE);
    const run = await advance();

    expect(run.status).toBe('failed');
    expect(videoStep(state)).toMatchObject({
      status: 'failed',
      error_message: getPublicGenerationStartFailure(refused).message,
      finished_at: iso(FIRST_REFUSAL + MINUTE),
    });
    // That is not the wait running out, and it is not recorded as one.
    expect(waitEndedWarnings()).toEqual([]);
  });

  // A generation that is still live outranks the clock: the window only ever
  // ends a step that has nothing running for it.
  it('links a submission the provider may have accepted, though the window has passed', async () => {
    const state = createQueuedWorkflowState();
    const ambiguous = new Error('provider response timed out');
    markHeldProviderSubmission(ambiguous, 'gen-held-video');
    startVideoGenerationMock.mockRejectedValueOnce(BUSY).mockRejectedValueOnce(ambiguous);
    const { advance, window } = await loadRunner(state);

    await advance();
    vi.setSystemTime(FIRST_REFUSAL + window);
    const run = await advance();

    expect(run.status).toBe('processing');
    expect(videoStep(state)).toMatchObject({
      status: 'processing',
      generation_id: 'gen-held-video',
      error_message: expect.stringContaining('credits stay reserved'),
      finished_at: null,
    });
    expect(videoStep(state).output_snapshot).toEqual({ submissionPending: true });
  });

  it('takes back the generation its own earlier start left unresolved, though the window has passed', async () => {
    const state = createQueuedWorkflowState();
    startVideoGenerationMock
      .mockRejectedValueOnce(BUSY)
      .mockRejectedValueOnce(await earlierStartStillUnresolved('gen-earlier-video'));
    const { advance, window } = await loadRunner(state);

    await advance();
    vi.setSystemTime(FIRST_REFUSAL + window);
    const run = await advance();

    expect(run.status).toBe('processing');
    expect(videoStep(state)).toMatchObject({
      status: 'processing',
      generation_id: 'gen-earlier-video',
      finished_at: null,
    });
    expect(videoStep(state).output_snapshot).toEqual({ submissionPending: true });
  });

  it('still ends a step the catalog refuses at once, in the middle of a wait', async () => {
    const state = createQueuedWorkflowState();
    startVideoGenerationMock.mockRejectedValueOnce(BUSY);
    const { advance } = await loadRunner(state);
    const { CatalogError } = await import('@/lib/generation-model-catalog');

    await advance();
    quoteGenerationModelMock.mockImplementationOnce(() => {
      throw new CatalogError('This model is no longer available.', 'MODEL_UNAVAILABLE', 409);
    });
    vi.advanceTimersByTime(MINUTE);
    const run = await advance();

    expect(run.status).toBe('failed');
    expect(videoStep(state)).toMatchObject({
      status: 'failed',
      error_message: expect.stringMatching(/no longer available.*choose another model/i),
    });
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
  });

  // A model retired in code is refused at its start, before the hold, whatever revision the run
  // quoted at: in the catalog's own class, so the step ends at once instead of waiting out the
  // busy window under an outage note (2026-11-22 review).
  it('ends a step whose start refuses its model as retired, without a wait', async () => {
    const state = createQueuedWorkflowState();
    const { CatalogError } = await import('@/lib/generation-model-catalog');
    startVideoGenerationMock.mockRejectedValueOnce(new CatalogError('This model is no longer available.', 'MODEL_UNAVAILABLE', 409));
    const { advance } = await loadRunner(state);

    const run = await advance();

    expect(run.status).toBe('failed');
    expect(videoStep(state)).toMatchObject({
      status: 'failed',
      error_message: expect.stringMatching(/no longer available.*choose another model/i),
    });
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
  });

  it('records that it gave the step up, with when the wait began and what the last refusal said', async () => {
    const state = createQueuedWorkflowState();
    startVideoGenerationMock.mockRejectedValue(BUSY);
    const { advance, window } = await loadRunner(state);

    await advance();
    vi.advanceTimersByTime(MINUTE);
    await advance();
    expect(waitEndedWarnings()).toEqual([]);

    vi.setSystemTime(FIRST_REFUSAL + window + MINUTE);
    await advance();

    expect(waitEndedWarnings()).toEqual([expect.objectContaining({
      level: 'warn',
      runId: 'run-1',
      stepId: 'step-video',
      nodeId: state.videoNodeId,
      failureCode: 'provider_busy',
      busySince: iso(FIRST_REFUSAL),
      waitedMs: window + MINUTE,
      errorMessage: 'provider capacity is full',
    })]);
  });
});

// provider-input-limits: a start refuses, before any hold, what Kie would refuse after
// it, and says so in words that name the model and the limit. POST /api/generations
// answered with them; a canvas step recorded the public classifier's generic copy.
describe('workflow-runner: a step refused for what its provider would refuse', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    startVideoGenerationMock.mockReset();
    syncGenerationStatusesMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function videoStep(state: RunnerTestState) {
    const step = state.steps.find((candidate) => candidate.id === 'step-video');
    if (!step) throw new Error('No stored video step');
    return step;
  }

  async function advance(state: RunnerTestState) {
    const runner = await import('@/lib/workflow-runner');
    return runner.advanceWorkflowRunOnce({
      supabase: createSupabaseMock(state) as never,
      canvasId: state.run.canvas_id,
      runId: state.run.id,
    });
  }

  it('ends the step in the refusal’s own words: the canvas is its creator’s own recipe', async () => {
    const state = createQueuedWorkflowState();
    const words = 'Seedance 2.5 reference audio must be at least 2 seconds long. Reference audio 1 runs 1.9 seconds.';
    startVideoGenerationMock.mockRejectedValue(new GenerationServiceError(words, 400, PROVIDER_INPUT_REFUSED));

    const run = await advance(state);

    expect(videoStep(state)).toMatchObject({ status: 'failed', generation_id: null, error_message: words });
    expect(run.status).toBe('failed');
    expect(run.steps.find((step) => step.id === 'step-video')).toMatchObject({ status: 'failed', error_message: words });
  });

  it('ends it at once, whatever the words say: a label that reads like an outage is not one', async () => {
    const state = createQueuedWorkflowState();
    const words = 'Kling 3.0 Cinematic video elements must be at least 3 seconds long. Busy network intro runs 2 seconds.';
    startVideoGenerationMock.mockRejectedValue(new GenerationServiceError(words, 400, PROVIDER_INPUT_REFUSED));

    await advance(state);

    expect(videoStep(state)).toMatchObject({ status: 'failed', error_message: words, finished_at: expect.any(String) });
    expect(videoStep(state).output_snapshot?.busySince).toBeUndefined();
    expect(startVideoGenerationMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the public copy for a refusal it cannot vouch for', async () => {
    const state = createQueuedWorkflowState();
    const providerWords = { status: 422, message: 'The request was not accepted: prompt "a private prompt" is invalid.' };
    startVideoGenerationMock.mockRejectedValue(providerWords);

    await advance(state);

    expect(videoStep(state)).toMatchObject({
      status: 'failed',
      error_message: getPublicGenerationStartFailure(providerWords).message,
    });
  });
});

// The canvas prices an audio step by its own reading of the step (workflow-audio-step-quote.ts);
// the runner then sends the start what it reads itself. Each start below is given what the
// runner sends and charged by the starts' own billing (audio-generation-billing.ts, which
// startVoiceoverGeneration and startSoundEffectGeneration charge by), so a change to what the
// runner sends that the canvas does not follow fails here.
describe('an audio step is charged what the canvas priced it at', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  function audioGraph(kind: 'voiceover-generate' | 'sound-effects-generate', data: Record<string, unknown>, promptText?: string) {
    const step = createWorkflowNode(kind, { x: 320, y: 40 });
    step.data = normalizeNodeData(kind, { ...step.data, ...data } as never);
    const prompt = createWorkflowNode('text-input', { x: 40, y: 40 });
    const graph = normalizeWorkflowGraph(promptText === undefined
      ? { nodes: [step], edges: [] }
      : {
          nodes: [{ ...prompt, data: { ...(prompt.data as TextInputNodeData), text: promptText } }, step],
          edges: [createCanvasEdge(prompt.id, 'text', step.id, 'prompt')],
        });
    return { graph, step: graph.nodes.find((node) => node.id === step.id)! };
  }

  async function chargeOf(graph: WorkflowCanvasGraph, step: WorkflowCanvasGraph['nodes'][number]) {
    const services = await import('@/lib/generation-services');
    const voiceover = vi.mocked(services.startVoiceoverGeneration);
    const soundEffect = vi.mocked(services.startSoundEffectGeneration);
    for (const start of [voiceover, soundEffect]) {
      start.mockResolvedValue({ predictionId: 'pred-audio', remainingCredits: 42, cost: 1, generationId: 'gen-audio' });
    }
    const { executeWorkflowRunnableNode } = await import('@/lib/workflow-runner');
    await executeWorkflowRunnableNode({
      supabase: {} as never,
      userId: 'user-1',
      graph,
      node: step,
      catalogRevision: 'catalog-rev-1',
      clientRequestKeyHash: 'b'.repeat(64),
    });
    if (step.type === 'voiceover-generate') {
      expect(voiceover).toHaveBeenCalledTimes(1);
      const sent = voiceover.mock.calls[0][0];
      return voiceoverStartCost(sent.model as VoiceoverModelId, { text: sent.text, dialogueTurns: sent.dialogueTurns });
    }
    expect(soundEffect).toHaveBeenCalledTimes(1);
    const sent = soundEffect.mock.calls[0][0];
    return soundEffectStartCost((sent.model ?? 'sound-effect-v2') as SoundEffectModelId, sent.duration);
  }

  function canvasPrice(graph: WorkflowCanvasGraph, step: WorkflowCanvasGraph['nodes'][number]) {
    const plan = planWorkflowAudioStepPrice(graph, step);
    if (plan?.kind !== 'audio-quote') throw new Error(`No price: ${JSON.stringify(plan)}`);
    return priceWorkflowAudioQuote(plan.input)?.costCredits;
  }

  it.each([
    ['a voiceover from its prompt', 'voiceover-generate', { model: 'text-to-speech-multilingual-v2' }, `  ${'A calm narrator says hello. '.repeat(40)}  `],
    ['a dialogue from its turns', 'voiceover-generate', {
      model: 'text-to-dialogue-v3',
      dialogueTurns: [
        { id: 'a', text: `  ${'Hi there, welcome back. '.repeat(30)} `, voice: 'Rachel' },
        { id: 'b', text: 'No voice here', voice: '  ' },
        { id: 'c', text: 'Bye.', voice: ' Adam ' },
      ],
    }, undefined],
    ['a dialogue left with its default turns', 'voiceover-generate', { model: 'text-to-dialogue-v3', dialogueTurns: [{ id: 'a', text: '   ', voice: 'Rachel' }] }, undefined],
    ['a sound effect from its length', 'sound-effects-generate', { duration: 13 }, 'Thunder rolls over the hills'],
  ] as const)('%s', async (_label, kind, data, promptText) => {
    const { graph, step } = audioGraph(kind, data as Record<string, unknown>, promptText);
    const priced = canvasPrice(graph, step);
    expect(priced).toBeGreaterThan(0);
    expect(await chargeOf(graph, step)).toBe(priced);
  });
});
