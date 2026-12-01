import type { SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { createServiceClient, resolveOwnedStoredMediaUrl } from '@/lib/server-helpers';
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import {
  resolveGenerationMediaSource,
  startImageGeneration,
  startCatalogGeneration,
  startMotionGeneration,
  startSoundEffectGeneration,
  startVideoGeneration,
  startVoiceoverGeneration,
  type TemplateGenerationContext,
} from '@/lib/generation-services';
import { IMAGE_MODELS, MOTION_MODELS, VIDEO_MODELS } from '@/lib/client-generation-models';
import { createRecipeCopyReads, type RecipeCopyReads } from '@/lib/generation-reference-copy-import';
import {
  GENERATION_SUBMISSION_PENDING_MESSAGE,
  getHeldProviderSubmissionGenerationId,
  getInProgressStartGenerationId,
  getProviderInputRefusal,
  getPublicGenerationStartFailure,
  PROVIDER_INPUT_REFUSED,
  type PublicGenerationStartFailure,
} from '@/lib/generation-public-failure';
import { GenerationServiceError, isRecord } from '@/lib/generation-service-core';
import { syncGenerationStatuses } from '@/lib/generation-status-sync';
import { notifyWorkflowRunStopped } from '@/lib/mobile-notifications';
import { notifyRunStepStartFailure } from '@/lib/run-step-start-failure-notification';
import { WORKFLOW_RUN_MAX_LIFETIME_SECONDS } from '@/lib/workflow-run-jobs';
import {
  type ApprovalGateNodeData,
  type AudioInputNodeData,
  type ImageInputNodeData,
  getExecutionOrder,
  getIncomingEdges,
  getNodeById,
  getNodeOutputUrlForHandle,
  getResolvedWorkflowImageReferences,
  getResolvedWorkflowSubjects,
  getResolvedWorkflowVideoReferences,
  WORKFLOW_SUBJECTS_VIDEO_MODEL,
  inspectWorkflowNodeDependencies,
  isApprovalGateNode,
  isSeedance2VideoModel,
  isRunnableNode,
  isWorkflowUtilityNode,
  normalizeNodeData,
  normalizeWorkflowGraph,
  resolveNodeInputs,
  serializeWorkflowGraph,
  updateNodeRunState,
  type ImageGenerateNodeData,
  type MotionGenerateNodeData,
  type WorkflowCanvasRunRecord,
  type SoundEffectsGenerateNodeData,
  type VideoInputNodeData,
  type VideoGenerateNodeData,
  type VoiceoverGenerateNodeData,
  type WorkflowCanvasGraph,
  type WorkflowCanvasNode,
  type WorkflowCanvasRunStepRecord,
  type WorkflowRunStatus,
} from '@/lib/workflow-canvas';
import {
  createSeedanceAssetMetadata,
  getPreferredSeedanceReferenceValue,
  type SeedanceAssetCollections,
  type SeedanceAssetMetadata,
} from '@/lib/seedance-assets';
import {
  loadGenerationModelOperationByRevision,
  quotePublishedGenerationModel,
  quotePublishedGenerationModelAtRevision,
} from '@/lib/generation-model-catalog-store';
import {
  buildUnifiedGenerationQuoteInput,
  resolveBillableInputDurations,
  UnifiedGenerationRequestError,
  type UnifiedGenerationRequest,
} from '@/lib/unified-generation-start-service';
import type { CatalogGenerationInputAsset } from '@/lib/generation-model-adapters';
import {
  CatalogError,
  normalizeGenerationModelInputFacts,
  type CatalogCondition,
  type CatalogPrimitive,
  type GenerationModelDescriptor,
  type GenerationModelQuoteInput,
} from '@/lib/generation-model-catalog';
import { generationModelConditionMatches, type GenerationModelOperationalConfig } from '@/lib/generation-model-runtime';
import { referenceMediaLengthViolation } from '@/lib/provider-input-limits';
import { probeMediaDurationSeconds } from '@/lib/video-rendition';
import { workflowVideoStepQuoteFacts, workflowVideoStepSendsReferenceMedia } from '@/lib/workflow-video-step-quote';
import { catalogMotionInputSlots } from '../../ugc-mobile/lib/model-catalog/protocol';
import { withProviderAdmissionTurn } from '@/lib/provider-admission';
import {
  executeWorkflowUtilityNode,
  latestWorkflowUtilityStepStartMs,
  workflowUtilityFfmpegDeadlineMs,
  WorkflowUtilityStepOutOfTimeError,
} from '@/lib/workflow-utility-steps';

export interface WorkflowRunExecutionResult {
  runId: string;
  status: 'processing' | 'awaiting_approval' | 'succeeded' | 'failed';
  /**
   * True when an idempotency key matched an existing run and the graph was
   * deliberately NOT executed again. Callers should treat this as success --
   * the run the caller asked for exists -- not as a rejected request.
   */
  reused?: boolean;
}

export class WorkflowRunApprovalError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 404 | 409,
  ) {
    super(message);
    this.name = 'WorkflowRunApprovalError';
  }
}

export interface WorkflowRunnableExecutionResult {
  status: 'processing' | 'awaiting_approval' | 'blocked';
  generation_id: string | null;
  input_snapshot: Record<string, unknown> | null;
  output_snapshot: Record<string, unknown> | null;
  error_message: string | null;
}

interface HydratedRunStep extends WorkflowCanvasRunStepRecord {
  generation_id: string | null;
}

interface WorkflowRunRow {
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
}

interface GenerationStatusSnapshot {
  status: WorkflowRunStatus;
  output_url: string | null;
  error_message: string | null;
}

type WorkflowRunResponse = WorkflowCanvasRunRecord & {
  steps: HydratedRunStep[];
};

const activeWorkflowRunAdvances = new Map<string, Promise<WorkflowRunResponse>>();

function getRunnableElementPayload(
  graph: WorkflowCanvasGraph,
  nodeId: string
) {
  const resolvedReferences = getResolvedWorkflowImageReferences(graph, nodeId);

  return {
    descriptors: resolvedReferences
      .filter((reference) => Boolean(reference.handle))
      .map((reference) => ({
        id: reference.id,
        displayName: reference.displayName,
        handle: reference.handle!,
        storagePath: reference.storagePath,
        sourceGenerationId: reference.sourceGenerationId,
      })),
    references: resolvedReferences
      .map((reference) => {
        const url = reference.storagePath || reference.url || null;
        if (!url) {
          return null;
        }

        return {
          url,
          handle: reference.handle,
          displayName: reference.displayName,
          storagePath: reference.storagePath,
          sourceGenerationId: reference.sourceGenerationId,
        };
      })
      .filter((reference): reference is {
        url: string;
        handle: string | null;
        displayName: string;
        storagePath: string | null;
        sourceGenerationId: string | null;
      } => Boolean(reference)),
  };
}

function getSeedanceAssetFromSourceNode(source: WorkflowCanvasNode | undefined): SeedanceAssetMetadata | null {
  if (!source) {
    return null;
  }

  if (source.type === 'image-input') {
    return (normalizeNodeData('image-input', source.data as Partial<ImageInputNodeData>) as ImageInputNodeData).seedanceAsset;
  }

  if (source.type === 'video-input') {
    return (normalizeNodeData('video-input', source.data as Partial<VideoInputNodeData>) as VideoInputNodeData).seedanceAsset;
  }

  if (source.type === 'audio-input') {
    return (normalizeNodeData('audio-input', source.data as Partial<AudioInputNodeData>) as AudioInputNodeData).seedanceAsset;
  }

  return null;
}

function getSeedanceReferenceCollections(
  graph: WorkflowCanvasGraph,
  nodeId: string
): {
  descriptors: ReturnType<typeof getRunnableElementPayload>['descriptors'];
  references: ReturnType<typeof getRunnableElementPayload>['references'];
  referenceVideoUrls: string[];
  referenceAudioUrls: string[];
  /** Each clip's and track's own link, where the lists above may carry a prepared asset's id. */
  referenceVideoLinks: (string | null)[];
  referenceAudioLinks: (string | null)[];
  seedanceAssets: SeedanceAssetCollections;
} {
  const resolvedImageReferences = getResolvedWorkflowImageReferences(graph, nodeId);
  const references = resolvedImageReferences
    .map((reference) => {
      const source = reference.sourceNodeId ? getNodeById(graph, reference.sourceNodeId) : null;
      const asset = getSeedanceAssetFromSourceNode(source || undefined);
      const url = getPreferredSeedanceReferenceValue(reference.storagePath || reference.url || null, asset);
      if (!url) {
        return null;
      }

      return {
        url,
        handle: reference.handle,
        displayName: reference.displayName,
        storagePath: reference.storagePath,
        sourceGenerationId: reference.sourceGenerationId,
      };
    })
    .filter((reference): reference is ReturnType<typeof getRunnableElementPayload>['references'][number] => Boolean(reference));
  const descriptors = resolvedImageReferences
    .filter((reference) => Boolean(reference.handle))
    .map((reference) => ({
      id: reference.id,
      displayName: reference.displayName,
      handle: reference.handle!,
      storagePath: reference.storagePath,
      sourceGenerationId: reference.sourceGenerationId,
    }));

  const videoAssets: SeedanceAssetMetadata[] = [];
  const audioAssets: SeedanceAssetMetadata[] = [];
  const referenceVideoUrls: string[] = [];
  const referenceAudioUrls: string[] = [];
  const referenceVideoLinks: (string | null)[] = [];
  const referenceAudioLinks: (string | null)[] = [];

  for (const edge of getIncomingEdges(graph, nodeId)) {
    if (edge.targetHandle !== 'reference-video' && edge.targetHandle !== 'reference-audio') {
      continue;
    }

    const source = getNodeById(graph, edge.source);
    const outputUrl = source ? getNodeOutputUrlForHandle(source, edge.sourceHandle) : null;
    const asset = getSeedanceAssetFromSourceNode(source);
    const referenceValue = getPreferredSeedanceReferenceValue(outputUrl, asset);
    if (!referenceValue) {
      continue;
    }

    if (edge.targetHandle === 'reference-video') {
      referenceVideoUrls.push(referenceValue);
      referenceVideoLinks.push(outputUrl);
      videoAssets.push(asset ? { ...asset } : createSeedanceAssetMetadata({ assetType: 'Video', sourceUrl: outputUrl }));
      continue;
    }

    referenceAudioUrls.push(referenceValue);
    referenceAudioLinks.push(outputUrl);
    audioAssets.push(asset ? { ...asset } : createSeedanceAssetMetadata({ assetType: 'Audio', sourceUrl: outputUrl }));
  }

  return {
    descriptors,
    references,
    referenceVideoUrls,
    referenceAudioUrls,
    referenceVideoLinks,
    referenceAudioLinks,
    seedanceAssets: {
      images: resolvedImageReferences.map((reference) => {
        const source = reference.sourceNodeId ? getNodeById(graph, reference.sourceNodeId) : null;
        const asset = getSeedanceAssetFromSourceNode(source || undefined);
        return asset
          ? { ...asset }
          : createSeedanceAssetMetadata({ assetType: 'Image', sourceUrl: reference.storagePath || reference.url });
      }),
      videos: videoAssets,
      audios: audioAssets,
    },
  };
}

