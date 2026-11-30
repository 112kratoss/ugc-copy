/**
 * One-tap templates (presets): what both clients and the server share
 * (docs/plans/one-tap-templates-plan-2026-11-30.md, agreed 2026-12-01).
 *
 * A template is one generation chosen in advance except the person's files.
 * The server keeps its model, settings and prompt; a client is told only what
 * it draws: the name, the demo, the boxes to fill and the price. This module
 * reads those answers, builds the two requests a page sends (the quote and the
 * start), holds a box's rules, and says every word both pages say about them.
 *
 * Imported by the server (`src/lib/generation-preset-*.ts`), the web's
 * `/templates` pages and the app's template screens, by relative import, so it
 * stays free of React Native, Expo and Node imports.
 */

import { remixInputSlotAction } from '../remix-input-slots/remix-input-slots';

export type PresetBoxKind = 'image' | 'video' | 'audio';
export type PresetOutputKind = 'image' | 'video';

/** A box the person fills: their photo, their clip. */
export interface PresetBox {
  /** The box's name in requests: `photo`, `clip`. */
  key: string;
  kind: PresetBoxKind;
  /** "Your photo". */
  label: string;
  /** One line under the box: what works best. */
  tip: string | null;
  required: boolean;
  /** A clip's shortest and longest length the run takes, in seconds; null where there is no bound. */
  minSeconds: number | null;
  maxSeconds: number | null;
}

export interface PresetMedia {
  kind: 'image' | 'video';
  url: string;
  /** A still for a clip, drawn before it plays. */
  posterUrl: string | null;
}

/** The sample run the page shows: the files that went in, and what came out. */
export interface PresetDemo {
  before: PresetMedia[];
  after: PresetMedia | null;
}

/**
 * The price before the person's files are measured. `credits` is exact when
 * `followsLength` is false; otherwise it is the price of a run with a clip of
 * `sampleSeconds`, and the page asks the quote once the clip is picked.
 */
export interface PresetPrice {
  credits: number;
  followsLength: boolean;
  sampleSeconds: number | null;
}

export interface PresetSummary {
  slug: string;
  /** The version the page drew; a start for another is refused with `PRESET_CHANGED`. */
  version: number;
  name: string;
  tagline: string | null;
  description: string | null;
  outputKind: PresetOutputKind;
  /** The result's shape ("9:16"), for the frame it is drawn in; null when the model picks it. */
  aspectRatio: string | null;
  demo: PresetDemo;
  boxes: PresetBox[];
  /** Null when the price could not be worked out: the page draws no price and no Generate. */
  price: PresetPrice | null;
  /** A staged version shown to one of its testers, not to everyone. */
  staged: boolean;
}

/** `GET /api/presets?platform=web|mobile`. */
export interface PresetListResponse {
  presets: PresetSummary[];
}

/** `GET /api/presets/:slug`, with `?version=` for a tester. */
export interface PresetResponse {
  preset: PresetSummary;
}

/** `POST /api/presets/:slug/quote`. */
export interface PresetQuoteResponse {
  version: number;
  costCredits: number;
}

/**
 * `POST /api/presets/:slug/runs`: the creators' start answer, the template it ran, and the status
 * route the page follows the run on (`${statusPath}?id=${predictionId}`).
 */
export interface PresetStartResponse {
  predictionId: string;
  generationId: string | null;
  status: 'processing' | 'waiting';
  queued: boolean;
  cost: number;
  remainingCredits: number;
  statusPath: string;
  preset: { slug: string; version: number };
}

/** What a page knows of a box it filled: the clip's length once measured, the file once uploaded. */
export interface PresetFilledBox {
  box: string;
  durationSeconds?: number | null;
  url?: string | null;
  storagePath?: string | null;
}

/** The refusals a preset route answers beside the creators' start codes. */
export const PRESET_NOT_FOUND_CODE = 'PRESET_NOT_FOUND';
export const PRESET_CHANGED_CODE = 'PRESET_CHANGED';
export const INVALID_PRESET_INPUTS_CODE = 'INVALID_PRESET_INPUTS';

export const PRESET_REFUSAL_WORDS: Record<string, string> = {
  [PRESET_NOT_FOUND_CODE]: 'This template is not available.',
  [PRESET_CHANGED_CODE]: 'This template was just updated. Check it again, then generate.',
  [INVALID_PRESET_INPUTS_CODE]: 'Check the boxes marked below, then generate again.',
};

/**
 * The creators' start's refusals a new price answers, with nothing held: the price rose since the
 * page drew it (`cost_changed`), the clip measured longer than the page read it
 * (`REFERENCE_DURATION_CHANGED`, which carries the new figure as `costCredits`), or a catalog
 * release landed between the two reads (`CATALOG_CHANGED`). The page asks the quote again for the
 * same files, shows the new price, and starts only on the next press, at that price.
 */
