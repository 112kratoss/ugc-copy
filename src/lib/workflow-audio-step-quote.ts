import { readJsonResponse } from '@/lib/read-json-response';
import { normalizeVoiceoverDialogueTurns } from '@/lib/voiceover-dialogue-turns';
import {
  normalizeNodeData,
  resolveNodeInputs,
  type SoundEffectsGenerateNodeData,
  type VoiceoverGenerateNodeData,
  type WorkflowCanvasGraph,
  type WorkflowCanvasNode,
  type WorkflowNodeData,
} from '@/lib/workflow-canvas';

/**
 * The price of a canvas's Voiceover and Sound Effects steps before they run (step 3 of
 * docs/plans/workflow-canvas-all-tools-plan-2026-11-30.md). Their starts charge by the
 * server's audio tables (`getVoiceoverCost`, `getSoundEffectCost` in models.ts), which no
 * catalog quote serves and the browser never holds, so the canvas sends what a price
 * depends on, the characters a voiceover bills or a sound effect's length, to its own route,
 * `POST /api/workflow-canvases/audio-quote` (workflow-audio-quote-route-adapter-service.ts).
 *
 * The step is read as the runner sends it (`executeWorkflowRunnableNode` in
 * workflow-runner.ts): a voiceover's text is its connected prompt, a dialogue's turns are the
 * step's own, and a sound effect's length is the step's. A voiceover bills the trimmed text's
 * characters, or a dialogue the trimmed text of its turns that have a voice
 * (`normalizeVoiceoverDialogueTurns`, which the start uses too).
 */

export const WORKFLOW_AUDIO_QUOTE_PATH = '/api/workflow-canvases/audio-quote';

/** The dialogue model, which the runner reads by this id too (workflow-runner.ts). */
export const WORKFLOW_DIALOGUE_VOICEOVER_MODEL = 'text-to-dialogue-v3';

/** The largest request the route reads: far past any text the canvas can hold. */
export const WORKFLOW_AUDIO_QUOTE_MAX_CHARACTERS = 1_000_000;
export const WORKFLOW_AUDIO_QUOTE_MAX_SECONDS = 600;

export type WorkflowAudioQuoteInput =
  | { kind: 'voiceover'; modelId: string; characters: number }
  | { kind: 'sound-effect'; modelId: string; durationSeconds: number };

/**
 * The route's answer: a price, and for a voiceover the run of billed character counts it holds
 * for, which the canvas reuses for a text whose count stays inside it.
 */
export type WorkflowAudioQuoteAnswer = {
  costCredits: number;
  holdsFor?: { minCharacters: number; maxCharacters: number };
};

export type WorkflowAudioStepPricePlan =
  | { kind: 'audio-quote'; input: WorkflowAudioQuoteInput }
  | { kind: 'unavailable'; reason: string };

const NO_PROMPT_REASON = 'Connect a prompt with text to price this step.';

/** The quote an audio step is priced by, or why it has none yet; null for any other step. */
export function planWorkflowAudioStepPrice(graph: WorkflowCanvasGraph, node: WorkflowCanvasNode): WorkflowAudioStepPricePlan | null {
  if (node.type === 'voiceover-generate') {
    const data = normalizeNodeData('voiceover-generate', node.data as Partial<WorkflowNodeData>) as VoiceoverGenerateNodeData;
    if (data.model === WORKFLOW_DIALOGUE_VOICEOVER_MODEL) {
      const turns = normalizeVoiceoverDialogueTurns(data.dialogueTurns);
      if (turns.length === 0) return { kind: 'unavailable', reason: 'Add a dialogue turn with a voice and text to price this step.' };
      return {
        kind: 'audio-quote',
        input: { kind: 'voiceover', modelId: data.model, characters: turns.reduce((total, turn) => total + turn.text.length, 0) },
      };
    }
    const text = resolveNodeInputs(graph, node.id).prompt?.trim() ?? '';
    if (!text) return { kind: 'unavailable', reason: NO_PROMPT_REASON };
    return { kind: 'audio-quote', input: { kind: 'voiceover', modelId: data.model, characters: text.length } };
  }

  if (node.type === 'sound-effects-generate') {
    const data = normalizeNodeData('sound-effects-generate', node.data as Partial<WorkflowNodeData>) as SoundEffectsGenerateNodeData;
    // The runner holds a step with no prompt, whatever its length would cost.
    if (!resolveNodeInputs(graph, node.id).prompt?.trim()) return { kind: 'unavailable', reason: NO_PROMPT_REASON };
    if (!(Number.isFinite(data.duration) && data.duration > 0)) {
      return { kind: 'unavailable', reason: 'Set the sound effect’s length to price this step.' };
    }
    return { kind: 'audio-quote', input: { kind: 'sound-effect', modelId: data.model, durationSeconds: data.duration } };
  }

  return null;
}