function getKlingVideoElementPayload(
  graph: WorkflowCanvasGraph,
  nodeId: string
) {
  return getResolvedWorkflowVideoReferences(graph, nodeId)
    .map((reference) => {
      const sourceValue = reference.storagePath || reference.url;
      if (!sourceValue) {
        return null;
      }

      return {
        id: reference.id,
        url: sourceValue,
        handle: reference.handle,
        displayName: reference.displayName,
        storagePath: reference.storagePath,
        sourceGenerationId: reference.sourceGenerationId,
      };
    })
    .filter((reference): reference is {
      id: string;
      url: string;
      handle: string;
      displayName: string;
      storagePath: string | null;
      sourceGenerationId: string | null;
    } => Boolean(reference));
}

function buildBlockedError(message: string): WorkflowRunnableExecutionResult {
  return {
    status: 'blocked',
    generation_id: null,
    input_snapshot: null,
    output_snapshot: null,
    error_message: message,
  };
}

const CATALOG_EXECUTION_NODE_TYPES = new Set<string>(['image-generate', 'video-generate', 'motion-generate']);

/** A template run may read its own template's assets, as the start services do. */
function templateMediaSourceOptions(templateContext?: TemplateGenerationContext) {
  return templateContext?.templateId
    ? {
        templateAssetScope: {
          templateId: templateContext.templateId,
          templateVersionId: templateContext.templateVersionId ?? null,
        },
      }
    : {};
}

/**
 * A motion step's reference clip, measured: `billableSeconds` is its length in whole
 * seconds, which the output runs for and POST /api/generations prices too, and
 * `measuredSeconds` the length itself, which the start holds to Kie's 3 s floor (a
 * 2.4 s clip rounds up to 3), and `source` the link it was measured from, which the
 * start sends. Null when the clip cannot be read, or is not an HTTPS object.
 */
