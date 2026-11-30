/**
 * A one-tap template's screen in the app, as a model the screen draws
 * (docs/plans/one-tap-templates-plan-2026-11-30.md): each box's file and its
 * problem, the price Generate starts at, the state of the run, and what each
 * refusal of the start says. The words and rules are the shared ones
 * (`preset-policy/`), which the web's page reads too.
 */

import {
  presetBoxesReady,
  presetClipProblem,
  presetGenerateLabel,
  presetShownPrice,
  presetStartOutcome,
  presetStartPrice,
  type PresetBox,
  type PresetFilledBox,
  type PresetStartOutcome,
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
  | { phase: 'running'; queued: boolean; cost: number | null; generationId: string | null; statusPath: string; predictionId: string }
  /** Started for sure, and no longer followed here: Check again follows it once more. */
  | { phase: 'background'; generationId: string | null; statusPath: string; predictionId: string }
  | { phase: 'succeeded'; generationId: string | null; output: string }
  | { phase: 'failed'; message: string }
  /** The price moved, with nothing held: the next press starts at the new price. */
  | { phase: 'repriced'; message: string }
  | { phase: 'short'; cost: number | null };

/** The status reads a run may miss in a row before the screen stops following it here. */
export const PRESET_FOLLOW_MAX_MISSES = 4;

/** How long the screen waits after a missed status read before the next, as the web's reader does. */
export function presetFollowRetryDelayMs(misses: number): number {
  return [2_000, 5_000, 10_000][Math.min(Math.max(misses, 1), 3) - 1];
}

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

/**
 * The quote these files ask for: every filled clip's length, kept by the template's version too,
 * so a change of clip or of version drops an old quote. Null while a filled clip has no length.
 */
export function presetQuoteRequest(
  preset: Pick<PresetSummary, 'boxes' | 'version'>,
  boxes: Readonly<Record<string, PresetBoxState>>,
): { key: string; lengths: PresetFilledBox[] } | null {
  const lengths = preset.boxes
    .filter((box) => box.kind !== 'image' && boxes[box.key]?.file)
    .map((box) => ({ box: box.key, durationSeconds: boxes[box.key]?.file?.durationSeconds ?? null }));
  if (!lengths.every((entry) => typeof entry.durationSeconds === 'number')) return null;
  return { key: `${preset.version}|${JSON.stringify(lengths)}`, lengths };
}

/**
 * Whether the screen asks the quote for these files: a length-priced template once its boxes are
 * filled, and any template after a start's refusal said the price of these very files moved.
 */
export function presetWantsQuote(
  preset: Pick<PresetSummary, 'boxes' | 'price'>,
  boxes: Readonly<Record<string, PresetBoxState>>,
  quoteKey: string | null,
  repriceKey: string | null,
): boolean {
  if (!quoteKey) return false;
  const filled = new Set(Object.entries(boxes).filter(([, state]) => state.file).map(([key]) => key));
  if (!presetBoxesReady(preset.boxes, filled)) return false;
  return preset.price?.followsLength === true || repriceKey === quoteKey;
}

/**
 * Whether Generate may be pressed, and what it says. While a start may have begun (`pending`) or a
 * run goes on unseen, it is held: the screen's one button asks again instead.
 */
export function presetGenerateState(
  preset: Pick<PresetSummary, 'boxes' | 'price'>,
  boxes: Readonly<Record<string, PresetBoxState>>,
  {
    quotedCredits,
    wantsQuote,
    run,
    pending,
  }: { quotedCredits: number | null; wantsQuote: boolean; run: PresetRunPhase; pending: boolean },
): { label: string; price: string | null; startPrice: number | null; enabled: boolean; held: boolean } {
  const filled = new Set(Object.entries(boxes).filter(([, state]) => state.file).map(([key]) => key));
  const anyProblem = Object.values(boxes).some((state) => state.problem);
  // A quote asked for and not yet back (or failed) is no price to start at: never the old one.
  const startPrice = wantsQuote && quotedCredits === null ? null : presetStartPrice(preset.price, quotedCredits);
  const busy = run.phase === 'uploading' || run.phase === 'starting' || run.phase === 'running';
  const held = !busy && (pending || run.phase === 'background');
  return {
    label: held ? 'Check again' : presetGenerateLabel(startPrice),
    price: presetShownPrice(preset.price, quotedCredits),
    startPrice,
    enabled: held || (!busy && !anyProblem && startPrice !== null && presetBoxesReady(preset.boxes, filled)),
    held,
  };
}

/** The status route's poll for a run the start answered (`statusPath`, `?id=` its prediction id). */
export function presetStatusMethod(statusPath: string): 'getImageGeneration' | 'getVideoGeneration' | 'getMotionGeneration' | null {
  if (statusPath === '/api/generate-image') return 'getImageGeneration';
  if (statusPath === '/api/generate-video') return 'getVideoGeneration';
  if (statusPath === '/api/generate') return 'getMotionGeneration';
  return null;
}

/**
 * What a start's failure means, by the shared rule (`presetStartOutcome`), from what the app's
 * client threw: its status (0 for no answer), the body it read, and whether the request left the
 * phone at all (`sent: false` is a deadline that passed before it did: nothing began).
 */
export function presetStartFailureOutcome(failure: {
  status: number;
  details: unknown;
  code: string | null;
  message: string | null;
  sent: boolean;
  /** A Check again: the kept start sent once more (`presetStartOutcome`'s `replay`). */
  replay?: boolean;
}): PresetStartOutcome {
  const body = failure.details && typeof failure.details === 'object' && !Array.isArray(failure.details)
    ? failure.details
    : { code: failure.code ?? undefined, error: failure.message ?? undefined };
  return presetStartOutcome(failure.status, body, { sent: failure.sent, replay: failure.replay === true });
}
