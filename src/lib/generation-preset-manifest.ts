import { createHash } from 'node:crypto';

import { isPresetBoxKey, isPresetSlug, type PresetBoxKind } from '../../ugc-mobile/lib/preset-policy/preset-policy';

/**
 * A one-tap template as its author writes it (`npm run ops:presets`), and as
 * its staged version is stored (`generation_preset_versions`).
 *
 * The manifest names everything the server needs to run the template and
 * everything a page needs to draw it. Its prompt is hidden from people, so a
 * manifest is never committed: the repo is public. Authors keep theirs in the
 * non-git `UGC copy/presets/` folder; `config/generation-presets/example.json`
 * shows the shape with a placeholder prompt.
 *
 * No `server-only` marker: the ops CLI loads this under tsx.
 */

export type PresetModelKind = 'image' | 'video' | 'motion';
export type PresetSettingValue = string | number | boolean;

/** A box as the server keeps it: the public half, and the catalog slot and @handle it fills. */
export interface PresetManifestBox {
  key: string;
  kind: PresetBoxKind;
  /** The catalog input slot of the model the file goes into (`imageReferences`, `videoReferences`, …). */
  slot: string;
  /** The @handle the hidden prompt names the file by, for a slot that takes names. */
  handle: string | null;
  label: string;
  tip: string | null;
  required: boolean;
  /** A clip's typical length, for the price shown before the person's clip is measured. */
  sampleSeconds: number | null;
  /** Narrower bounds than the model's own, for this template. */
  minSeconds: number | null;
  maxSeconds: number | null;
}

/** How the run's settings follow the person's files. */
export interface PresetRules {
  /** The output lasts as long as this box's clip, within the lengths the model allows. */
  lengthFromBox: string | null;
}

export interface PresetManifestMedia {
  /** A local file, relative to the manifest, uploaded to `preset_media` at stage. */
  file: string;
  poster: string | null;
}

export interface PresetManifest {
  manifestVersion: 1;
  slug: string;
  name: string;
  tagline: string | null;
  description: string | null;
  output: 'image' | 'video';
  model: { kind: PresetModelKind; id: string };
  settings: Record<string, PresetSettingValue>;
  prompt: string;
  boxes: PresetManifestBox[];
  rules: PresetRules;
  demo: { before: PresetManifestMedia[]; after: PresetManifestMedia | null };
  availability: { web: boolean; mobile: boolean };
  sortOrder: number;
}

/** A stored demo file: its object in the public `preset_media` bucket. */
export interface PresetStoredMedia {
  kind: 'image' | 'video';
  path: string;
  posterPath: string | null;
}

export interface PresetStoredDemo {
  before: PresetStoredMedia[];
  after: PresetStoredMedia | null;
}

/** A staged version as the server reads it. */
export interface PresetVersionRecord {
  id: string;
  presetId: string;
  slug: string;
  version: number;
  name: string;
  tagline: string | null;
  description: string | null;
  outputKind: 'image' | 'video';
  boxes: PresetManifestBox[];
  demo: PresetStoredDemo;
  modelKind: PresetModelKind;
  modelId: string;
  settings: Record<string, PresetSettingValue>;
  prompt: string;
  rules: PresetRules;
}

export const PRESET_MEDIA_BUCKET = 'preset_media';
const MAX_BOXES = 8;
const HANDLE_PATTERN = /^@[a-z0-9_]+$/;
const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SETTING_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SLOT_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
// The kinds of box both clients draw. A track's box (`audio`) is in the shared reader for later
// clients, and a manifest may not ask for one until they draw it.
const BOX_KINDS = new Set(['image', 'video']);
const MODEL_KINDS = new Set(['image', 'video', 'motion']);

type Issues = string[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown, field: string, max: number, issues: Issues, required = true): string | null {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    if (required) issues.push(`${field} is required.`);
    return null;
  }
  if (typeof value !== 'string') {
    issues.push(`${field} must be text.`);
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length > max) issues.push(`${field} must be at most ${max} characters.`);
  return trimmed;
}

function seconds(value: unknown, field: string, issues: Issues): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 600) {
    issues.push(`${field} must be a number of seconds between 0 and 600.`);
    return null;
  }
  return value;
}