export const PRESET_PRICE_REFUSAL_CODES: ReadonlySet<string> = new Set(['cost_changed', 'REFERENCE_DURATION_CHANGED', 'CATALOG_CHANGED']);

/** What the page says once a price refusal is answered: the new price, or that one is coming. */
export function presetPriceChangedWords(credits: number | null): string {
  return credits === null
    ? 'The price of this run changed. Getting the new price…'
    : `The price is now ${presetCreditWords(credits)}. Generate again to go on.`;
}

/** Beside a photo box: the person in it must be the one making it, or have agreed. */
export const PRESET_CONSENT_LINE = 'Use a photo of yourself, or of someone who agreed.';

/** Under a clip template's Generate: the result keeps only the model's own sound (owner, 2026-12-01). */
export const PRESET_SOUND_LINE = 'Add your music when you share.';

/** The catalog's heading on both clients. */
export const PRESET_CATALOG_TITLE = 'Templates';

/** The box keys a request names: what the server's preset manifests allow. */
const BOX_KEY_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// A canvas template opens at /templates/<its id> as well as its slug, so a preset's slug never has
// an id's shape: an address that does is a canvas template's, and no client asks for a preset there.
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BOX_KINDS: ReadonlySet<string> = new Set<PresetBoxKind>(['image', 'video', 'audio']);

export function isPresetSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 3 && value.length <= 64 && SLUG_PATTERN.test(value)
    && !ID_PATTERN.test(value);
}

export function isPresetBoxKey(value: unknown): value is string {
  return typeof value === 'string' && BOX_KEY_PATTERN.test(value);
}

/** "168 credits", "1 credit": the creators' words for a price. */
export function presetCreditWords(credits: number): string {
  return `${credits} ${credits === 1 ? 'credit' : 'credits'}`;
}

/**
 * The price line before the person's files are measured: the exact price, or
 * what a sample clip costs ("About 230 credits for a 10-second clip").
 */
export function presetPriceLine(price: PresetPrice | null): string | null {
  if (!price) return null;
  if (!price.followsLength || !price.sampleSeconds) return presetCreditWords(price.credits);
  return `About ${presetCreditWords(price.credits)} for a ${price.sampleSeconds}-second clip`;
}

/** The price a page shows: the quote of the person's own files once there is one, else the line above. */
export function presetShownPrice(price: PresetPrice | null, quotedCredits: number | null): string | null {
  if (typeof quotedCredits === 'number') return presetCreditWords(quotedCredits);
  return presetPriceLine(price);
}

/**
 * The price Generate may start at: the quote of the person's files, or the
 * preset's own price when it does not follow a clip's length. Null while a
 * length-priced template waits for its quote.
 */
export function presetStartPrice(price: PresetPrice | null, quotedCredits: number | null): number | null {
  if (typeof quotedCredits === 'number') return quotedCredits;
  if (price && !price.followsLength) return price.credits;
  return null;
}

/** "Generate · 168 credits", or "Generate" while the price is unknown. */
export function presetGenerateLabel(credits: number | null): string {
  return typeof credits === 'number' ? `Generate · ${presetCreditWords(credits)}` : 'Generate';
}

/** An empty box's call to action, in the remix boxes' words ("Add your image", "Add your video"). */
export function presetBoxAction(box: Pick<PresetBox, 'kind'>): string {
  const role = box.kind === 'video' ? 'reference_video' : box.kind === 'audio' ? 'reference_audio' : 'reference_image';
  return remixInputSlotAction({ kind: box.kind, role });
}

/** What is wrong with a clip of this length for this box, or null when it fits. */
export function presetClipProblem(
  box: Pick<PresetBox, 'kind' | 'minSeconds' | 'maxSeconds'>,
  durationSeconds: number | null | undefined,
): string | null {
  if (box.kind === 'image') return null;
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
  const noun = box.kind === 'audio' ? 'track' : 'clip';
  if (typeof box.maxSeconds === 'number' && durationSeconds > box.maxSeconds + 0.05) {
    return `Use a ${noun} of ${box.maxSeconds} seconds or less.`;
  }
  if (typeof box.minSeconds === 'number' && durationSeconds < box.minSeconds - 0.05) {
    return `Use a ${noun} of at least ${box.minSeconds} seconds.`;
  }
  return null;
}

/** Whether every box the run needs is filled. */
export function presetBoxesReady(
  boxes: readonly Pick<PresetBox, 'key' | 'required'>[],
  filled: ReadonlySet<string>,
): boolean {
  return boxes.every((box) => !box.required || filled.has(box.key));
}

/** The body of `POST /api/presets/:slug/quote`: the version and each filled box's measured length. */
export function presetQuoteBody(version: number, filled: readonly PresetFilledBox[]) {
  return {
    version,
    inputs: filled.map((input) => ({
      box: input.box,
      ...(typeof input.durationSeconds === 'number' ? { durationSeconds: input.durationSeconds } : {}),
    })),
  };
}

