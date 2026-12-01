import type { SupabaseClient } from '@supabase/supabase-js';

import {
  PRESET_MEDIA_BUCKET,
  readPresetVersionRow,
  type PresetVersionRecord,
} from '@/lib/generation-preset-manifest';

/**
 * The one-tap templates' tables (`generation_presets`,
 * `generation_preset_versions`, migration 20261130190651), read with the
 * service role: clients hold no grant on them, and every route projects what
 * a page may see (`presetPublicSummary`).
 *
 * No `server-only` marker: the ops CLI reads and writes through this under tsx.
 */

export type PresetPlatform = 'web' | 'mobile';
export type PresetStatus = 'draft' | 'live' | 'disabled';

export interface PresetRow {
  id: string;
  slug: string;
  status: PresetStatus;
  live_version_id: string | null;
  available_web: boolean;
  available_mobile: boolean;
  sort_order: number;
  tester_user_ids: string[] | null;
  disabled_reason: string | null;
}

export const PRESET_ROW_COLUMNS =
  'id, slug, status, live_version_id, available_web, available_mobile, sort_order, tester_user_ids, disabled_reason';

/** Every column of a version, the hidden ones included: for the server's own use. */
export const PRESET_VERSION_COLUMNS =
  'id, preset_id, version, name, tagline, description, output_kind, boxes, demo, model_kind, model_id, settings, prompt, rules, manifest_hash, verified_catalog_revision, created_at';

/** A version the viewer may open, and whether it is a staged one shown to a tester. */
export interface PresetForViewer {
  preset: PresetRow;
  version: PresetVersionRecord;
  staged: boolean;
}

function availableOn(preset: PresetRow, platform: PresetPlatform): boolean {
  return platform === 'mobile' ? preset.available_mobile : preset.available_web;
}

function isLiveHere(preset: PresetRow, platform: PresetPlatform): boolean {
  return preset.status === 'live' && Boolean(preset.live_version_id) && availableOn(preset, platform);
}

export function isPresetTester(preset: Pick<PresetRow, 'tester_user_ids'>, userId: string | null): boolean {
  return Boolean(userId) && (preset.tester_user_ids ?? []).includes(userId as string);
}

export async function readPresetRow(client: SupabaseClient, slug: string): Promise<PresetRow | null> {
  const { data, error } = await client
    .from('generation_presets')
    .select(PRESET_ROW_COLUMNS)
    .eq('slug', slug)
    .maybeSingle();
  if (error) throw error;
  return (data as PresetRow | null) ?? null;
}

async function readVersion(
  client: SupabaseClient,
  preset: PresetRow,
  match: { id: string } | { version: number } | 'newest',
): Promise<PresetVersionRecord | null> {
  let query = client
    .from('generation_preset_versions')
    .select(PRESET_VERSION_COLUMNS)
    .eq('preset_id', preset.id);
  if (match === 'newest') {
    query = query.order('version', { ascending: false }).limit(1);
  } else if ('id' in match) {
    query = query.eq('id', match.id);
  } else {
    query = query.eq('version', match.version);
  }
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const record = readPresetVersionRow(data as Record<string, unknown>, preset.slug);
  if (!record) throw new Error(`The stored version of preset ${preset.slug} could not be read.`);
  return record;
}

/**
 * The version a viewer may open: the live one where the preset is live on
 * this platform, or for one of its testers a staged one (the version asked
 * for, else the newest). Null for everything else: a draft, a disabled
 * preset, one off this platform, or a version that is not the live one.
 */
