/**
 * A one-tap template's screen in the app, as a model the screen draws
 * (docs/plans/one-tap-templates-plan-2026-11-30.md): each box's file and its
 * problem, the price Generate starts at, the state of the run, and what each
 * refusal of the start says. The words and rules are the shared ones
 * (`preset-policy/`), which the web's page reads too.
 */

import {
  INVALID_PRESET_INPUTS_CODE,
  PRESET_CHANGED_CODE,
  PRESET_REFUSAL_WORDS,
  presetBoxesReady,
  presetClipProblem,
  presetGenerateLabel,
  presetShownPrice,
  presetStartPrice,
  type PresetBox,
  type PresetFilledBox,
  type PresetSummary,
} from './preset-policy/preset-policy';

/** A file picked for a box, before and after it went up. */
export interface PresetPickedFile {
  uri: string;
  kind: 'image' | 'video';
  mimeType: string | null;
  fileName: string | null;
  sizeBytes: number | null;
  /** A clip's length as the picker read it; null for a picture, or a clip it could not read. */
  durationSeconds: number | null;
}

export interface PresetBoxState {
  file: PresetPickedFile | null;
  problem: string | null;
}

export type PresetRunPhase =
  | { phase: 'idle' }
  | { phase: 'uploading' }
  | { phase: 'starting' }
  | { phase: 'running'; queued: boolean; cost: number; generationId: string | null }
  | { phase: 'succeeded'; generationId: string | null; output: string }
  | { phase: 'failed'; message: string }
  | { phase: 'short'; cost: number | null }
  | { phase: 'background' };

export function emptyPresetBoxes(preset: Pick<PresetSummary, 'boxes'>): Record<string, PresetBoxState> {
  return Object.fromEntries(preset.boxes.map((box) => [box.key, { file: null, problem: null }]));
}

/** What is wrong with a picked file for its box, or null: the kind, then a clip's length. */
export function presetPickedFileProblem(box: PresetBox, file: PresetPickedFile): string | null {
  if (box.kind === 'image' && file.kind !== 'image') return 'Choose a picture here.';
  if (box.kind === 'video' && file.kind !== 'video') return 'Choose a video here.';
  if (box.kind === 'image') return null;
  if (file.durationSeconds === null) return 'This clip\'s length could not be read. Try another clip.';
  return presetClipProblem(box, file.durationSeconds);
}

/** The boxes after a pick (or a removal, with `file` null). */
export function withPresetPick(
  boxes: Readonly<Record<string, PresetBoxState>>,
  box: PresetBox,
  file: PresetPickedFile | null,
): Record<string, PresetBoxState> {
  return { ...boxes, [box.key]: { file, problem: file ? presetPickedFileProblem(box, file) : null } };
}

/** The lengths a length-priced template's quote needs, or null until every clip has one. */
export function presetQuoteLengths(
  preset: Pick<PresetSummary, 'boxes' | 'price'>,
  boxes: Readonly<Record<string, PresetBoxState>>,
): PresetFilledBox[] | null {
  if (!preset.price?.followsLength) return null;
  const clips = preset.boxes.filter((box) => box.kind !== 'image');
  const lengths = clips.map((box) => ({ box: box.key, durationSeconds: boxes[box.key]?.file?.durationSeconds ?? null }));
  return lengths.every((entry) => typeof entry.durationSeconds === 'number') ? lengths : null;
}

/** Whether Generate may be pressed, and what it says. */
export function presetGenerateState(
  preset: Pick<PresetSummary, 'boxes' | 'price'>,
  boxes: Readonly<Record<string, PresetBoxState>>,
  quotedCredits: number | null,
  run: PresetRunPhase,
): { label: string; price: string | null; startPrice: number | null; enabled: boolean } {
  const filled = new Set(Object.entries(boxes).filter(([, state]) => state.file).map(([key]) => key));
  const anyProblem = Object.values(boxes).some((state) => state.problem);
  const startPrice = presetStartPrice(preset.price, quotedCredits);
  const busy = run.phase === 'uploading' || run.phase === 'starting' || run.phase === 'running';
  return {
    label: presetGenerateLabel(startPrice),
    price: presetShownPrice(preset.price, quotedCredits),
    startPrice,
    enabled: !busy && !anyProblem && startPrice !== null && presetBoxesReady(preset.boxes, filled),
  };
}

/** The status route's poll for a run the start answered (`statusPath`, `?id=` its prediction id). */
export function presetStatusMethod(statusPath: string): 'getImageGeneration' | 'getVideoGeneration' | 'getMotionGeneration' | null {
  if (statusPath === '/api/generate-image') return 'getImageGeneration';
  if (statusPath === '/api/generate-video') return 'getVideoGeneration';
  if (statusPath === '/api/generate') return 'getMotionGeneration';
  return null;
}

/** What a refused start does to the screen: its words, a box's problem, the new price, a reload. */
export function presetStartRefusal(
  status: number,
  body: unknown,
): {
  message: string;
  boxProblems: Record<string, string>;
  quotedCredits: number | null;
  reload: boolean;
  topUp: boolean;
  unconfirmed: boolean;
} {
  const record = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const code = typeof record.code === 'string' ? record.code : '';
  const error = typeof record.error === 'string' && record.error.trim() ? record.error.trim() : null;
  const boxProblems: Record<string, string> = {};
  if (code === INVALID_PRESET_INPUTS_CODE && record.fieldErrors && typeof record.fieldErrors === 'object') {
    for (const [field, problem] of Object.entries(record.fieldErrors as Record<string, unknown>)) {
      if (typeof problem === 'string' && field.startsWith('inputs.')) boxProblems[field.slice('inputs.'.length)] = problem;
    }
  }
  const measured = code === 'REFERENCE_DURATION_CHANGED' && typeof record.costCredits === 'number' ? record.costCredits : null;
  return {
    message: measured !== null
      ? `Your clip runs longer than it first read: the price is now ${measured} credits. Generate again to go on.`
      : PRESET_REFUSAL_WORDS[code] ?? error ?? 'The run could not start.',
    boxProblems,
    quotedCredits: measured,
    reload: code === PRESET_CHANGED_CODE,
    topUp: code === 'insufficient_credits' || status === 402,
    // A server error with no words says nothing of whether the run began: it is followed in Studio.
    unconfirmed: status >= 500 && !error,
  };
}
