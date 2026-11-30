import 'server-only';

import { cache } from 'react';

import { logBackendError } from '@/lib/backend-logger';
import { PresetRequestError } from '@/lib/generation-preset-run';
import { getPresetForRoute, listPresetsForRoute } from '@/lib/generation-preset-service';
import { readPresetRow } from '@/lib/generation-preset-store';
import { createServiceClient } from '@/lib/server-helpers';
import { getServerAuthState } from '@/lib/supabase-server';
import { isPresetSlug, type PresetSummary } from '../../ugc-mobile/lib/preset-policy/preset-policy';

/**
 * The web's server reads of one-tap templates, for `/templates` and `/templates/<slug>`.
 *
 * The preset's row is read first: an address no preset holds is a canvas template's, which pays
 * one small read and no session here. A template a visitor may open is then read with no session,
 * as the page is drawn for everyone; the session is asked only for a staged version, which only
 * its testers see. A read that fails is not a missing template (`unread`): the page never answers
 * 404 for it.
 */

export type PresetPageRead =
  | { kind: 'preset'; preset: PresetSummary }
  | { kind: 'none' }
  | { kind: 'unread' };

function readVersion(value: string | string[] | undefined): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  const version = Number(raw);
  return Number.isSafeInteger(version) && version >= 1 ? version : null;
}

function isMissing(error: unknown): boolean {
  return error instanceof PresetRequestError && error.status === 404;
}

export const loadPresetPage = cache(async (slug: string, versionParam: string | null): Promise<PresetPageRead> => {
  if (!isPresetSlug(slug)) return { kind: 'none' };
  const requestedVersion = readVersion(versionParam ?? undefined);
  const client = createServiceClient();
  const live = async () => (await getPresetForRoute({ client, slug, viewer: { platform: 'web', userId: null }, requestedVersion: null })).preset;
  try {
    if (!(await readPresetRow(client, slug))) return { kind: 'none' };
    if (requestedVersion === null) {
      try {
        return { kind: 'preset', preset: await live() };
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
    const userId = (await getServerAuthState()).session?.user?.id ?? null;
    if (userId) {
      const { preset } = await getPresetForRoute({ client, slug, viewer: { platform: 'web', userId }, requestedVersion });
      return { kind: 'preset', preset };
    }
    // Signed out at a tester's address (`?version=`): the live version, as everyone sees it, so a
    // shared test link, or one that outlived its test, still opens the template.
    if (requestedVersion !== null) return { kind: 'preset', preset: await live() };
    return { kind: 'none' };
  } catch (error) {
    if (isMissing(error)) return { kind: 'none' };
    logBackendError('template_page_preset_read_failed', { error });
    return { kind: 'unread' };
  }
});

/**
 * The templates live on the web, for the catalog, or null when the read failed: that says
 * nothing of the catalog, so the page stays indexable and lists what it has.
 */
export const loadLivePresets = cache(async (): Promise<PresetSummary[] | null> => {
  try {
    return (await listPresetsForRoute({ client: createServiceClient(), platform: 'web' })).presets;
  } catch (error) {
    logBackendError('templates_catalog_presets_read_failed', { error });
    return null;
  }
});
