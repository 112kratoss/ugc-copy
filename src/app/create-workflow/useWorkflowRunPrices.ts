'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { requestWebGenerationQuote } from '@/lib/generation-model-client';
import type { GenerationModelQuoteInput } from '@/lib/generation-model-catalog';
import {
  getExecutionOrder,
  getIncomingEdges,
  getResolvedWorkflowImageReferences,
  getWorkflowTrimOutputSeconds,
  getWorkflowUtilityClipEdges,
  isRunnableNode,
  isWorkflowUtilityNode,
  normalizeNodeData,
  WORKFLOW_JOIN_MIN_CLIPS,
  workflowSourceMedia,
  type ImageGenerateNodeData,
  type MotionGenerateNodeData,
  type VideoGenerateNodeData,
  type VideoInputNodeData,
  type VideoSplitNodeData,
  type VideoTrimNodeData,
  type WorkflowCanvasEdge,
  type WorkflowCanvasGraph,
  type WorkflowCanvasNode,
  type WorkflowNodeData,
} from '@/lib/workflow-canvas';
import {
  workflowVideoStepInputsFromGraph,
  workflowVideoStepQuoteFacts,
  workflowVideoStepReferenceMedia,
} from '@/lib/workflow-video-step-quote';
import {
  planWorkflowAudioStepPrice,
  requestWorkflowAudioQuote,
  workflowAudioPriceHolding,
  type WorkflowAudioQuoteAnswer,
  type WorkflowAudioQuoteInput,
} from '@/lib/workflow-audio-step-quote';
import type { WorkflowRunPrice } from './workflowCanvasUiTypes';

const QUOTE_DELAY_MS = 250;
// An audio step is priced by its text, which changes with every key typed in its prompt: it is
// asked for once typing has paused a second, and not again while its price still holds.
const AUDIO_QUOTE_DELAY_MS = 1000;
const UNQUOTED_STEP_REASON = 'Could not calculate the cost of this step.';