function readBoxes(value: unknown, issues: Issues): PresetManifestBox[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_BOXES) {
    issues.push(`boxes must list 1 to ${MAX_BOXES} boxes.`);
    return [];
  }
  const keys = new Set<string>();
  const handles = new Set<string>();
  return value.flatMap((raw, index): PresetManifestBox[] => {
    const field = `boxes[${index}]`;
    if (!isRecord(raw)) {
      issues.push(`${field} must be an object.`);
      return [];
    }
    if (!isPresetBoxKey(raw.key)) {
      issues.push(`${field}.key must be lower-case letters, digits or _, starting with a letter.`);
      return [];
    }
    if (keys.has(raw.key)) issues.push(`${field}.key "${raw.key}" is used twice.`);
    keys.add(raw.key);
    if (!BOX_KINDS.has(raw.kind as string)) issues.push(`${field}.kind must be image or video.`);
    if (typeof raw.slot !== 'string' || !SLOT_KEY_PATTERN.test(raw.slot)) issues.push(`${field}.slot must name a catalog input slot.`);
    let handle: string | null = null;
    if (raw.handle !== undefined && raw.handle !== null) {
      if (typeof raw.handle !== 'string' || !HANDLE_PATTERN.test(raw.handle)) {
        issues.push(`${field}.handle must look like @name (lower-case letters, digits, _).`);
      } else {
        if (handles.has(raw.handle)) issues.push(`${field}.handle ${raw.handle} is used twice.`);
        handles.add(raw.handle);
        handle = raw.handle;
      }
    }
    const minSeconds = seconds(raw.minSeconds, `${field}.minSeconds`, issues);
    const maxSeconds = seconds(raw.maxSeconds, `${field}.maxSeconds`, issues);
    if (minSeconds !== null && maxSeconds !== null && minSeconds > maxSeconds) {
      issues.push(`${field}.minSeconds must not exceed maxSeconds.`);
    }
    // Every box is required for now (#988's review): an optional one needs both clients to price and
    // draw an empty box, and the quote to price it absent, which no template has asked for yet.
    if (raw.required !== undefined && raw.required !== true) issues.push(`${field}.required must be true: every box is required for now.`);
    return [{
      key: raw.key,
      kind: raw.kind as PresetBoxKind,
      slot: String(raw.slot ?? ''),
      handle,
      label: text(raw.label, `${field}.label`, 80, issues) ?? '',
      tip: text(raw.tip, `${field}.tip`, 200, issues, false),
      required: true,
      sampleSeconds: seconds(raw.sampleSeconds, `${field}.sampleSeconds`, issues),
      minSeconds,
      maxSeconds,
    }];
  });
}

function readSettings(value: unknown, issues: Issues): Record<string, PresetSettingValue> {
  if (value === undefined) return {};
  if (!isRecord(value)) {
    issues.push('settings must be an object.');
    return {};
  }
  const settings: Record<string, PresetSettingValue> = {};
  for (const [key, setting] of Object.entries(value)) {
    if (!SETTING_KEY_PATTERN.test(key)) issues.push(`settings.${key} is not a setting name.`);
    if (typeof setting === 'string' || typeof setting === 'boolean' || (typeof setting === 'number' && Number.isFinite(setting))) {
      settings[key] = setting;
    } else {
      issues.push(`settings.${key} must be text, a number or true/false.`);
    }
  }
  return settings;
}

function readMedia(value: unknown, field: string, issues: Issues): PresetManifestMedia | null {
  if (!isRecord(value)) {
    issues.push(`${field} must be an object with a file.`);
    return null;
  }
  const file = text(value.file, `${field}.file`, 512, issues);
  const poster = text(value.poster, `${field}.poster`, 512, issues, false);
  return file ? { file, poster } : null;
}