export async function loadPresetForViewer(
  client: SupabaseClient,
  {
    slug,
    platform,
    userId,
    requestedVersion = null,
  }: {
    slug: string;
    platform: PresetPlatform;
    userId: string | null;
    requestedVersion?: number | null;
  },
): Promise<PresetForViewer | null> {
  const preset = await readPresetRow(client, slug);
  if (!preset) return null;
  const tester = isPresetTester(preset, userId);
  const live = isLiveHere(preset, platform);

  if (requestedVersion === null && live) {
    const version = await readVersion(client, preset, { id: preset.live_version_id as string });
    return version ? { preset, version, staged: false } : null;
  }
  if (!tester) {
    if (!live || requestedVersion === null) return null;
    const version = await readVersion(client, preset, { id: preset.live_version_id as string });
    // A page that drew another version reads the live one: the start compares the two.
    return version ? { preset, version, staged: false } : null;
  }
  const version = await readVersion(client, preset, requestedVersion === null ? 'newest' : { version: requestedVersion });
  if (!version) return null;
  return { preset, version, staged: !(live && version.id === preset.live_version_id) };
}

/** The presets live on a platform, in their order. */
export async function listLivePresetVersions(
  client: SupabaseClient,
  platform: PresetPlatform,
  limit = 50,
): Promise<PresetVersionRecord[]> {
  const { data, error } = await client
    .from('generation_presets')
    .select(PRESET_ROW_COLUMNS)
    .eq('status', 'live')
    .eq(platform === 'mobile' ? 'available_mobile' : 'available_web', true)
    .not('live_version_id', 'is', null)
    .order('sort_order', { ascending: true })
    .order('slug', { ascending: true })
    .limit(limit);
  if (error) throw error;
  const presets = (data ?? []) as PresetRow[];
  if (presets.length === 0) return [];

  const { data: versionData, error: versionError } = await client
    .from('generation_preset_versions')
    .select(PRESET_VERSION_COLUMNS)
    .in('id', presets.map((preset) => preset.live_version_id as string));
  if (versionError) throw versionError;
  const versions = new Map(((versionData ?? []) as Record<string, unknown>[]).map((row) => [row.id as string, row]));
  return presets.flatMap((preset) => {
    const row = versions.get(preset.live_version_id as string);
    const record = row ? readPresetVersionRow(row, preset.slug) : null;
    return record ? [record] : [];
  });
}

export type PresetCatalogReview = {
  reviewedCount: number;
  disabled: Array<{ slug: string; reason: string }>;
};

/**
 * After a catalog release is published or rolled back: each live template is
 * held to the release (`presetReleaseProblem`: its model left it, or its
 * version no longer validates where it is offered), and one that fails is
 * disabled with the reason, so no page offers a run every start would refuse.
 * A live version that no longer reads back is disabled too: no read serves it.
 */
export async function reviewLivePresetsForCatalog(
  client: SupabaseClient,
  problemFor: (version: PresetVersionRecord, preset: PresetRow) => string | null,
): Promise<PresetCatalogReview> {
  const { data, error } = await client
    .from('generation_presets')
    .select(PRESET_ROW_COLUMNS)
    .eq('status', 'live')
    .not('live_version_id', 'is', null);
  if (error) throw error;
  const presets = (data ?? []) as PresetRow[];
  const outcome: PresetCatalogReview = { reviewedCount: presets.length, disabled: [] };
  if (presets.length === 0) return outcome;

  const { data: versionData, error: versionError } = await client
    .from('generation_preset_versions')
    .select(PRESET_VERSION_COLUMNS)
    .in('id', presets.map((preset) => preset.live_version_id as string));
  if (versionError) throw versionError;
  const rows = new Map(((versionData ?? []) as Array<Record<string, unknown>>).map((row) => [row.id as string, row]));

  for (const preset of presets) {
    const row = rows.get(preset.live_version_id as string);
    const version = row ? readPresetVersionRow(row, preset.slug) : null;
    const reason = version ? problemFor(version, preset) : 'The live version no longer reads back.';
    if (!reason) continue;
    const { error: disableError } = await client
      .from('generation_presets')
      .update({ status: 'disabled', disabled_reason: reason.slice(0, 500) })
      .eq('id', preset.id)
      .eq('status', 'live');
    if (disableError) throw disableError;
    outcome.disabled.push({ slug: preset.slug, reason });
  }
  return outcome;
}

/** The public link of a demo file. */
export function presetPublicMediaUrl(client: SupabaseClient, path: string): string {
  return client.storage.from(PRESET_MEDIA_BUCKET).getPublicUrl(path).data.publicUrl;
}