/** The route's reading of a request body: its shape only, the server checks the model ids. */
export function readWorkflowAudioQuoteRequest(body: unknown):
  | { ok: true; input: WorkflowAudioQuoteInput }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'The quote request could not be read.' };
  const { kind, modelId, characters, durationSeconds } = body as Record<string, unknown>;
  if (typeof modelId !== 'string' || !modelId) return { ok: false, error: 'Choose a model to price this step.' };
  if (kind === 'voiceover') {
    if (typeof characters !== 'number' || !Number.isInteger(characters) || characters < 1 || characters > WORKFLOW_AUDIO_QUOTE_MAX_CHARACTERS) {
      return { ok: false, error: 'A voiceover is priced by its text, which is missing or too long.' };
    }
    return { ok: true, input: { kind, modelId, characters } };
  }
  if (kind === 'sound-effect') {
    if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > WORKFLOW_AUDIO_QUOTE_MAX_SECONDS) {
      return { ok: false, error: 'A sound effect is priced by its length, which is missing or out of range.' };
    }
    return { ok: true, input: { kind, modelId, durationSeconds } };
  }
  return { ok: false, error: 'Only voiceover and sound effect steps are priced here.' };
}

/** Asks the route for an audio step's price, as `requestWebGenerationQuote` asks for the rest. */
export async function requestWorkflowAudioQuote(
  input: WorkflowAudioQuoteInput,
  accessToken?: string | null,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<WorkflowAudioQuoteAnswer> {
  const response = await fetcher(WORKFLOW_AUDIO_QUOTE_PATH, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(input),
    signal,
  });
  const body = await readJsonResponse<{ costCredits?: unknown; holdsFor?: unknown; error?: unknown }>(response, {
    unreadableSuccess: 'Could not calculate the cost of this step.',
  });
  if (!response.ok) {
    throw new Error(typeof body.error === 'string' && body.error ? body.error : 'Could not calculate the cost of this step.');
  }
  if (typeof body.costCredits !== 'number' || !Number.isFinite(body.costCredits)) {
    throw new Error('Could not calculate the cost of this step.');
  }
  const holdsFor = readHoldsFor(body.holdsFor);
  return holdsFor ? { costCredits: body.costCredits, holdsFor } : { costCredits: body.costCredits };
}

function readHoldsFor(value: unknown): WorkflowAudioQuoteAnswer['holdsFor'] | null {
  if (!value || typeof value !== 'object') return null;
  const { minCharacters, maxCharacters } = value as Record<string, unknown>;
  return Number.isInteger(minCharacters) && Number.isInteger(maxCharacters) && (minCharacters as number) <= (maxCharacters as number)
    ? { minCharacters: minCharacters as number, maxCharacters: maxCharacters as number }
    : null;
}

/**
 * A price already answered for this voiceover's model whose run of character counts holds this
 * one, so the canvas need not ask again while a text grows or shrinks inside it.
 */
export function workflowAudioPriceHolding(
  input: WorkflowAudioQuoteInput,
  answered: ReadonlyArray<{ input: WorkflowAudioQuoteInput; answer: WorkflowAudioQuoteAnswer }>,
): number | null {
  if (input.kind !== 'voiceover') return null;
  for (const { input: priced, answer } of answered) {
    if (
      priced.kind === 'voiceover'
      && priced.modelId === input.modelId
      && answer.holdsFor
      && input.characters >= answer.holdsFor.minCharacters
      && input.characters <= answer.holdsFor.maxCharacters
    ) return answer.costCredits;
  }
  return null;
}