/** Reads a manifest as written, or lists everything wrong with it. */
export function parsePresetManifest(value: unknown): { manifest: PresetManifest; issues: [] } | { manifest: null; issues: string[] } {
  const issues: Issues = [];
  if (!isRecord(value)) return { manifest: null, issues: ['The manifest must be a JSON object.'] };
  if (value.manifestVersion !== 1) issues.push('manifestVersion must be 1.');
  if (!isPresetSlug(value.slug)) issues.push('slug must be 3 to 64 lower-case letters, digits and single hyphens.');
  const name = text(value.name, 'name', 80, issues);
  const tagline = text(value.tagline, 'tagline', 160, issues, false);
  const description = text(value.description, 'description', 2000, issues, false);
  const settings = readSettings(value.settings, issues);
  const output = value.output === 'image' || value.output === 'video' ? value.output : null;
  if (!output) issues.push('output must be image or video.');
  const model = isRecord(value.model) ? value.model : {};
  if (!MODEL_KINDS.has(model.kind as string)) issues.push('model.kind must be image, video or motion.');
  if (typeof model.id !== 'string' || !MODEL_ID_PATTERN.test(model.id)) issues.push('model.id must be a catalog model id.');
  const prompt = text(value.prompt, 'prompt', 5000, issues);
  const boxes = readBoxes(value.boxes, issues);
  const rules = isRecord(value.rules) ? value.rules : {};
  const lengthFromBox = rules.lengthFromBox === undefined || rules.lengthFromBox === null ? null : rules.lengthFromBox;
  if (lengthFromBox !== null) {
    const box = boxes.find((candidate) => candidate.key === lengthFromBox);
    if (!box || box.kind === 'image') issues.push('rules.lengthFromBox must name a video or audio box.');
  }
  const demo = isRecord(value.demo) ? value.demo : {};
  const before = Array.isArray(demo.before)
    ? demo.before.map((media, index) => readMedia(media, `demo.before[${index}]`, issues)).filter((media): media is PresetManifestMedia => media !== null)
    : [];
  if (before.length > 4) issues.push('demo.before lists at most 4 files.');
  const after = demo.after === undefined || demo.after === null ? null : readMedia(demo.after, 'demo.after', issues);
  const availability = isRecord(value.availability) ? value.availability : {};
  const sortOrder = value.sortOrder === undefined ? 0 : value.sortOrder;
  if (typeof sortOrder !== 'number' || !Number.isSafeInteger(sortOrder)) issues.push('sortOrder must be a whole number.');

  if (issues.length > 0) return { manifest: null, issues };
  return {
    manifest: {
      manifestVersion: 1,
      slug: value.slug as string,
      name: name!,
      tagline,
      description,
      output: output!,
      model: { kind: model.kind as PresetModelKind, id: model.id as string },
      settings,
      prompt: prompt!,
      boxes,
      rules: { lengthFromBox: lengthFromBox as string | null },
      demo: { before, after },
      availability: { web: availability.web !== false, mobile: availability.mobile === true },
      sortOrder: sortOrder as number,
    },
    issues: [],
  };
}

/** A canonical JSON of the manifest: keys sorted at every depth. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
}

/** The manifest's hash, which the staged version records: equal manifests stage nothing new. */
export function presetManifestHash(manifest: PresetManifest): string {
  return createHash('sha256').update(JSON.stringify(canonical(manifest))).digest('hex');
}

function readStoredMedia(value: unknown): PresetStoredMedia | null {
  if (!isRecord(value)) return null;
  const kind = value.kind === 'video' ? 'video' : value.kind === 'image' ? 'image' : null;
  if (!kind || typeof value.path !== 'string' || !value.path) return null;
  return { kind, path: value.path, posterPath: typeof value.posterPath === 'string' && value.posterPath ? value.posterPath : null };
}

/** A stored version's row as the server reads it; null for a row that does not hold together. */
export function readPresetVersionRow(row: Record<string, unknown>, slug: string): PresetVersionRecord | null {
  const issues: Issues = [];
  const boxes = readBoxes(row.boxes, issues);
  const settings = readSettings(row.settings, issues);
  const rules = isRecord(row.rules) ? row.rules : {};
  const demo = isRecord(row.demo) ? row.demo : {};
  if (issues.length > 0) return null;
  if (typeof row.id !== 'string' || typeof row.preset_id !== 'string' || typeof row.version !== 'number') return null;
  if (typeof row.name !== 'string' || typeof row.prompt !== 'string' || typeof row.model_id !== 'string') return null;
  if (!MODEL_KINDS.has(row.model_kind as string)) return null;
  if (row.output_kind !== 'image' && row.output_kind !== 'video') return null;
  return {
    id: row.id,
    presetId: row.preset_id,
    slug,
    version: row.version,
    name: row.name,
    tagline: typeof row.tagline === 'string' ? row.tagline : null,
    description: typeof row.description === 'string' ? row.description : null,
    outputKind: row.output_kind,
    boxes,
    demo: {
      before: (Array.isArray(demo.before) ? demo.before : []).map(readStoredMedia).filter((media): media is PresetStoredMedia => media !== null),
      after: readStoredMedia(demo.after),
    },
    modelKind: row.model_kind as PresetModelKind,
    modelId: row.model_id,
    settings,
    prompt: row.prompt,
    rules: { lengthFromBox: typeof rules.lengthFromBox === 'string' ? rules.lengthFromBox : null },
  };
}