/** How the runner prices one step, worked out from the canvas before it runs. */
export type WorkflowStepPricePlan =
  | { kind: 'free' }
  | { kind: 'quote'; input: GenerationModelQuoteInput; approximate: boolean }
  // A Voiceover or Sound Effects step, priced by its own route (workflow-audio-step-quote.ts).
  | { kind: 'audio-quote'; input: WorkflowAudioQuoteInput }
  | { kind: 'unavailable'; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function shotsTotalSeconds(data: VideoGenerateNodeData) {
  return data.multiPrompts.reduce((total, shot) => total + Math.max(1, Math.round(shot.duration || 0)), 0);
}

/**
 * The length of the clip an edge carries, as the canvas knows it before the run:
 * the length the upload recorded, or the length the video step before it is set
 * to make. The runner measures the file itself when the step starts.
 */
function expectedClipSeconds(graph: WorkflowCanvasGraph, clipEdge: WorkflowCanvasEdge | undefined, depth = 0): number | null {
  const source = clipEdge ? graph.nodes.find((candidate) => candidate.id === clipEdge.source) : undefined;
  if (source?.type === 'video-input') {
    const seconds = (normalizeNodeData('video-input', source.data as Partial<WorkflowNodeData>) as VideoInputNodeData).durationSeconds;
    return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  }
  if (source?.type === 'video-generate') {
    const data = normalizeNodeData('video-generate', source.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
    const seconds = data.isMultiShot ? shotsTotalSeconds(data) : data.duration;
    return seconds > 0 ? seconds : null;
  }
  if (source?.type === 'video-trim' && depth < 8) {
    // A trim's length is known before it runs: its range, or the rest of a clip of known length.
    const data = normalizeNodeData('video-trim', source.data as Partial<WorkflowNodeData>) as VideoTrimNodeData;
    const [clipEdge] = getWorkflowUtilityClipEdges(graph, source.id);
    return getWorkflowTrimOutputSeconds(data, expectedClipSeconds(graph, clipEdge, depth + 1));
  }
  if (source?.type === 'video-join' && depth < 8) {
    // A join's clips one after another: known when every clip's length is.
    const seconds = getWorkflowUtilityClipEdges(graph, source.id).map((edge) => expectedClipSeconds(graph, edge, depth + 1));
    return seconds.length >= WORKFLOW_JOIN_MIN_CLIPS && seconds.every((value): value is number => value !== null)
      ? seconds.reduce((total, value) => total + value, 0)
      : null;
  }
  if (source?.type === 'video-split' && depth < 8) {
    // Known only where the creator set the cut: the part before it, or the clip's rest after it.
    const data = normalizeNodeData('video-split', source.data as Partial<WorkflowNodeData>) as VideoSplitNodeData;
    if (data.cutAt !== 'time' || data.atSeconds === null) return null;
    if (clipEdge?.sourceHandle !== 'video-after') return data.atSeconds;
    const [splitClip] = getWorkflowUtilityClipEdges(graph, source.id);
    const clipSeconds = expectedClipSeconds(graph, splitClip, depth + 1);
    return clipSeconds !== null && clipSeconds > data.atSeconds ? clipSeconds - data.atSeconds : null;
  }
  if (source?.type === 'video-audio' && depth < 8) {
    // As long as its clip: the track is cut, or repeated, to it.
    const [clipEdge] = getWorkflowUtilityClipEdges(graph, source.id);
    return expectedClipSeconds(graph, clipEdge, depth + 1);
  }
  return null;
}

/** The length a motion step will be charged for: its clip's. */
function expectedMotionClipSeconds(graph: WorkflowCanvasGraph, node: WorkflowCanvasNode): number | null {
  return expectedClipSeconds(graph, getIncomingEdges(graph, node.id).find((edge) => workflowSourceMedia(edge.sourceHandle) === 'video'));
}

/**
 * The quote the runner asks for each kind of step (workflow-runner.ts), with
 * the inputs counted from the canvas's connections rather than from outputs
 * the steps before it have not made yet.
 */
export function planWorkflowStepPrice(graph: WorkflowCanvasGraph, node: WorkflowCanvasNode): WorkflowStepPricePlan {
  // A utility step runs on the server with no provider: free (owner, 2026-12-01).
  if (!isRunnableNode(node) || isWorkflowUtilityNode(node)) return { kind: 'free' };
  const catalogSettings = isRecord(node.data.catalogSettings) ? node.data.catalogSettings : {};

  if (node.type === 'image-generate') {
    const data = normalizeNodeData('image-generate', node.data as Partial<WorkflowNodeData>) as ImageGenerateNodeData;
    return {
      kind: 'quote',
      approximate: false,
      input: {
        kind: 'image',
        modelId: data.model,
        settings: {
          aspectRatio: data.aspectRatio,
          resolution: data.resolution,
          outputFormat: data.outputFormat,
          googleSearch: data.googleSearch,
          ...catalogSettings,
        },
        inputCounts: { images: getResolvedWorkflowImageReferences(graph, node.id).length, videos: 0, audios: 0 },
      },
    };
  }

  if (node.type === 'video-generate') {
    const data = normalizeNodeData('video-generate', node.data as Partial<WorkflowNodeData>) as VideoGenerateNodeData;
    const media = workflowVideoStepReferenceMedia(graph, node, data);
    const { clipEdges } = media;
    // A clip is charged for its measured length, so the price is an estimate
    // from the length the canvas knows, and none at all without one.
    const clipSeconds = clipEdges.map((edge) => expectedClipSeconds(graph, edge));
    if (clipSeconds.some((seconds) => seconds === null)) {
      return { kind: 'unavailable', reason: 'A step with a reference clip is priced by the clip’s length, which is not known yet.' };
    }
    // The mode and pictures the runner quotes the step's run with, its frames among them.
    const { referenceMode, inputCounts } = workflowVideoStepQuoteFacts(
      workflowVideoStepInputsFromGraph(graph, node, data, media),
    );
    return {
      kind: 'quote',
      approximate: clipEdges.length > 0,
      input: {
        kind: 'video',
        modelId: data.model,
        settings: {
          mode: data.mode,
          aspectRatio: data.aspectRatio,
          sound: data.sound,
          duration: data.isMultiShot ? shotsTotalSeconds(data) : data.duration,
          resolution: data.resolution,
          fixedLens: data.fixedLens,
          isMultiShot: data.isMultiShot,
          ...catalogSettings,
          referenceMode,
        },
        inputCounts,
        ...(clipEdges.length > 0
          ? { inputMetadata: { referenceVideoDurationsSeconds: clipSeconds as number[] } }
          : {}),
      },
    };
  }

  if (node.type === 'motion-generate') {
    const data = normalizeNodeData('motion-generate', node.data as Partial<WorkflowNodeData>) as MotionGenerateNodeData;
    const incoming = getIncomingEdges(graph, node.id);
    if (!incoming.some((edge) => workflowSourceMedia(edge.sourceHandle) === 'video') || !incoming.some((edge) => edge.sourceHandle === 'image')) {
      return { kind: 'unavailable', reason: 'Motion control requires both an image input and a video input.' };
    }
    const clipSeconds = expectedMotionClipSeconds(graph, node);
    if (clipSeconds === null) {
      return { kind: 'unavailable', reason: 'A motion step is priced by its clip’s length, which is not known yet.' };
    }
    return {
      kind: 'quote',
      // The runner measures the clip when the step starts and charges that length.
      approximate: true,
      input: {
        kind: 'motion',
        modelId: data.model,
        settings: {
          resolution: data.mode,
          characterOrientation: data.characterOrientation,
          duration: Math.max(1, Math.ceil(clipSeconds)),
          ...catalogSettings,
        },
        inputCounts: { images: 1, videos: 1, audios: 0 },
      },
    };
  }

  if (node.type === 'music-generate') {
    return { kind: 'unavailable', reason: 'Music steps cannot run yet.' };
  }
  // Voiceover and sound effects are priced by the server's audio tables, through the
  // canvas's own audio quote, with what the runner sends: until 2026-12-01 they showed
  // no price before they ran.
  return planWorkflowAudioStepPrice(graph, node)
    ?? { kind: 'unavailable', reason: 'This step is priced when it starts.' };
}

type QuoteAnswer =
  | { status: 'ready'; costCredits: number; holdsFor?: WorkflowAudioQuoteAnswer['holdsFor'] }
  | { status: 'error'; reason: string };

function quoteKey(input: GenerationModelQuoteInput, catalogRevision: string | null) {
  return JSON.stringify({ catalogRevision, input });
}

/** An audio step's price depends on no catalog release, so its key carries none. */
function audioQuoteKey(input: WorkflowAudioQuoteInput) {
  return JSON.stringify({ audio: input });
}

/** The answer a priced plan reads, or null for a plan that asks nothing. */
function requestKeyOf(plan: WorkflowStepPricePlan, catalogRevision: string | null): string | null {
  if (plan.kind === 'quote') return quoteKey(plan.input, catalogRevision);
  if (plan.kind === 'audio-quote') return audioQuoteKey(plan.input);
  return null;
}

/**
 * Prices Run node and Run branch for the nodes whose Run controls are on screen,
 * one quote per step and each quote asked once. Quotes go to the active
 * revision, the one the run will be priced at.
 */
export function useWorkflowRunPrices({
  graph,
  nodeIds,
  catalogRevision,
  accessToken,
  enabled,
}: {
  graph: WorkflowCanvasGraph;
  nodeIds: string[];
  /** The page's revision, only so a release quotes everything again. */
  catalogRevision: string | null;
  accessToken: string | null;
  enabled: boolean;
}) {
  const nodeIdsKey = nodeIds.join(',');
  const plans = useMemo(() => {
    const result = new Map<string, WorkflowStepPricePlan>();
    if (!enabled) return result;
    for (const nodeId of nodeIdsKey.split(',').filter(Boolean)) {
      if (!graph.nodes.some((node) => node.id === nodeId)) continue;
      for (const stepId of getExecutionOrder(graph, nodeId, 'branch')) {
        const step = graph.nodes.find((node) => node.id === stepId);
        if (step && !result.has(stepId)) result.set(stepId, planWorkflowStepPrice(graph, step));
      }
    }
    return result;
  }, [enabled, graph, nodeIdsKey]);

  const [answers, setAnswers] = useState<Record<string, QuoteAnswer>>({});
  const requestedKeysRef = useRef(new Set<string>());
  const answeredKeysRef = useRef(new Set<string>());

  // The voiceover prices answered so far, with the run of character counts each holds for.
  const answeredAudio = useMemo(() => Object.entries(answers).flatMap(([key, answer]) => {
    if (answer.status !== 'ready' || !answer.holdsFor) return [];
    const { audio } = JSON.parse(key) as { audio?: WorkflowAudioQuoteInput };
    return audio ? [{ input: audio, answer: { costCredits: answer.costCredits, holdsFor: answer.holdsFor } }] : [];
  }), [answers]);

  const requestKeysJoined = useMemo(() => [...new Set([...plans.values()].flatMap((plan) => {
    // A text whose count an answered price still holds for asks nothing.
    if (plan.kind === 'audio-quote' && workflowAudioPriceHolding(plan.input, answeredAudio) !== null) return [];
    const key = requestKeyOf(plan, catalogRevision);
    return key ? [key] : [];
  }))].join('\n'), [answeredAudio, catalogRevision, plans]);

  useEffect(() => {
    if (!enabled || !requestKeysJoined) return;
    const requestedKeys = requestedKeysRef.current;
    const answeredKeys = answeredKeysRef.current;
    const missing = requestKeysJoined.split('\n').filter((key) => !requestedKeys.has(key));
    if (missing.length === 0) return;
    const controller = new AbortController();
    const settle = (key: string, answer: QuoteAnswer) => {
      answeredKeys.add(key);
      setAnswers((current) => ({ ...current, [key]: answer }));
    };
    const ask = (keys: string[]) => {
      for (const key of keys) {
        requestedKeys.add(key);
        const request = JSON.parse(key) as { input?: GenerationModelQuoteInput; audio?: WorkflowAudioQuoteInput };
        const quoted: Promise<{ costCredits?: number; holdsFor?: WorkflowAudioQuoteAnswer['holdsFor'] } | null | undefined> = request.audio
          ? requestWorkflowAudioQuote(request.audio, accessToken, controller.signal)
          : requestWebGenerationQuote(request.input as GenerationModelQuoteInput, accessToken, controller.signal);
        void quoted
          .then((quote) => {
            const cost = quote?.costCredits;
            settle(key, typeof cost === 'number' && Number.isFinite(cost)
              ? { status: 'ready', costCredits: cost, ...(quote?.holdsFor ? { holdsFor: quote.holdsFor } : {}) }
              : { status: 'error', reason: UNQUOTED_STEP_REASON });
          })
          .catch((quoteError: unknown) => {
            if (controller.signal.aborted) return;
            settle(key, {
              status: 'error',
              reason: quoteError instanceof Error && quoteError.message ? quoteError.message : UNQUOTED_STEP_REASON,
            });
          });
      }
    };
    const audioKeys = missing.filter((key) => key.startsWith('{"audio":'));
    const quoteKeys = missing.filter((key) => !key.startsWith('{"audio":'));
    const timers = [
      quoteKeys.length > 0 ? window.setTimeout(() => ask(quoteKeys), QUOTE_DELAY_MS) : null,
      audioKeys.length > 0 ? window.setTimeout(() => ask(audioKeys), AUDIO_QUOTE_DELAY_MS) : null,
    ];
    return () => {
      for (const timer of timers) if (timer !== null) window.clearTimeout(timer);
      controller.abort();
      // Cut short, not answered: the next run of this effect asks again.
      for (const key of missing) {
        if (!answeredKeys.has(key)) requestedKeys.delete(key);
      }
    };
  }, [accessToken, enabled, requestKeysJoined]);

  return useCallback((nodeId: string, mode: 'node' | 'branch'): WorkflowRunPrice | null => {
    if (!enabled) return null;
    let costCredits = 0;
    let approximate = false;
    let pending = false;
    for (const stepId of mode === 'node' ? [nodeId] : getExecutionOrder(graph, nodeId, 'branch')) {
      const plan = plans.get(stepId);
      if (!plan) {
        pending = true;
        continue;
      }
      if (plan.kind === 'free') continue;
      if (plan.kind === 'unavailable') return { status: 'unavailable', reason: plan.reason };
      const key = requestKeyOf(plan, catalogRevision);
      const held = plan.kind === 'audio-quote' ? workflowAudioPriceHolding(plan.input, answeredAudio) : null;
      const answer: QuoteAnswer | undefined = held !== null
        ? { status: 'ready', costCredits: held }
        : key ? answers[key] : undefined;
      if (!answer) {
        pending = true;
        continue;
      }
      if (answer.status === 'error') return { status: 'unavailable', reason: answer.reason };
      costCredits += answer.costCredits;
      approximate ||= plan.kind === 'quote' && plan.approximate;
    }
    return pending ? { status: 'pending' } : { status: 'ready', costCredits, approximate };
  }, [answeredAudio, answers, catalogRevision, enabled, graph, plans]);
}
