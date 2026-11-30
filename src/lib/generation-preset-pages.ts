import 'server-only';

import { cache } from 'react';

import { logBackendError } from '@/lib/backend-logger';
import { PresetRequestError } from '@/lib/generation-preset-run';
import { getPresetForRoute, listPresetsForRoute } from '@/lib/generation-preset-service';
import { createServiceClient } from '@/lib/server-helpers';
import { getServerAuthState } from '@/lib/supabase-server';
import { isPresetSlug, type PresetSummary } from '../../ugc-mobile/lib/preset-policy/preset-policy';

/**
 * The web's server reads of one-tap templates, for `/templates` and `/templates/<slug>`.
 *
 * A template a visitor may open is read with no session, as the page is drawn for everyone; only
 * when there is none is the session asked, for a tester's staged version. A read that fails is not
 * a missing template: the page goes on to the canvas template of that address, as it did before.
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

export const loadPresetPage = cache(async (slug: string, versionParam: string | null): Promise<PresetPageRead> => {
  if (!isPresetSlug(slug)) return { kind: 'none' };
  const requestedVersion = readVersion(versionParam ?? undefined);
  const client = createServiceClient();
  try {
    if (requestedVersion === null) {
      try {
        const { preset } = await getPresetForRoute({ client, slug, viewer: { platform: 'web', userId: null }, requestedVersion: null });
        return { kind: 'preset', preset };
      } catch (error) {
        if (!(error instanceof PresetRequestError) || error.status !== 404) throw error;
      }
    }
    const userId = (await getServerAuthState()).session?.user?.id ?? null;
    if (!userId) return { kind: 'none' };
    const { preset } = await getPresetForRoute({ client, slug, viewer: { platform: 'web', userId }, requestedVersion });
    return { kind: 'preset', preset };
  } catch (error) {
    if (error instanceof PresetRequestError && error.status === 404) return { kind: 'none' };
    logBackendError('template_page_preset_read_failed', { error });
    return { kind: 'unread' };
  }
});

/** The templates live on the web, for the catalog: none when the read fails, which the page says nothing of. */
export const loadLivePresets = cache(async (): Promise<PresetSummary[]> => {
  try {
    return (await listPresetsForRoute({ client: createServiceClient(), platform: 'web' })).presets;
  } catch (error) {
    logBackendError('templates_catalog_presets_read_failed', { error });
    return [];
  }
});