/**
 * The body of `POST /api/presets/:slug/runs`: the version, each box's uploaded
 * file, and the price the page showed, which the start never charges above.
 * The start sends an `Idempotency-Key` header with it, made once per press.
 */
export function presetStartBody(version: number, filled: readonly PresetFilledBox[], expectedCostCredits: number | null) {
  return {
    version,
    inputs: filled.map((input) => ({
      box: input.box,
      url: input.url ?? null,
      ...(input.storagePath ? { storagePath: input.storagePath } : {}),
      ...(typeof input.durationSeconds === 'number' ? { durationSeconds: input.durationSeconds } : {}),
    })),
    ...(typeof expectedCostCredits === 'number' ? { expectedCostCredits } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readText(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
}

function readSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function readMedia(value: unknown): PresetMedia | null {
  if (!isRecord(value)) return null;
  const kind = value.kind === 'video' ? 'video' : value.kind === 'image' ? 'image' : null;
  const url = readText(value.url, 2048);
  if (!kind || !url) return null;
  return { kind, url, posterUrl: readText(value.posterUrl, 2048) };
}

function readBox(value: unknown): PresetBox | null {
  if (!isRecord(value) || !isPresetBoxKey(value.key) || !BOX_KINDS.has(value.kind as string)) return null;
  const label = readText(value.label, 80);
  if (!label) return null;
  return {
    key: value.key,
    kind: value.kind as PresetBoxKind,
    label,
    tip: readText(value.tip, 200),
    required: value.required !== false,
    minSeconds: readSeconds(value.minSeconds),
    maxSeconds: readSeconds(value.maxSeconds),
  };
}

function readPrice(value: unknown): PresetPrice | null {
  if (!isRecord(value)) return null;
  const credits = value.credits;
  if (typeof credits !== 'number' || !Number.isSafeInteger(credits) || credits < 0) return null;
  const followsLength = value.followsLength === true;
  return { credits, followsLength, sampleSeconds: followsLength ? readSeconds(value.sampleSeconds) : null };
}

/** A preset as a client reads it: anything malformed is left out, and a preset without boxes is none. */
export function readPresetSummary(value: unknown): PresetSummary | null {
  if (!isRecord(value) || !isPresetSlug(value.slug)) return null;
  const version = value.version;
  const name = readText(value.name, 80);
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1 || !name) return null;
  const outputKind = value.outputKind === 'image' ? 'image' : value.outputKind === 'video' ? 'video' : null;
  if (!outputKind) return null;
  const boxes = (Array.isArray(value.boxes) ? value.boxes : []).map(readBox).filter((box): box is PresetBox => box !== null);
  if (boxes.length === 0) return null;
  const demo = isRecord(value.demo) ? value.demo : {};
  return {
    slug: value.slug,
    version,
    name,
    tagline: readText(value.tagline, 160),
    description: readText(value.description, 2000),
    outputKind,
    aspectRatio: readText(value.aspectRatio, 16),
    demo: {
      before: (Array.isArray(demo.before) ? demo.before : []).map(readMedia).filter((media): media is PresetMedia => media !== null),
      after: readMedia(demo.after),
    },
    boxes,
    price: readPrice(value.price),
    staged: value.staged === true,
  };
}

/** `GET /api/presets` as a client reads it. */
export function readPresetList(value: unknown): PresetSummary[] {
  if (!isRecord(value) || !Array.isArray(value.presets)) return [];
  return value.presets.map(readPresetSummary).filter((preset): preset is PresetSummary => preset !== null);
}

const STATUS_PATHS: ReadonlySet<string> = new Set(['/api/generate-image', '/api/generate-video', '/api/generate']);

/** A start's answer as a client reads it, or null for anything else: never a status route it does not know. */
export function readPresetStartResponse(value: unknown): PresetStartResponse | null {
  if (!isRecord(value) || value.success !== true) return null;
  const { predictionId, generationId, status, cost, remainingCredits, statusPath, preset } = value;
  if (typeof predictionId !== 'string' || !predictionId) return null;
  if (status !== 'processing' && status !== 'waiting') return null;
  if (typeof cost !== 'number' || typeof remainingCredits !== 'number') return null;
  if (typeof statusPath !== 'string' || !STATUS_PATHS.has(statusPath)) return null;
  if (!isRecord(preset) || !isPresetSlug(preset.slug) || typeof preset.version !== 'number') return null;
  return {
    predictionId,
    generationId: typeof generationId === 'string' ? generationId : null,
    status,
    queued: value.queued === true,
    cost,
    remainingCredits,
    statusPath,
    preset: { slug: preset.slug, version: preset.version },
  };
}

/** `POST /api/presets/:slug/quote` as a client reads it, or null for anything else. */
export function readPresetQuote(value: unknown): PresetQuoteResponse | null {
  if (!isRecord(value)) return null;
  const { version, costCredits } = value;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return null;
  if (typeof costCredits !== 'number' || !Number.isSafeInteger(costCredits) || costCredits < 0) return null;
  return { version, costCredits };
}