async function measureMotionReferenceSeconds(params: {
  supabase: SupabaseClient;
  referenceVideoUrl: string;
  userId: string;
  templateContext?: TemplateGenerationContext;
  recipeCopyReads: RecipeCopyReads;
}): Promise<{ source: string; billableSeconds: number; measuredSeconds: number } | null> {
  const { supabase, referenceVideoUrl, userId, templateContext } = params;
  const source = await resolveGenerationMediaSource(
    supabase,
    referenceVideoUrl,
    userId,
    { ...templateMediaSourceOptions(templateContext), recipeCopyReads: params.recipeCopyReads },
  );
  if (!/^https:\/\//i.test(source)) return null;
  const measured = await probeMediaDurationSeconds(source);
  return measured !== null && Number.isFinite(measured) && measured > 0
    ? { source, billableSeconds: Math.max(1, Math.ceil(measured)), measuredSeconds: measured }
    : null;
}

type BillableInputDurationsParams = Parameters<typeof resolveBillableInputDurations>[0];

/**
 * A step's request with the lengths of the clips and tracks its price or its
 * model's limits read, measured as POST /api/generations measures them, so a
 * length the canvas recorded, or none, never sets a price. The error is the
 * public refusal for a file whose length could not be read. With the request
 * come the links each measured file was resolved to, which the step's start
 * reuses (`resolvedMediaSources`).
 */
async function measureStepReferenceMedia(params: Pick<BillableInputDurationsParams, 'request' | 'descriptor' | 'operation'> & {
  supabase: SupabaseClient;
  userId: string;
  templateContext?: TemplateGenerationContext;
}): Promise<{ request: UnifiedGenerationRequest; resolvedSources: ReadonlyMap<string, string> } | UnifiedGenerationRequestError> {
  const { supabase, userId, templateContext, request, descriptor, operation } = params;
  try {
    const billable = await resolveBillableInputDurations({
      request,
      descriptor,
      operation,
      resolveInputSource: (url) => resolveGenerationMediaSource(
        supabase,
        url,
        userId,
        templateMediaSourceOptions(templateContext),
      ),
      probeInputDuration: (url) => probeMediaDurationSeconds(url),
    });
    return { request: billable.request, resolvedSources: billable.resolvedSources };
  } catch (error) {
    if (error instanceof UnifiedGenerationRequestError) return error;
    throw error;
  }
}

/**
 * A step refused, before anything is held, for what its provider would refuse after
 * the hold, as the start services refuse it (provider-input-limits): under the code a
 * run worker reads, in words that name the model and the limit. Thrown, not returned
 * `blocked`: a template run records every blocked step as a missing input.
 */
function providerInputRefusal(message: string): GenerationServiceError {
  return new GenerationServiceError(message, 400, PROVIDER_INPUT_REFUSED);
}

/** A step's reference tracks, measured, with the release that limits their lengths. */
type StepReferenceAudio = {
  descriptor: GenerationModelDescriptor | undefined;
  operation: Pick<GenerationModelOperationalConfig, 'validationConfig'>;
  durationsSeconds: readonly number[];
};

/**
 * The reference-audio limits of a step's release, held to the tracks the step measured
 * and said in the quote's own words: each track to its slot's ceiling, and the tracks
 * together to each `combined-duration` rule that counts them (Seedance 2, Fast, Mini and
 * MiniMax H3 take 15 s in all, Seedance 2.5 30 s, Wan 2.7 one voice of 10 s).
 *
 * POST /api/generations quotes a run by the slots it fills, lengths included, so its
 * quote holds them. A canvas step is quoted by kind totals, which carry no track lengths,
 * and naming a slot in that quote switches it to counting only the slots named
 * (normalizeGenerationModelInputFacts), which would change what its pictures, clips and
 * frames count and cost. So the quote is left as it is and the release's own limits are
 * read here: a rule's conditions against the settings it normalized and the facts it
 * counted, with the tracks' lengths added. A slot's ceiling holds whatever mode the quote
 * reads the step in, since the step sends its tracks in every mode.
 */
function referenceAudioLimitViolation(params: StepReferenceAudio & {
  quoteInput: Pick<GenerationModelQuoteInput, 'inputCounts' | 'inputMetadata'>;
  normalizedSettings: Record<string, CatalogPrimitive>;
}): string | null {
  const { descriptor, operation, durationsSeconds, quoteInput, normalizedSettings } = params;
  if (durationsSeconds.length === 0) return null;

  for (const slot of (descriptor?.inputModes ?? []).flatMap((mode) => mode.slots)) {
    const ceiling = slot.key === 'audioReferences' ? slot.maxDurationSeconds : undefined;
    if (ceiling !== undefined && durationsSeconds.some((seconds) => seconds > ceiling)) {
      return `${slot.label} assets must be at most ${ceiling} seconds each.`;
    }
  }

  const facts = normalizeGenerationModelInputFacts(quoteInput);
  facts.slotDurationsSeconds.audioReferences = [...durationsSeconds];
  const rules = Array.isArray(operation.validationConfig.rules) ? operation.validationConfig.rules : [];
  for (const rule of rules) {
    if (!isRecord(rule) || rule.type !== 'combined-duration' || typeof rule.max !== 'number') continue;
    const slotKeys = Array.isArray(rule.slotKeys)
      ? rule.slotKeys.filter((key): key is string => typeof key === 'string')
      : [];
    if (!slotKeys.includes('audioReferences')) continue;
    const conditions = Array.isArray(rule.conditions) ? rule.conditions as CatalogCondition[] : [];
    if (!conditions.every((condition) => generationModelConditionMatches(condition, normalizedSettings, facts))) continue;
    const total = slotKeys.reduce((sum, key) => sum + (
      facts.slotDurationsSeconds[key] ?? (key === 'videoReferences' ? facts.referenceVideoDurationsSeconds : [])
    ).reduce((slotSum, seconds) => slotSum + seconds, 0), 0);
    if (total > rule.max) {
      return typeof rule.message === 'string' && rule.message
        ? rule.message
        : `Combined duration may be at most ${rule.max} seconds.`;
    }
  }
  return null;
}

/**
 * A model with no bundled registry entry can only run through the published
 * catalog. A bundled model keeps its model-specific branch unless the editor
 * recorded catalog-only settings for it: the editor writes an empty object on
 * every model change, and that alone must not move an existing graph onto a
 * different execution path.
 */
function usesCatalogExecution(node: { type: string; data: { model?: unknown; catalogSettings?: unknown } }): boolean {
  if (!CATALOG_EXECUTION_NODE_TYPES.has(node.type)) return false;
  const modelId = String(node.data.model ?? '');
  const bundled = node.type === 'image-generate'
    ? Object.hasOwn(IMAGE_MODELS, modelId)
    : node.type === 'video-generate'
      ? Object.hasOwn(VIDEO_MODELS, modelId)
      : Object.hasOwn(MOTION_MODELS, modelId);
  const settings = node.data.catalogSettings;
  return !bundled || Boolean(settings && typeof settings === 'object' && Object.keys(settings).length > 0);
}

function buildStaticOutputSnapshot(node: WorkflowCanvasNode) {
  return {
    outputUrl:
      node.type === 'image-input'
        ? node.data.imageUrl
        : node.type === 'video-input'
          ? node.data.videoUrl
          : node.type === 'audio-input'
            ? (node.data as AudioInputNodeData).audioUrl
            : 'text' in node.data
              ? node.data.text
              : null,
  };
}

function applyStepToGraph(graph: WorkflowCanvasGraph, step: HydratedRunStep): WorkflowCanvasGraph {
  const outputUrl = (step.output_snapshot as { outputUrl?: string } | null)?.outputUrl || null;
  const cost = (step.output_snapshot as { cost?: number | null } | null)?.cost ?? null;
  // A split's second part, which the step after its AFTER point reads.
  const after = (step.output_snapshot as { outputs?: Record<string, unknown> } | null)?.outputs?.['video-after'];

  return updateNodeRunState(graph, step.node_id, {
    status: step.status,
    generationId: step.generation_id,
    outputUrl,
    outputs: typeof after === 'string' && after ? { 'video-after': after } : undefined,
    error: step.error_message,
    cost,
    updatedAt: step.finished_at || step.started_at,
  });
}

async function updateRunStep(
  supabase: SupabaseClient,
  runId: string,
  stepId: string,
  updates: Record<string, unknown>
) {
  const { error } = await supabase
    .from('workflow_canvas_run_steps')
    .update(updates)
    .eq('id', stepId)
    .eq('run_id', runId);

  if (error) {
    throw error;
  }
}

async function updateWorkflowRun(
  supabase: SupabaseClient,
  run: Pick<WorkflowRunRow, 'id' | 'canvas_id' | 'user_id'>,
  updates: Record<string, unknown>
) {
  const { error } = await supabase
    .from('workflow_canvas_runs')
    .update(updates)
    .eq('id', run.id)
    .eq('canvas_id', run.canvas_id)
    .eq('user_id', run.user_id);

  if (error) {
    throw error;
  }
}

function getWorkflowRunMonitorKey(canvasId: string, runId: string) {
  return `${canvasId}:${runId}`;
}

/**
 * A generation ends as `succeeded` or `failed`, and only those end the step
 * that follows it. Any other status is still in flight with its credits held:
 * `pending` until a provider task is attached (a held submission waits there
 * for its callback or the reaper), `processing` after that, and `waiting`
 * when `syncGenerationStatuses` finds the task queued at the provider.
 * Reading one of those as a failure cannot be taken back: the run is failed,
 * every step downstream is blocked, and a finished run is never woken again.
 */
function mapGenerationStatus(status: string): WorkflowRunStatus {
  if (status === 'succeeded' || status === 'failed') {
    return status;
  }

  return 'processing';
}

function getDerivedStepFinishedAt(step: HydratedRunStep, status: WorkflowRunStatus): string | null {
  if (status === 'processing' || status === 'queued' || status === 'awaiting_approval') {
    return null;
  }

  return step.finished_at || step.started_at || null;
}

function hasStepChanged(previous: HydratedRunStep, next: HydratedRunStep) {
  return (
    previous.status !== next.status
    || previous.finished_at !== next.finished_at
    || previous.error_message !== next.error_message
    || JSON.stringify(previous.output_snapshot ?? null) !== JSON.stringify(next.output_snapshot ?? null)
  );
}

function deriveWorkflowRunStatus(steps: HydratedRunStep[]): 'processing' | 'awaiting_approval' | 'succeeded' | 'failed' {
  // An empty step set means initialization died before durable ownership was
  // established. It must never be interpreted as successful completion.
  if (steps.length === 0) return 'failed';

  if (steps.some((step) => step.status === 'failed' || step.status === 'blocked')) {
    return 'failed';
  }

  if (steps.some((step) => step.status === 'processing')) {
    return 'processing';
  }

  if (steps.some((step) => step.status === 'awaiting_approval')) {
    return 'awaiting_approval';
  }

  if (steps.some((step) => step.status === 'queued')) return 'processing';

  return 'succeeded';
}

function workflowGenerationIdempotencyHash(runId: string, nodeId: string, attempt = 1) {
  return createHash('sha256')
    .update(`workflow-run:${runId}:${nodeId}:${attempt}`)
    .digest('hex');
}

function getDerivedRunFinishedAt(run: WorkflowRunRow, status: 'processing' | 'awaiting_approval' | 'succeeded' | 'failed', steps: HydratedRunStep[]) {
  if (status === 'processing' || status === 'awaiting_approval') {
    return null;
  }

  const latestFinishedAt = steps.reduce<string | null>((latest, step) => {
    if (!step.finished_at) {
      return latest;
    }

    if (!latest || step.finished_at > latest) {
      return step.finished_at;
    }

    return latest;
  }, null);

  return run.finished_at || latestFinishedAt || run.created_at;
}

function buildWorkflowRunResponse(run: WorkflowRunRow, steps: HydratedRunStep[]): WorkflowRunResponse {
  // A run that is stored as failed stays failed: nothing will advance it, so a
  // step it left unfinished must not read as a run still in progress. Until
  // then the status comes from the steps, which lets a poll see a render the
  // moment its callback lands without waiting for the worker to store it.
  const status = run.status === 'failed' ? 'failed' : deriveWorkflowRunStatus(steps);
  const finished_at = getDerivedRunFinishedAt(run, status, steps);

  return {
    id: run.id,
    canvas_id: run.canvas_id,
    start_node_id: run.start_node_id,
    mode: run.mode,
    status,
    created_at: run.created_at,
    finished_at,
    steps,
  };
}

// Exported for the durable queue worker (F12). The in-process dedupe map below
// still collapses concurrent advances inside one function instance; it is no
// longer the only thing that moves a run forward.
export async function advanceWorkflowRunOnce(params: {
  supabase: SupabaseClient;
  canvasId: string;
  runId: string;
  /** When the function this advance runs in began; a utility step starts only if it can end inside it. */
  invocationStartedAtMs?: number;
}) {
  const { canvasId, runId } = params;
  const monitorKey = getWorkflowRunMonitorKey(canvasId, runId);
  const existingAdvance = activeWorkflowRunAdvances.get(monitorKey);
  if (existingAdvance) {
    return existingAdvance;
  }

  const nextAdvance = advanceWorkflowRunProgress(params).finally(() => {
    activeWorkflowRunAdvances.delete(monitorKey);
  });
  activeWorkflowRunAdvances.set(monitorKey, nextAdvance);
  return nextAdvance;
}

/**
 * A run with its graph and steps. `supabase` is the service client. Given a
 * `userId`, the run is read only as that user's: the run and its canvas must
 * both be theirs, which is what RLS held a client read to
 * (workflow_parent_owned), and anything else reads as not found.
 */
async function loadWorkflowRunState(params: {
  supabase: SupabaseClient;
  canvasId: string;
  runId: string;
  userId?: string;
}) {
  const { supabase, canvasId, runId, userId } = params;
  let runQuery = supabase
    .from('workflow_canvas_runs')
    .select('id, canvas_id, user_id, start_node_id, mode, status, created_at, finished_at, catalog_revision, graph_snapshot')
    .eq('canvas_id', canvasId)
    .eq('id', runId);

  // Any given caller id binds the read, an empty one too: the service client
  // would otherwise read any run of the canvas.
  const caller = userId !== undefined;
  if (caller) {
    runQuery = runQuery.eq('user_id', userId);
  }

  const [{ data: run, error }, ownedCanvas] = await Promise.all([
    runQuery.single(),
    caller
      ? supabase.from('workflow_canvases').select('id').eq('id', canvasId).eq('user_id', userId).single()
      : null,
  ]);

  if (error || !run || ownedCanvas?.error || (ownedCanvas && !ownedCanvas.data)) {
    throw new Error('Workflow run not found.');
  }

  const typedRun = run as WorkflowRunRow;
  let runGraph = typedRun.graph_snapshot;
  if (!runGraph) {
    let canvasQuery = supabase
      .from('workflow_canvases')
      .select('graph')
      .eq('id', canvasId);
    if (caller) {
      canvasQuery = canvasQuery.eq('user_id', userId);
    }
    const { data: canvas, error: canvasError } = await canvasQuery.single();
    // Nor is a graph that could not be read an empty one, in which no step has
    // a node.
    if (canvasError) throw canvasError;
    runGraph = (canvas?.graph as WorkflowCanvasGraph | null | undefined) ?? null;
  }

  const { data: steps, error: stepsError } = await supabase
    .from('workflow_canvas_run_steps')
    .select('id, node_id, status, generation_id, input_snapshot, output_snapshot, error_message, started_at, finished_at')
    .eq('run_id', runId)
    .order('started_at', { ascending: true });
  // Steps that could not be read are not a run without steps: those derive as
  // `failed`, which the creator's poll would show as the end of the run and a
  // worker tick would store for good.
  if (stepsError) throw stepsError;

  return {
    run: typedRun,
    graph: normalizeWorkflowGraph(runGraph),
    steps: (steps || []) as HydratedRunStep[],
  };
}

async function hydrateRunSteps(params: {
  steps: HydratedRunStep[];
  userId: string;
  syncGenerationState?: boolean;
}) {
  const { steps, userId, syncGenerationState = false } = params;
  const generationIds = steps.map((step) => step.generation_id).filter(Boolean) as string[];

  if (generationIds.length === 0) {
    return steps;
  }

  // Run-step generation ids are historical user-writable references. They are
  // selectors, not proof of ownership. Bind every service-role read to the
  // immutable run owner before syncing provider state or resolving a storage
  // URL, otherwise a forged step can disclose another user's generation.
  const adminSupabase = createServiceClient();
  const loadOwnedGenerations = async (ids: string[]) => {
    const { data, error } = await adminSupabase
      .from('generations')
      .select('id, status, output_url, error_message')
      .eq('user_id', userId)
      .in('id', ids);

    if (error) {
      throw error;
    }

    return data || [];
  };

  let generations = await loadOwnedGenerations(generationIds);
  const ownedGenerationIds = generations.map((generation) => generation.id);

  if (syncGenerationState && ownedGenerationIds.length > 0) {
    await syncGenerationStatuses({
      supabase: adminSupabase,
      creditSupabase: adminSupabase,
      generationIds: ownedGenerationIds,
    });
    generations = await loadOwnedGenerations(ownedGenerationIds);
  }

  const generationMap = new Map<string, GenerationStatusSnapshot>();
  const resolvedGenerations = await Promise.all(generations.map(async (generation) => ({
    id: generation.id,
    status: mapGenerationStatus(generation.status),
    output_url: generation.output_url
      ? await resolveOwnedStoredMediaUrl(adminSupabase, generation.output_url, userId)
      : null,
    error_message: generation.error_message ?? null,
  })));

  for (const generation of resolvedGenerations) {
    generationMap.set(generation.id, {
      status: generation.status,
      output_url: generation.output_url,
      error_message: generation.error_message,
    });
  }

  return steps.map((step) => {
    if (!step.generation_id) {
      return step;
    }

    const generation = generationMap.get(step.generation_id);
    if (!generation) {
      return step;
    }

    const nextStatus = generation.status;
    const outputSnapshot: Record<string, unknown> = {
      ...(step.output_snapshot as Record<string, unknown> | null),
      outputUrl: generation.output_url,
    };
    let errorMessage = step.error_message;

    // A step linked to a held submission carries a note that the request may
    // still be running. Once the generation ends the note is no longer true:
    // a success clears it, and a failure replaces it with the same public
    // copy the template worker gives a failed step.
    if (outputSnapshot.submissionPending === true && nextStatus !== 'processing') {
      delete outputSnapshot.submissionPending;
      errorMessage = nextStatus === 'failed'
        ? getPublicGenerationStartFailure({
            message: generation.error_message || 'This generation could not be completed.',
          }).message
        : null;
    }

    return {
      ...step,
      status: nextStatus,
      output_snapshot: outputSnapshot,
      error_message: errorMessage,
      finished_at: getDerivedStepFinishedAt(step, nextStatus),
    };
  });
}

async function persistHydratedStepUpdates(
  supabase: SupabaseClient,
  runId: string,
  originalSteps: HydratedRunStep[],
  hydratedSteps: HydratedRunStep[]
) {
  const originalById = new Map(originalSteps.map((step) => [step.id, step]));

  for (const step of hydratedSteps) {
    const previous = originalById.get(step.id);
    if (!previous || !hasStepChanged(previous, step)) {
      continue;
    }

    await updateRunStep(supabase, runId, step.id, {
      status: step.status,
      output_snapshot: step.output_snapshot,
      error_message: step.error_message,
      finished_at: step.finished_at,
    });
  }
}

export async function executeWorkflowRunnableNode(params: {
  supabase: SupabaseClient;
  userId: string;
  node: WorkflowCanvasNode;
  graph: WorkflowCanvasGraph;
  catalogRevision?: string | null;
  /**
   * When true, `catalogRevision` is treated as a trusted server-side pin and
   * nodes are quoted against that exact release. Only the template run engine
   * may opt in: its pins are compiled server-side at publish/test time. Canvas
   * runs store the CLIENT's revision, so for them the default freshness check
   * (409 on mismatch) must stay — pinned quoting there would let a stale or
   * crafted client buy at historical prices.
   */
  quoteAtPinnedRevision?: boolean;
  clientRequestKeyHash?: string | null;
  persistInputMedia?: boolean;
  privateRecipe?: boolean;
  templateContext?: TemplateGenerationContext;
}): Promise<WorkflowRunnableExecutionResult> {
  const {
    supabase,
    userId,
    node,
    graph,
    catalogRevision = null,
    quoteAtPinnedRevision = false,
    clientRequestKeyHash = null,
    persistInputMedia = true,
    privateRecipe = false,
    templateContext,
  } = params;
  const creditSupabase = createServiceClient();
  const inputs = resolveNodeInputs(graph, node.id);
  const quoteRunnableNode = (input: Omit<GenerationModelQuoteInput, 'catalogRevision'>) => (
    quoteAtPinnedRevision && catalogRevision
      ? quotePublishedGenerationModelAtRevision(input, { platform: 'web', revision: catalogRevision })
      : quotePublishedGenerationModel({ ...input, catalogRevision }, { platform: 'web' })
  );

  if (isApprovalGateNode(node)) {
    const data = normalizeNodeData('approval-gate', node.data as Partial<ApprovalGateNodeData>) as ApprovalGateNodeData;
    const sourceEdge = getIncomingEdges(graph, node.id)[0];
    const sourceNode = sourceEdge ? getNodeById(graph, sourceEdge.source) : null;
    const pendingOutputUrl = sourceNode ? getNodeOutputUrlForHandle(sourceNode, sourceEdge?.sourceHandle) : null;
    if (!pendingOutputUrl) {
      return buildBlockedError(`Approval checkpoint is missing its ${data.mediaKind} output.`);
    }

    return {
      status: 'awaiting_approval',
      generation_id: null,
      input_snapshot: inputs,
      output_snapshot: {
        pendingOutputUrl,
        mediaKind: data.mediaKind,
        label: data.label,
        allowRetry: data.allowRetry,
      },
      error_message: null,
    };
  }

  // Catalog settings are persisted with the graph. Generic adapters can execute
  // these models without adding their IDs to a server registry.
  if (usesCatalogExecution(node)) {
    if (!catalogRevision) return buildBlockedError('Refresh model settings before running this workflow.');
    const { catalog, operation } = await loadGenerationModelOperationByRevision({
      modelId: String(node.data.model), revision: catalogRevision, schemaVersion: 3,
    });
    if (operation.adapterKey === 'kie-task-v1') {
      const descriptor = catalog.models.find(model => model.id === node.data.model)!;
      const references = getRunnableElementPayload(graph, node.id).references;
      // The same missing-input conditions the model-specific branches report as
      // blocked steps, so a fixable graph never records a failed run.
      if (node.type === 'image-generate' && !inputs.prompt) return buildBlockedError('Image generator is missing a prompt input.');
      if (node.type === 'video-generate' && !node.data.isMultiShot && !inputs.prompt) return buildBlockedError('Video generator is missing a prompt input.');
      // A motion step's picture is its first image input, as the motion step below reads it
      // (elements resolve for image and video steps only), and an input with no file is no
      // picture: the canvas passes one on without a link.
      const motionPicture = node.type === 'motion-generate' ? inputs.imageReferences[0] : undefined;
      const motionPictureUrl = motionPicture ? motionPicture.storagePath || motionPicture.url : null;
      if (node.type === 'motion-generate' && (!inputs.videoUrls.length || !motionPictureUrl)) {
        return buildBlockedError('Motion control requires both an image input and a video input.');
      }
      const settings = Object.fromEntries(descriptor.controls.map(control => [control.key,
        node.data.catalogSettings?.[control.key]
          ?? node.data[control.key === 'resolution' && node.type === 'motion-generate' ? 'mode' : control.key]
          ?? control.defaultValue,
      ])) as Record<string, CatalogPrimitive>;
      // A motion run sends its picture and its clip, one of each as the motion step below does,
      // each in the slot the motion rule gives it (protocol's catalogMotionInputSlots), the rule
      // the web motion page places its own by. Built from the resolved elements, a catalog
      // motion step sent its clip alone.
      const motionSlots = descriptor.kind === 'motion' ? catalogMotionInputSlots(descriptor, settings) : null;
      const assets: CatalogGenerationInputAsset[] = motionSlots
        ? [
          ...(motionPicture && motionPictureUrl ? [{
            slot: motionSlots.image, kind: 'image' as const,
            url: motionPictureUrl, storagePath: motionPicture.storagePath,
            label: motionPicture.sourceTitle, sourceGenerationId: motionPicture.sourceGenerationId,
          }] : []),
          ...inputs.videoUrls.slice(0, 1).map(url => ({ slot: motionSlots.video, kind: 'video' as const, url })),
        ]
        : references.map(reference => ({
          slot: 'imageReferences', kind: 'image',
          url: reference.url, storagePath: reference.storagePath, handle: reference.handle,
          label: reference.displayName, sourceGenerationId: reference.sourceGenerationId,
        }));
      if (!motionSlots) {
        for (const url of inputs.videoUrls) assets.push({ slot: 'videoReferences', kind: 'video', url });
        for (const url of inputs.audioUrls) assets.push({ slot: 'audioReferences', kind: 'audio', url });
        if (inputs.startFrameUrl) assets.push({ slot: 'startFrame', kind: 'image', url: inputs.startFrameUrl });
        if (inputs.endFrameUrl) assets.push({ slot: 'endFrame', kind: 'image', url: inputs.endFrameUrl });
      }
      // Resolve standard workflow handles to descriptor-defined slot names.
      const slots = [...new Map((descriptor.inputModes ?? []).flatMap(mode => mode.slots).map(slot => [slot.key, slot])).values()];
      for (const asset of assets) {
        if (!motionSlots && !slots.some(slot => slot.key === asset.slot)) {
          const role = asset.slot === 'startFrame' || asset.slot === 'endFrame' ? asset.slot : 'reference';
          const candidates = slots.filter(slot => slot.kind === asset.kind && slot.role === role);
          if (candidates.length === 1) asset.slot = candidates[0].key;
        }
        if (asset.kind === 'video') {
          const source = graph.nodes.find(candidate => candidate.type === 'video-input' && [candidate.data.videoUrl, candidate.data.storagePath].includes(asset.url));
          if (typeof source?.data.durationSeconds === 'number') asset.durationSeconds = source.data.durationSeconds;
        }
      }
      const measured = await measureStepReferenceMedia({
        supabase, userId, templateContext, descriptor, operation,
        request: {
          kind: descriptor.kind, modelId: descriptor.id, catalogRevision, settings,
          prompt: inputs.prompt ?? '', inputs: assets, sourceGenerationId: null,
          shots: node.type === 'video-generate' && node.data.isMultiShot
            ? (node.data as VideoGenerateNodeData).multiPrompts.map(shot => ({ prompt: shot.prompt, duration: shot.duration })) : [],
        },
      });
      if (measured instanceof UnifiedGenerationRequestError) return buildBlockedError(measured.message);
      const { request } = measured;
      // Normal runs still compare with the active revision. Only the trusted
      // template engine may use quoteAtPinnedRevision.
      const quote = await quoteRunnableNode(buildUnifiedGenerationQuoteInput(request));
      const result = await startCatalogGeneration({
        supabase, creditSupabase, userId, operation, catalogRevision: quote.catalogRevision,
        prompt: request.prompt, settings: quote.normalizedSettings, inputs: request.inputs, shots: request.shots,
        quotedCostCredits: quote.costCredits, clientRequestKeyHash, persistInputMedia, privateRecipe, templateContext,
        resolvedMediaSources: measured.resolvedSources,
      });
      return { status: 'processing', generation_id: result.generationId ?? null,
        output_snapshot: { predictionId: result.predictionId, cost: result.cost }, input_snapshot: inputs, error_message: null };
    }
  }

  if (node.type === 'image-generate') {
    if (!inputs.prompt) return buildBlockedError('Image generator is missing a prompt input.');
    const data = normalizeNodeData('image-generate', node.data as Partial<ImageGenerateNodeData>) as ImageGenerateNodeData;
    const elementPayload = getRunnableElementPayload(graph, node.id);
    const quote = await quoteRunnableNode({
      kind: 'image',
      modelId: data.model,
      settings: {
        aspectRatio: data.aspectRatio,
        resolution: data.resolution,
        outputFormat: data.outputFormat,
        googleSearch: data.googleSearch,
      },
      inputCounts: { images: elementPayload.references.length, videos: 0, audios: 0 },
    });
    const result = await startImageGeneration({
      supabase,
      creditSupabase,
      userId,
      prompt: inputs.prompt,
      model: data.model,
      references: elementPayload.references,
      elements: elementPayload.descriptors,
      aspectRatio: data.aspectRatio,
      resolution: data.resolution,
      outputFormat: data.outputFormat,
      googleSearch: data.googleSearch,
      quotedCostCredits: quote.costCredits,
      clientRequestKeyHash,
      persistInputMedia,
      privateRecipe,
      templateContext,
    });

    return {
      status: 'processing',
      generation_id: result.generationId ?? null,
      output_snapshot: {
        predictionId: result.predictionId,
        cost: result.cost,
      },
      input_snapshot: inputs,
      error_message: null,
    };
  }

  if (node.type === 'video-generate') {
    const data = normalizeNodeData('video-generate', node.data as Partial<VideoGenerateNodeData>) as VideoGenerateNodeData;
    if (!data.isMultiShot && !inputs.prompt) {
      return buildBlockedError('Video generator is missing a prompt input.');
    }
    const isSeedance2Family = isSeedance2VideoModel(data.model);
    const isKlingVideoModel = data.model === 'kling-3.0-video';
    // The canvas connects clips and tracks to every model whose limits take
    // them (getVideoReferenceSupport) and the start sends them as links, so a
    // step sends each one it is shown with. Kling's clips go as named elements.
    // The canvas price and a template's price decide with the same rule.
    const sendsReferenceMedia = workflowVideoStepSendsReferenceMedia(data.model);
    const elementPayload = isSeedance2Family
      ? getSeedanceReferenceCollections(graph, node.id)
      : {
          ...getRunnableElementPayload(graph, node.id),
          referenceVideoUrls: sendsReferenceMedia ? inputs.videoUrls : [],
          referenceAudioUrls: sendsReferenceMedia ? inputs.audioUrls : [],
          referenceVideoLinks: sendsReferenceMedia ? inputs.videoUrls : [],
          referenceAudioLinks: sendsReferenceMedia ? inputs.audioUrls : [],
          seedanceAssets: null as SeedanceAssetCollections | null,
        };
    const klingVideoElements = isKlingVideoModel
      ? getKlingVideoElementPayload(graph, node.id)
      : [];
    const referenceMedia: CatalogGenerationInputAsset[] = [
      ...elementPayload.referenceVideoLinks.map((url) => ({ slot: 'videoReferences', kind: 'video' as const, url })),
      ...elementPayload.referenceAudioLinks.map((url) => ({ slot: 'audioReferences', kind: 'audio' as const, url })),
    ];
    // Kling 3.0's clips go as named elements, which Kie refuses under 3 s only after the
    // hold. They are measured where the step's release can say what they are; a step with
    // no revision runs as before rather than being blocked for it.
    const elementMedia: CatalogGenerationInputAsset[] = catalogRevision
      ? klingVideoElements.map((element) => ({
          slot: 'videoElements', kind: 'video' as const, url: element.url, label: element.displayName,
        }))
      : [];
    let referenceVideoDurationsSeconds: number[] = [];
    let referenceAudio: StepReferenceAudio | null = null;
    let resolvedMediaSources: ReadonlyMap<string, string> | undefined;
    if (referenceMedia.length > 0 || elementMedia.length > 0) {
      if (!catalogRevision) return buildBlockedError('Refresh model settings before running this workflow.');
      const { catalog, operation } = await loadGenerationModelOperationByRevision({
        modelId: data.model, revision: catalogRevision, schemaVersion: 3,
      });
      const descriptor = catalog.models.find((model) => model.id === data.model && model.kind === 'video');
      const measured = await measureStepReferenceMedia({
        supabase, userId, templateContext, operation, descriptor,
        request: {
          kind: 'video', modelId: data.model, catalogRevision, settings: {},
          prompt: '', shots: [], inputs: [...referenceMedia, ...elementMedia], sourceGenerationId: null,
        },
      });
      if (measured instanceof UnifiedGenerationRequestError) return buildBlockedError(measured.message);
      resolvedMediaSources = measured.resolvedSources;
      const measuredInputs = measured.request.inputs;
      referenceVideoDurationsSeconds = measuredInputs.flatMap((asset) => (
        asset.slot === 'videoReferences' && typeof asset.durationSeconds === 'number' ? [asset.durationSeconds] : []
      ));
      // What Kie would refuse after the hold, said on the step before anything is quoted
      // or held, as POST /api/generations says it (provider-input-limits).
      const tooShort = referenceMediaLengthViolation(data.model, measuredInputs.flatMap((asset) => (
        asset.kind === 'video' || asset.kind === 'audio'
          ? [{
              role: asset.slot === 'videoElements' ? 'element' as const : asset.kind,
              durationSeconds: asset.durationSeconds ?? null,
              label: asset.label ?? null,
            }]
          : []
      )));
      if (tooShort) throw providerInputRefusal(tooShort);
      const audioDurationsSeconds = measuredInputs.flatMap((asset) => (
        asset.slot === 'audioReferences' && typeof asset.durationSeconds === 'number' ? [asset.durationSeconds] : []
      ));
      if (audioDurationsSeconds.length > 0) {
        referenceAudio = { descriptor, operation, durationsSeconds: audioDurationsSeconds };
      }
    }
    const quotedDuration = data.isMultiShot
      ? data.multiPrompts.reduce((total, shot) => total + Math.max(1, Math.round(shot.duration || 0)), 0)
      : data.duration;
    // The run the start below sends, in the mode it routes it to, its frames counted when it
    // is a frames run: the quote is the hold, and the canvas and a template's price read the
    // step the same way (workflow-video-step-quote).
    // Kling O3's named subjects (pictures sharing an @handle), which its start fuses into one
    // identity each and sends in place of frames and reference pictures.
    const klingSubjects = data.model === WORKFLOW_SUBJECTS_VIDEO_MODEL
      ? getResolvedWorkflowSubjects(graph, node.id).flatMap((subject) => (subject.handle
        ? [{
            handle: subject.handle,
            displayName: subject.handle.replace(/^@/, ''),
            images: subject.images.flatMap((image) => (image.url ? [{ url: image.url, storagePath: image.storagePath }] : [])),
          }]
        : []))
      : [];
    const { referenceMode, inputCounts } = workflowVideoStepQuoteFacts({
      referencePictures: elementPayload.references.length,
      startFrame: Boolean(inputs.startFrameUrl),
      endFrame: Boolean(inputs.endFrameUrl),
      referenceClips: elementPayload.referenceVideoUrls.length,
      referenceTracks: elementPayload.referenceAudioUrls.length,
      videoElements: klingVideoElements.length,
      subjectPictures: klingSubjects.reduce((total, subject) => total + subject.images.length, 0),
    });
    const quoteInput: Omit<GenerationModelQuoteInput, 'catalogRevision'> = {
      kind: 'video',
      modelId: data.model,
      settings: {
        mode: data.mode,
        aspectRatio: data.aspectRatio,
        sound: data.sound,
        duration: quotedDuration,
        resolution: data.resolution,
        fixedLens: data.fixedLens,
        isMultiShot: data.isMultiShot,
        referenceMode,
      },
      inputCounts,
      ...(referenceVideoDurationsSeconds.length > 0 ? { inputMetadata: { referenceVideoDurationsSeconds } } : {}),
    };
    const quote = await quoteRunnableNode(quoteInput);
    // The tracks' lengths, which the quote cannot carry, held to the same release's
    // limits before the hold: Kie refuses a longer one only after it.
    const audioOverLimit = referenceAudio && referenceAudioLimitViolation({
      ...referenceAudio, quoteInput, normalizedSettings: quote.normalizedSettings,
    });
    if (audioOverLimit) throw providerInputRefusal(audioOverLimit);
    const result = await startVideoGeneration({
      supabase,
      creditSupabase,
      userId,
      prompt: inputs.prompt || '',
      model: data.model,
      references: elementPayload.references,
      isMultiShot: data.isMultiShot,
      multiPrompts: data.multiPrompts,
      elements: elementPayload.descriptors,
      referenceVideoUrls: elementPayload.referenceVideoUrls,
      referenceAudioUrls: elementPayload.referenceAudioUrls,
      klingVideoElements,
      ...(klingSubjects.length > 0 ? { klingSubjects } : {}),
      startImageUrl: inputs.startFrameUrl,
      endImageUrl: inputs.endFrameUrl,
      // The mode the step was quoted in: Wan 2.7 and Grok Imagine Video 1.5 keep a start
      // frame beside their references only in a references run. A subjects run is sent as
      // the unified start sends one, in the elements mode its subjects ride in.
      referenceMode: referenceMode === 'subjects' ? 'elements' : referenceMode,
      mode: data.mode,
      aspectRatio: data.aspectRatio,
      sound: data.sound,
      duration: data.duration,
      resolution: data.resolution,
      fixedLens: data.fixedLens,
      seedanceAssets: elementPayload.seedanceAssets,
      quotedCostCredits: quote.costCredits,
      clientRequestKeyHash,
      persistInputMedia,
      privateRecipe,
      templateContext,
      resolvedMediaSources,
    });

    return {
      status: 'processing',
      generation_id: result.generationId ?? null,
      output_snapshot: {
        predictionId: result.predictionId,
        cost: result.cost,
      },
      input_snapshot: inputs,
      error_message: null,
    };
  }

  if (node.type === 'motion-generate') {
    const data = normalizeNodeData('motion-generate', node.data as Partial<MotionGenerateNodeData>) as MotionGenerateNodeData;
    const prompt = inputs.prompt || 'Match the reference motion naturally while preserving character consistency.';
    const referenceVideoUrl = inputs.videoUrls[0] || null;
    const characterImageUrl = inputs.imageReferences[0]?.url || null;

    if (!referenceVideoUrl || !characterImageUrl) {
      return buildBlockedError('Motion control requires both an image input and a video input.');
    }

    // One read of each unlock for the step: its clip and its character share it.
    const recipeCopyReads = createRecipeCopyReads();
    const clip = await measureMotionReferenceSeconds({ supabase, referenceVideoUrl, userId, templateContext, recipeCopyReads });
    if (clip === null) {
      return buildBlockedError('The reference clip’s length could not be verified.');
    }
    const duration = clip.billableSeconds;

    const quote = await quoteRunnableNode({
      kind: 'motion',
      modelId: data.model,
      settings: {
        resolution: data.mode,
        characterOrientation: data.characterOrientation,
        duration,
      },
      inputCounts: { images: 1, videos: 1, audios: 0 },
    });
    const result = await startMotionGeneration({
      supabase,
      creditSupabase,
      userId,
      prompt,
      model: data.model,
      // As the canvas holds them, which the start resolves, within the template's assets for a
      // template run: the clip by the link it was measured from, the picture with the reads of each
      // unlock the clip was measured under.
      referenceVideoUrl,
      characterImageUrl,
      resolvedMediaSources: new Map([[referenceVideoUrl, clip.source]]),
      recipeCopyReads,
      ...templateMediaSourceOptions(templateContext),
      duration,
      referenceVideoSeconds: clip.measuredSeconds,
      characterOrientation: data.characterOrientation,
      mode: data.mode,
      quotedCostCredits: quote.costCredits,
      clientRequestKeyHash,
    });

    return {
      status: 'processing',
      generation_id: result.generationId ?? null,
      output_snapshot: {
        predictionId: result.predictionId,
        cost: result.cost,
      },
      input_snapshot: inputs,
      error_message: null,
    };
  }

  if (node.type === 'voiceover-generate') {
    const data = node.data as VoiceoverGenerateNodeData;
    if (data.model !== 'text-to-dialogue-v3' && !inputs.prompt) {
      return buildBlockedError('Voiceover node is missing a prompt input.');
    }
    if (data.model === 'text-to-dialogue-v3' && data.dialogueTurns.length === 0) {
      return buildBlockedError('Dialogue voiceover requires at least one turn.');
    }

    const result = await startVoiceoverGeneration({
      supabase,
      creditSupabase,
      userId,
      model: data.model,
      text: inputs.prompt || undefined,
      voice: data.voice,
      languageCode: data.languageCode,
      stability: data.stability,
      similarityBoost: data.similarityBoost,
      style: data.style,
      speed: data.speed,
      timestamps: data.timestamps,
      dialogueTurns: data.dialogueTurns,
      clientRequestKeyHash,
    });

    return {
      status: 'processing',
      generation_id: result.generationId ?? null,
      output_snapshot: {
        predictionId: result.predictionId,
        cost: result.cost,
        model: data.model,
      },
      input_snapshot: {
        ...inputs,
        dialogueTurns: data.dialogueTurns,
      },
      error_message: null,
    };
  }

  if (node.type === 'music-generate') {
    return buildBlockedError('Music generation is not included in this audio pass yet.');
  }

  if (node.type === 'sound-effects-generate') {
    if (!inputs.prompt) return buildBlockedError('Sound effects node is missing a prompt input.');
    const data = node.data as SoundEffectsGenerateNodeData;
    const result = await startSoundEffectGeneration({
      supabase,
      creditSupabase,
      userId,
      prompt: inputs.prompt,
      model: data.model,
      duration: data.duration,
      loop: data.loop,
      promptInfluence: data.promptInfluence,
      outputFormat: data.outputFormat,
      clientRequestKeyHash,
    });

    return {
      status: 'processing',
      generation_id: result.generationId ?? null,
      output_snapshot: {
        predictionId: result.predictionId,
        cost: result.cost,
        model: data.model,
      },
      input_snapshot: inputs,
      error_message: null,
    };
  }

  return buildBlockedError('Selected node is not runnable.');
}

export async function executeWorkflowRun(params: {
  supabase: SupabaseClient;
  userId: string;
  canvasId: string;
  graph: WorkflowCanvasGraph;
  startNodeId: string;
  mode: 'node' | 'branch';
  catalogRevision?: string | null;
  idempotencyKey?: string | null;
}): Promise<WorkflowRunExecutionResult> {
  const {
    supabase,
    userId,
    canvasId,
    graph,
    startNodeId,
    mode,
    catalogRevision = null,
    idempotencyKey = null,
  } = params;
  if (!idempotencyKey?.trim()) {
    throw new Error('Workflow run idempotency key is required.');
  }
  // A canvas can still have an in-memory overlay from a previous run. Start
  // every execution from the editable graph only so stale generation outputs
  // can never satisfy dependencies in a new run.
  const executionGraph = normalizeWorkflowGraph(
    serializeWorkflowGraph(graph, { mode: 'client-save' }) as unknown as Partial<WorkflowCanvasGraph>,
  );
  const executionOrder = getExecutionOrder(executionGraph, startNodeId, mode);
  if (executionOrder.length === 0) {
    throw new Error('Workflow run has no executable steps.');
  }

  // F12: one transaction creates the idempotent run, its complete step
  // skeleton, and the first leased-worker ticket. No provider work occurs in
  // this request. A function death therefore leaves either nothing or a fully
  // recoverable run, never paid work with a partial/empty step set.
  const runStart = await supabase.rpc('initialize_workflow_canvas_run', {
    p_canvas_id: canvasId,
    p_user_id: userId,
    p_start_node_id: startNodeId,
    p_mode: mode,
    p_catalog_revision: catalogRevision,
    p_graph_snapshot: serializeWorkflowGraph(executionGraph, { mode: 'client-save' }),
    p_idempotency_key: idempotencyKey,
    p_step_skeleton: executionOrder.map((nodeId) => ({ nodeId })),
  });

  if (runStart.error) {
    throw runStart.error;
  }

  const startedRun = (Array.isArray(runStart.data) ? runStart.data[0] : runStart.data) as {
    run_id?: string;
    run_status?: WorkflowRunExecutionResult['status'];
    reused?: boolean;
  } | null;
  const runId = startedRun?.run_id;

  // Previously the insert's error was never read, so a failed insert left runId
  // undefined and every step below was written against a null run.
  if (!runId) {
    throw new Error('Workflow run could not be created.');
  }

  return {
    runId,
    status: startedRun?.run_status ?? 'processing',
    reused: startedRun?.reused === true,
  };
}

/**
 * What a step says when the model catalog turns it away. The catalog does
 * that before any credits are held: the step's model has left it, it has
 * moved on from the revision the run was priced at, or a setting the step
 * asks for is gone. Only a change to the workflow gets the step started.
 */
const CATALOG_REFUSAL_MESSAGES: Record<CatalogError['code'], string> = {
  MODEL_UNAVAILABLE: 'This model is no longer available. Choose another model for this step, then run it again.',
  CATALOG_CHANGED: 'Model settings have changed since this workflow was opened. Reload the page to refresh them, then run it again.',
  INVALID_MODEL_SETTINGS: 'Some model settings for this step are no longer available. Update them, then run it again.',
};

/**
 * Why a step could not start. A refusal by the catalog is answered here and
 * kept from the public classifier, which reads errors met on the way to the
 * provider and takes the word "unavailable" for an outage. The catalog's code
 * for a model it no longer lists is MODEL_UNAVAILABLE, so that step would be
 * left queued and tried again on every tick for as long as a busy provider is
 * waited on, and would end under the note for an outage.
 * `provider_rejected` is the code that ends a step, and the one the template
 * worker records for the same refusal.
 *
 * A start refused for what its provider would refuse (provider-input-limits)
 * names the model and the limit, as POST /api/generations says it. The public
 * copy keeps those from a template's runner, whose recipe is private; a canvas
 * is its creator's own, so its step says them.
 */
function getRunStepStartFailure(error: unknown): PublicGenerationStartFailure {
  if (error instanceof CatalogError) {
    return { code: 'provider_rejected', message: CATALOG_REFUSAL_MESSAGES[error.code] };
  }

  const refusal = getProviderInputRefusal(error);
  if (refusal) return { code: 'provider_rejected', message: refusal };

  return getPublicGenerationStartFailure(error);
}

/**
 * How long a step is started again while the provider, or our own gate in
 * front of it, turns it away as busy or unavailable. The run's job can bring
 * the worker back every minute, and each try that gets as far as the credit
 * hold returns the credits and leaves a failed generation in the creator's
 * library, so the wait has to end long before the run's own 24 hours do. The
 * public classifier also reads any error that says "unavailable" as an
 * outage, and some of those no later try can get past. After the window the
 * step fails with the note of its last refusal, and running it again starts a
 * new wait. The template worker gives its steps the same time
 * (`STEP_BUSY_RETRY_WINDOW_MS`).
 */
export const WORKFLOW_RUN_STEP_BUSY_RETRY_WINDOW_MS = 30 * 60 * 1000;

/**
 * When a step that is waiting on a busy provider was first turned away. The
 * time is kept in the step's output snapshot: `hydrateRunSteps` rewrites that
 * only for a step with a generation, which a waiting step never has, and a
 * step that starts replaces it.
 */
function stepBusySince(step: HydratedRunStep): number | null {
  const since = step.output_snapshot?.busySince;
  const time = typeof since === 'string' ? Date.parse(since) : Number.NaN;
  return Number.isFinite(time) ? time : null;
}

/** Best effort: a file left behind is a cost, not a fault the run can do anything about. */
async function removeOrphanedUtilityOutput(supabase: SupabaseClient, outputUrl: unknown, runId: string) {
  const separator = typeof outputUrl === 'string' ? outputUrl.indexOf('/') : -1;
  if (separator <= 0) return;
  const bucket = (outputUrl as string).slice(0, separator);
  const filePath = (outputUrl as string).slice(separator + 1);
  try {
    const { error } = await supabase.storage.from(bucket).remove([filePath]);
    if (error) throw error;
  } catch (error) {
    logBackendWarning('workflow_utility_output_orphaned', { runId, bucket, filePath, error });
  }
}

async function advanceWorkflowRunProgress(params: {
  supabase: SupabaseClient;
  canvasId: string;
  runId: string;
  invocationStartedAtMs?: number;
}) {
  const { supabase, canvasId, runId } = params;
  const advanceStartedAt = Date.now();
  // The function this advance runs in began no later than the advance did.
  const invocationStartedAt = Math.min(params.invocationStartedAtMs ?? advanceStartedAt, advanceStartedAt);
  const { run, graph, steps: originalSteps } = await loadWorkflowRunState({
    supabase,
    canvasId,
    runId,
  });
  const hydratedSteps = await hydrateRunSteps({
    steps: originalSteps,
    userId: run.user_id,
    syncGenerationState: true,
  });

  await persistHydratedStepUpdates(supabase, run.id, originalSteps, hydratedSteps);

  let workingGraph = graph;
  for (const step of hydratedSteps) {
    workingGraph = applyStepToGraph(workingGraph, step);
  }

  const executionOrder = getExecutionOrder(workingGraph, run.start_node_id, run.mode);
  // A utility step left queued because this function had no time left for it: the run's job is
  // kept for the next pass even when the run reads as awaiting an approval, which would close it.
  let heldForTime = false;
  const holdForTime = (nodeId: string) => {
    heldForTime = true;
    workingGraph = updateNodeRunState(workingGraph, nodeId, { status: 'queued', error: null });
  };
  const stepIndexByNodeId = new Map(hydratedSteps.map((step, index) => [step.node_id, index]));
  for (const nodeId of executionOrder) {
    const stepIndex = stepIndexByNodeId.get(nodeId);
    if (stepIndex === undefined || hydratedSteps[stepIndex].status !== 'queued') {
      continue;
    }

    const queuedStep = hydratedSteps[stepIndex];
    const node = getNodeById(workingGraph, nodeId);
    if (!node) {
      const finishedAt = new Date().toISOString();
      const failedStep: HydratedRunStep = {
        ...queuedStep,
        status: 'failed',
        error_message: 'Workflow step is missing from the immutable run graph.',
        started_at: queuedStep.started_at || finishedAt,
        finished_at: finishedAt,
      };
      hydratedSteps[stepIndex] = failedStep;
      await updateRunStep(supabase, run.id, queuedStep.id, {
        status: failedStep.status,
        error_message: failedStep.error_message,
        started_at: failedStep.started_at,
        finished_at: failedStep.finished_at,
      });
      continue;
    }

    if (!isRunnableNode(node) && !isApprovalGateNode(node)) {
      const startedAt = queuedStep.started_at || new Date().toISOString();
      const staticStep: HydratedRunStep = {
        ...queuedStep,
        status: 'succeeded',
        input_snapshot: resolveNodeInputs(workingGraph, node.id),
        output_snapshot: buildStaticOutputSnapshot(node),
        error_message: null,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
      };
      hydratedSteps[stepIndex] = staticStep;
      workingGraph = applyStepToGraph(workingGraph, staticStep);
      await updateRunStep(supabase, run.id, queuedStep.id, {
        status: staticStep.status,
        input_snapshot: staticStep.input_snapshot,
        output_snapshot: staticStep.output_snapshot,
        error_message: null,
        started_at: staticStep.started_at,
        finished_at: staticStep.finished_at,
      });
      continue;
    }

    const dependencyState = inspectWorkflowNodeDependencies(workingGraph, node);
    if (dependencyState.kind === 'queued') {
      if (queuedStep.error_message !== dependencyState.message) {
        hydratedSteps[stepIndex] = {
          ...queuedStep,
          error_message: dependencyState.message,
        };
        await updateRunStep(supabase, run.id, queuedStep.id, {
          error_message: dependencyState.message,
        });
      }
      workingGraph = updateNodeRunState(workingGraph, node.id, {
        status: 'queued',
        error: dependencyState.message,
      });
      continue;
    }

    const startedAt = queuedStep.started_at || new Date().toISOString();

    if (dependencyState.kind === 'blocked') {
      const blockedStep: HydratedRunStep = {
        ...queuedStep,
        status: 'blocked',
        error_message: dependencyState.message,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
      };
      hydratedSteps[stepIndex] = blockedStep;
      workingGraph = applyStepToGraph(workingGraph, blockedStep);
      await updateRunStep(supabase, run.id, queuedStep.id, {
        status: blockedStep.status,
        error_message: blockedStep.error_message,
        started_at: blockedStep.started_at,
        finished_at: blockedStep.finished_at,
      });
      continue;
    }

    if (isWorkflowUtilityNode(node)) {
      // A cut starts only while it can still end inside the function: the worker's batch shares
      // one 300 s invocation with other accounts' runs, and a cut can take its whole time limit.
      // One left queued here is cut when the run is next picked up (review, 2026-12-02).
      if (Date.now() > latestWorkflowUtilityStepStartMs(node, invocationStartedAt)) {
        holdForTime(node.id);
        continue;
      }
      // A utility step runs here, inside the worker, with no provider and no credits: its clip
      // is ready, so it is cut now and the step ends with the file it made, or with the reason
      // the clip could not be used. A failure of storage or of the machine throws out of the
      // advance, the step stays queued, and the worker tries it again; its output is written to
      // the same file each try.
      let outcome: Awaited<ReturnType<typeof executeWorkflowUtilityNode>>;
      try {
        outcome = await executeWorkflowUtilityNode({
          supabase,
          userId: run.user_id,
          runId: run.id,
          node,
          graph: workingGraph,
          ffmpegDeadlineMs: workflowUtilityFfmpegDeadlineMs(invocationStartedAt),
        });
      } catch (error) {
        // Its clip took long enough to stage that ffmpeg could no longer end inside the function.
        if (error instanceof WorkflowUtilityStepOutOfTimeError) {
          holdForTime(node.id);
          continue;
        }
        throw error;
      }
      const utilityStep: HydratedRunStep = {
        ...queuedStep,
        status: outcome.status,
        input_snapshot: outcome.input_snapshot,
        output_snapshot: outcome.status === 'succeeded' ? outcome.output_snapshot : null,
        error_message: outcome.status === 'failed' ? outcome.error_message : null,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
      };
      hydratedSteps[stepIndex] = utilityStep;
      workingGraph = applyStepToGraph(workingGraph, utilityStep);
      const { data: written, error: writeError } = await supabase
        .from('workflow_canvas_run_steps')
        .update({
          status: utilityStep.status,
          input_snapshot: utilityStep.input_snapshot,
          output_snapshot: utilityStep.output_snapshot,
          error_message: utilityStep.error_message,
          started_at: utilityStep.started_at,
          finished_at: utilityStep.finished_at,
        })
        .eq('id', queuedStep.id)
        .eq('run_id', run.id)
        .select('id');
      if (writeError) throw writeError;
      // The run went while the clip was cut (its canvas was deleted): nothing will name the file
      // the cut kept, so nothing would ever remove it. It goes now.
      if ((written ?? []).length === 0 && outcome.status === 'succeeded') {
        await removeOrphanedUtilityOutput(supabase, outcome.output_snapshot.outputUrl, run.id);
        const parts = outcome.output_snapshot.outputs as Record<string, unknown> | undefined;
        if (parts?.['video-after']) await removeOrphanedUtilityOutput(supabase, parts['video-after'], run.id);
      }
      continue;
    }

    let result: WorkflowRunnableExecutionResult;
    try {
      // A step that the provider turned away keeps its turn in the line by the
      // time of that first refusal, so creators waiting in their requests
      // cannot hold it out for as long as they keep arriving.
      result = await withProviderAdmissionTurn(stepBusySince(queuedStep), () => executeWorkflowRunnableNode({
        supabase,
        userId: run.user_id,
        node,
        graph: workingGraph,
        catalogRevision: run.catalog_revision,
        clientRequestKeyHash: workflowGenerationIdempotencyHash(run.id, node.id),
      }));
    } catch (error) {
      const failure = getRunStepStartFailure(error);
      const heldGenerationId = getHeldProviderSubmissionGenerationId(error);
      // A start the worker repeats carries the same request key, so it can
      // find the generation its first try reserved still active with no
      // provider task: the worker died, or the step write or the task attach
      // failed, before that generation was linked to the step. The start
      // service names it on the error. No other 409 names one, and those
      // never resolve, so they still end the step below.
      const earlierGenerationId = getInProgressStartGenerationId(error);
      const refusedAt = Date.now();
      const busySince = failure.code === 'provider_busy' || failure.code === 'provider_unavailable'
        ? stepBusySince(queuedStep) ?? refusedAt
        : null;

      if (busySince !== null && refusedAt - busySince < WORKFLOW_RUN_STEP_BUSY_RETRY_WINDOW_MS) {
        // Admission/backpressure is a scheduling condition, not a failed
        // workflow node. Leave the immutable step queued; the durable run job
        // defers without spending an attempt and retries after backoff. The
        // time of the first refusal stays on the step: the wait is measured
        // from it, and a later refusal must not move it.
        const waitingStep: HydratedRunStep = {
          ...queuedStep,
          output_snapshot: {
            ...queuedStep.output_snapshot,
            busySince: new Date(busySince).toISOString(),
          },
          error_message: failure.message,
        };
        hydratedSteps[stepIndex] = waitingStep;
        workingGraph = updateNodeRunState(workingGraph, node.id, {
          status: 'queued',
          error: failure.message,
        });
        await updateRunStep(supabase, run.id, queuedStep.id, {
          output_snapshot: waitingStep.output_snapshot,
          error_message: failure.message,
        });
        continue;
      }

      if ((failure.code === 'submission_pending' && heldGenerationId) || earlierGenerationId) {
        // The provider may have accepted the request. The generation start RPC
        // already reserved money and the idempotency key, so link that exact
        // held row instead of retrying and risking a second provider task.
        // The generation an earlier start left behind is the same case found
        // one tick late: the step takes it back and follows it to its callback
        // or to the reaper, as if the link had never been lost.
        if (earlierGenerationId) {
          logBackendWarning('workflow_run_step_relinked_to_earlier_start', {
            runId: run.id,
            stepId: queuedStep.id,
            nodeId: node.id,
            generationId: earlierGenerationId,
          });
        }
        const processingStep: HydratedRunStep = {
          ...queuedStep,
          status: 'processing',
          generation_id: earlierGenerationId ?? heldGenerationId,
          output_snapshot: {
            submissionPending: true,
          },
          // The repeated start's own error reads as a refusal. What is true of
          // the generation is what a held submission says.
          error_message: earlierGenerationId ? GENERATION_SUBMISSION_PENDING_MESSAGE : failure.message,
          started_at: startedAt,
          finished_at: null,
        };
        hydratedSteps[stepIndex] = processingStep;
        workingGraph = applyStepToGraph(workingGraph, processingStep);
        await updateRunStep(supabase, run.id, queuedStep.id, {
          status: processingStep.status,
          generation_id: processingStep.generation_id,
          output_snapshot: processingStep.output_snapshot,
          error_message: processingStep.error_message,
          started_at: processingStep.started_at,
          finished_at: null,
        });
        continue;
      }

      if (busySince !== null) {
        // The provider was still busy when the wait ran out. The step ends
        // below like any other refused start, under the note of this last
        // refusal. What the error itself said is kept here: the note is the
        // same whether the provider was down or the error was one of ours
        // that only reads like an outage.
        logBackendWarning('workflow_run_step_busy_wait_ended', {
          runId: run.id,
          stepId: queuedStep.id,
          nodeId: node.id,
          failureCode: failure.code,
          busySince: new Date(busySince).toISOString(),
          waitedMs: refusedAt - busySince,
          error,
        });
      }

      // The step ends here, and no request is waiting to carry the reason, so
      // a start that was refused and refunded is announced from the worker. It
      // is announced before the step is marked: a worker that died after
      // marking it would never be asked about this step again.
      await notifyRunStepStartFailure({ client: supabase, error, userId: run.user_id });

      const message = failure.message || (error instanceof Error
        ? error.message
        : 'Node execution failed.');
      const failedStep: HydratedRunStep = {
        ...queuedStep,
        status: 'failed',
        error_message: message,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
      };
      hydratedSteps[stepIndex] = failedStep;
      workingGraph = applyStepToGraph(workingGraph, failedStep);
      await updateRunStep(supabase, run.id, queuedStep.id, {
        status: failedStep.status,
        error_message: failedStep.error_message,
        started_at: failedStep.started_at,
        finished_at: failedStep.finished_at,
      });
      continue;
    }

    // Once execution returns, provider work may already be accepted and paid.
    // A failed step write must retry the durable job, not turn that accepted
    // generation into a terminal workflow failure. Its request key reconnects
    // the same generation when the worker retries.
    const resumedStep: HydratedRunStep = {
      ...queuedStep,
      status: result.status,
      generation_id: result.generation_id,
      input_snapshot: result.input_snapshot,
      output_snapshot: result.output_snapshot,
      error_message: result.error_message,
      started_at: startedAt,
      finished_at: result.status === 'processing' || result.status === 'awaiting_approval'
        ? null
        : new Date().toISOString(),
    };

    hydratedSteps[stepIndex] = resumedStep;
    workingGraph = applyStepToGraph(workingGraph, resumedStep);

    await updateRunStep(supabase, run.id, queuedStep.id, {
      status: resumedStep.status,
      generation_id: resumedStep.generation_id,
      input_snapshot: resumedStep.input_snapshot,
      output_snapshot: resumedStep.output_snapshot,
      error_message: resumedStep.error_message,
      started_at: resumedStep.started_at,
      finished_at: resumedStep.finished_at,
    });
  }

  const nextRunStatus = deriveWorkflowRunStatus(hydratedSteps);
  const nextFinishedAt = getDerivedRunFinishedAt(run, nextRunStatus, hydratedSteps);
  if (run.status !== nextRunStatus || run.finished_at !== nextFinishedAt) {
    await updateWorkflowRun(supabase, run, {
      status: nextRunStatus,
      finished_at: nextFinishedAt,
    });
  }

  return {
    ...buildWorkflowRunResponse({
      ...run,
      status: nextRunStatus,
      finished_at: nextFinishedAt,
    }, hydratedSteps),
    ...(heldForTime ? { heldForTime: true } : {}),
  };
}

/** What a step says when its run was ended on our side before the step ran. */
export const WORKFLOW_RUN_STOPPED_STEP_MESSAGE =
  'This step did not run. The run stopped because of a problem on our side. Run it again to continue.';

/**
 * What a step says when the render it started could not be linked to it. The
 * render was started and charged, so "did not run" would be untrue of it, and
 * the note says where its result is.
 */
export const WORKFLOW_RUN_STOPPED_UNLINKED_RENDER_MESSAGE =
  'The run stopped because of a problem on our side before the result of this step could be shown here. Check Studio for it.';

const UNFINISHED_STEP_STATUSES = ['queued', 'awaiting_approval', 'processing'];

export type GivenUpWorkflowRunOutcome =
  /** A render the run started is still going. The run is left open for the next sweep. */
  | 'waiting'
  /** This call ended the run, as what its steps add up to. */
  | 'succeeded'
  | 'failed'
  /** The run is not in progress: it was ended elsewhere, or it is gone. */
  | 'not_in_progress';

/**
 * Ends a run the queue has given up on: its job has used every attempt, or
 * the run has outlived its lifetime. No worker passes over it again, so the
 * job processor calls this, and it is the last thing that happens to the run.
 *
 * A render the run started is followed to its end first. A step can be left
 * without the generation it started, when the write that links the two is
 * what kept failing: that generation carries the step's request key, so it is
 * found by the key and linked here. While any render of the run is still
 * going the run is left open and `waiting` is returned. The processor's sweep
 * comes back to it on every call, a provider callback's among them, and the
 * creator's poll shows the render the moment it lands. A run past its
 * lifetime is not waited on.
 *
 * Then every step that never ran is closed with a note, the run is stored as
 * what its steps add up to, and the creator is told when that is `failed` and
 * something of the run was left unfinished. A run whose only unfinished work
 * was a render that came in ends `succeeded`. No credits move: each
 * generation settles itself.
 *
 * Before the run's lifetime is over, a read or a write that fails here is
 * thrown and the next sweep tries again, so a fault that passes costs nothing.
 * Past it the run is ended with whatever could be done: a run that can never
 * be read must not stay in progress for good.
 */
export async function endGivenUpWorkflowRun(params: {
  /** Service-role: it reads generations and writes the run, its steps and the notification. */
  supabase: SupabaseClient;
  runId: string;
  nowMs?: number;
  /** What the run's last tick failed with, for the operator's log. */
  lastError?: string | null;
}): Promise<GivenUpWorkflowRunOutcome> {
  const { supabase, runId, nowMs = Date.now() } = params;
  const { data: runRow, error: runError } = await supabase
    .from('workflow_canvas_runs')
    .select('id, canvas_id, user_id, status, created_at')
    .eq('id', runId)
    .maybeSingle();
  if (runError) throw runError;

  const run = runRow as Pick<WorkflowRunRow, 'id' | 'canvas_id' | 'user_id' | 'status' | 'created_at'> | null;
  if (!run || run.status !== 'processing') return 'not_in_progress';

  const endedAt = new Date(nowMs).toISOString();
  const pastLifetime = nowMs - Date.parse(run.created_at) > WORKFLOW_RUN_MAX_LIFETIME_SECONDS * 1000;
  const linkedGenerationIds: string[] = [];
  const unlinkedStepIds: string[] = [];
  let steps: HydratedRunStep[] | null = null;

  try {
    const { data: stepRows, error: stepsError } = await supabase
      .from('workflow_canvas_run_steps')
      .select('id, node_id, status, generation_id, input_snapshot, output_snapshot, error_message, started_at, finished_at')
      .eq('run_id', run.id);
    if (stepsError) throw stepsError;
    const storedSteps = (stepRows || []) as HydratedRunStep[];

    // A step still queued with no generation may have started one all the
    // same. The worker gives each start a key made from the run and the node,
    // and a creator has at most one generation under a key.
    const keyedSteps = new Map(storedSteps
      .filter((step) => step.status === 'queued' && !step.generation_id)
      .map((step) => [workflowGenerationIdempotencyHash(run.id, step.node_id), step]));
    if (keyedSteps.size > 0) {
      const { data: started, error: startedError } = await supabase
        .from('generations')
        .select('id, prediction_id, cost, created_at, client_request_key_hash')
        .eq('user_id', run.user_id)
        .in('client_request_key_hash', [...keyedSteps.keys()]);
      if (startedError) throw startedError;

      for (const generation of (started || []) as Array<{
        id: string;
        prediction_id: string | null;
        cost: number | null;
        created_at: string | null;
        client_request_key_hash: string;
      }>) {
        const step = keyedSteps.get(generation.client_request_key_hash);
        if (!step) continue;

        // The shape the worker gives a step it starts, or, for a start the
        // provider never confirmed, the one it gives a held submission.
        const link = {
          status: 'processing' as const,
          generation_id: generation.id,
          output_snapshot: generation.prediction_id
            ? { predictionId: generation.prediction_id, cost: generation.cost }
            : { submissionPending: true },
          error_message: generation.prediction_id ? null : GENERATION_SUBMISSION_PENDING_MESSAGE,
          started_at: step.started_at || generation.created_at || endedAt,
          finished_at: null,
        };
        try {
          await updateRunStep(supabase, run.id, step.id, link);
        } catch (error) {
          // This write is one of the ways a run gets here. A step it is
          // refused for again is closed below, with the note that says where
          // its render is.
          logBackendError('workflow_run_step_link_refused_at_give_up', {
            runId: run.id,
            stepId: step.id,
            nodeId: step.node_id,
            generationId: generation.id,
            error,
          });
          unlinkedStepIds.push(step.id);
          continue;
        }
        Object.assign(step, link);
        linkedGenerationIds.push(generation.id);
        logBackendWarning('workflow_run_step_linked_at_give_up', {
          runId: run.id,
          stepId: step.id,
          nodeId: step.node_id,
          generationId: generation.id,
        });
      }
    }

    // Generations are read as their callbacks left them. A render that ended
    // while no pass could record it is what its step shows from here on.
    const hydratedSteps = await hydrateRunSteps({ steps: storedSteps, userId: run.user_id });
    await persistHydratedStepUpdates(supabase, run.id, storedSteps, hydratedSteps);
    steps = hydratedSteps;
  } catch (error) {
    if (!pastLifetime) throw error;
    logBackendError('workflow_run_given_up_steps_unread', { runId: run.id, error });
  }

  if (!pastLifetime && steps?.some((step) => step.status === 'processing' && step.generation_id)) {
    return 'waiting';
  }

  // A step with a generation shows what became of it on every read, so only
  // the steps without one are closed. A render still going past the run's
  // lifetime keeps its step, and the run is failed over it.
  const isUnfinished = (step: HydratedRunStep) => UNFINISHED_STEP_STATUSES.includes(step.status);
  const closed = { status: 'blocked' as const, finished_at: endedAt };
  const closedStepIds = (steps ?? []).filter((step) => isUnfinished(step) && !step.generation_id).map((step) => step.id);
  // Steps that could not be read are closed all the same, by what they are.
  if (!steps || closedStepIds.length > 0) {
    try {
      for (const stepId of unlinkedStepIds) {
        await updateRunStep(supabase, run.id, stepId, {
          ...closed,
          error_message: WORKFLOW_RUN_STOPPED_UNLINKED_RENDER_MESSAGE,
        });
      }
      const { error: closeError } = await supabase
        .from('workflow_canvas_run_steps')
        .update({ ...closed, error_message: WORKFLOW_RUN_STOPPED_STEP_MESSAGE })
        .eq('run_id', run.id)
        .in('status', UNFINISHED_STEP_STATUSES)
        .is('generation_id', null);
      if (closeError) throw closeError;
    } catch (error) {
      if (!pastLifetime) throw error;
      logBackendError('workflow_run_given_up_steps_unclosed', { runId: run.id, error });
    }
  }

  const status = deriveWorkflowRunStatus((steps ?? []).map((step) => (
    closedStepIds.includes(step.id) ? { ...step, ...closed } : step
  ))) === 'succeeded' ? 'succeeded' : 'failed';

  // Only while the run is still in progress, and the answer says whether this
  // call is the one that ended it: a sweep that runs beside this one must not
  // announce the run a second time.
  const { data: ended, error: endError } = await supabase
    .from('workflow_canvas_runs')
    .update({ status, finished_at: endedAt })
    .eq('id', run.id)
    .eq('status', 'processing')
    .select('id')
    .maybeSingle();
  if (endError) throw endError;
  if (!ended) return 'not_in_progress';

  logBackendError('workflow_run_given_up', {
    runId: run.id,
    canvasId: run.canvas_id,
    userId: run.user_id,
    status,
    pastLifetime,
    lastError: params.lastError ?? null,
    closedStepIds,
    linkedGenerationIds,
    unlinkedStepIds,
  });
  // The notification says the run was stopped on our side, which is true only
  // when something of the run was left unfinished, and such a run always ends
  // `failed`. A run whose steps had all ended by themselves failed for their
  // reasons, and each of those was announced when it happened. A step can
  // also have been closed by an earlier call that then failed to store the
  // run, and its note says so.
  const stoppedOnOurSide = (step: HydratedRunStep) => isUnfinished(step) || (
    step.status === 'blocked'
    && (step.error_message === WORKFLOW_RUN_STOPPED_STEP_MESSAGE
      || step.error_message === WORKFLOW_RUN_STOPPED_UNLINKED_RENDER_MESSAGE)
  );
  if (!steps?.length || steps.some(stoppedOnOurSide)) {
    await notifyWorkflowRunStopped(supabase, { runId: run.id, canvasId: run.canvas_id, userId: run.user_id });
  }
  return status;
}

export async function approveWorkflowRunStep(params: {
  /** Service-role: no client role reads run steps. */
  supabase: SupabaseClient;
  /** The caller, as the route admitted them. */
  userId: string;
  canvasId: string;
  runId: string;
  stepId: string;
}) {
  const {
    supabase,
    userId,
    canvasId,
    runId,
    stepId,
  } = params;
  // The run is read service-role and found only as the caller's: the userId
  // filters in loadWorkflowRunState are the whole ownership check, RLS takes
  // no part. (It used to be read with the caller's own client, and a step's
  // generation check under RLS needed a read of generations the caller no
  // longer has.)
  const { graph, steps } = await loadWorkflowRunState({
    supabase,
    canvasId,
    runId,
    userId,
  });
  const step = steps.find((candidate) => candidate.id === stepId);
  if (!step) {
    throw new WorkflowRunApprovalError('Approval step not found.', 404);
  }
  if (step.status !== 'awaiting_approval') {
    throw new WorkflowRunApprovalError('This approval step is not waiting for review.', 409);
  }

  const node = getNodeById(graph, step.node_id);
  if (!node || !isApprovalGateNode(node)) {
    throw new WorkflowRunApprovalError('The selected step is not an approval checkpoint.', 400);
  }

  const outputSnapshot = (step.output_snapshot || {}) as Record<string, unknown>;
  const pendingOutputUrl = typeof outputSnapshot.pendingOutputUrl === 'string'
    ? outputSnapshot.pendingOutputUrl
    : null;
  if (!pendingOutputUrl) {
    throw new WorkflowRunApprovalError('The approval preview is no longer available.', 409);
  }

  // The caller's read above authorizes the action. The internal RPC checks the
  // owner and the current gate again under locks and commits its run and
  // ticket together.
  const approval = await supabase.rpc('approve_workflow_checkpoint', {
    p_canvas_id: canvasId,
    p_run_id: runId,
    p_step_id: stepId,
    p_user_id: userId,
  });
  if (approval.error) throw approval.error;
  if (approval.data !== 'approved') {
    if (approval.data === 'RUN_NOT_FOUND' || approval.data === 'STEP_NOT_FOUND') {
      throw new WorkflowRunApprovalError('Approval step not found.', 404);
    }
    if (approval.data === 'NOT_APPROVAL_STEP') {
      throw new WorkflowRunApprovalError('The selected step is not an approval checkpoint.', 400);
    }
    throw new WorkflowRunApprovalError('This approval step is no longer available for review.', 409);
  }

  // The approval is committed. A read after it that fails answers without a
  // run rather than as a failed approval: a second try would find the step no
  // longer waiting, and the creator's page reads the run again on its own.
  try {
    return await getWorkflowRunDetails({
      supabase,
      userId,
      canvasId,
      runId,
    });
  } catch (error) {
    logBackendError('workflow_approval_run_read_failed', { error, runId });
    return null;
  }
}

export async function getWorkflowRunDetails(params: {
  /** Service-role, like the approval: the run is found only as `userId`'s. */
  supabase: SupabaseClient;
  /** The caller, as the route admitted them. */
  userId: string;
  canvasId: string;
  runId: string;
}) {
  const { supabase, userId, canvasId, runId } = params;
  const { run, steps } = await loadWorkflowRunState({
    supabase,
    userId,
    canvasId,
    runId,
  });

  // F12: this is a pure read. It used to call advanceWorkflowRunOnce whenever
  // the run was processing, which meant a poll executed nodes, inserted step
  // rows, ran the provider status sync and settled credits -- a GET that both
  // mutated state and made forward progress depend on someone watching.
  // Advancing is the cron worker's job now.
  //
  // syncGenerationState stays false for the same reason: syncGenerationStatuses
  // writes. Reading `generations` as the webhook left it is the accurate view
  // on the normal path; the fallback poll for missed callbacks belongs in the
  // worker, not in every client refresh.
  const hydratedSteps = await hydrateRunSteps({
    steps,
    userId: run.user_id,
    syncGenerationState: false,
  });

  return buildWorkflowRunResponse(run, hydratedSteps);
}
