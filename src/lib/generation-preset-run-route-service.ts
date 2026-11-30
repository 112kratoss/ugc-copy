import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { CatalogError } from '@/lib/generation-model-catalog';
import { PresetRequestError } from '@/lib/generation-preset-run';
import { withGenerationPresetVersion } from '@/lib/generation-preset-scope';
import {
  preparePresetStart,
  presetPlatformForRequest,
  replayPresetStart,
  type PresetServiceDependencies,
} from '@/lib/generation-preset-service';
import {
  GenerationStartIdempotencyError,
  getGenerationStartIdempotencyKey,
} from '@/lib/generation-start-idempotency';
import { getVerifiedAuthUserResult } from '@/lib/server-auth-user';
import {
  postUnifiedGenerationForRoute,
  type UnifiedGenerationRouteInput,
  type UnifiedGenerationRouteResult,
} from '@/lib/unified-generation-route-service';
import {
  INVALID_PRESET_INPUTS_CODE,
  isPresetSlug,
  PRESET_NOT_FOUND_CODE,
} from '../../ugc-mobile/lib/preset-policy/preset-policy';

/**
 * `POST /api/presets/:slug/runs`: a one-tap template's run. The server builds
 * the creators' start body from the preset and the person's files, and hands
 * it to the creators' own start (`postUnifiedGenerationForRoute`) inside the
 * preset's scope (`generation-preset-scope.ts`). So the run is priced with the
 * clip's measured length, queued at Kie's limits, held and refunded, imported,
 * kept in Studio and announced exactly as a creator's, under the same prompt
 * and sexual-content gates, and its row records the version and never the
 * template's prompt. The answer is the creators' start answer with the preset
 * it ran and the status route a page follows it on (`statusPath`).
 */

type PresetRunRouteDependencies = {
  preparePresetStart?: typeof preparePresetStart;
  replayPresetStart?: typeof replayPresetStart;
  postUnifiedGenerationForRoute?: typeof postUnifiedGenerationForRoute;
  service?: PresetServiceDependencies;
};

function refused(status: number, body: Record<string, unknown>): UnifiedGenerationRouteResult {
  return { ok: false, status, body };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * A refusal of the creators' start as a template's page reads it: the measured
 * lengths of `REFERENCE_DURATION_CHANGED` name the page's boxes, not the
 * server-built run's slots and indexes.
 */
function presetRefusalBody(body: Record<string, unknown>, inputBoxes: readonly string[]): Record<string, unknown> {
  if (body.code !== 'REFERENCE_DURATION_CHANGED' || !Array.isArray(body.inputs)) return body;
  const inputs = body.inputs.flatMap((input: unknown) => {
    if (!isRecord(input) || typeof input.index !== 'number' || typeof input.durationSeconds !== 'number') return [];
    const box = inputBoxes[input.index];
    return box ? [{ box, durationSeconds: input.durationSeconds }] : [];
  });
  return { ...body, inputs };
}

/**
 * The start's operation, which the route hands to the creators' route wrapper
 * (`postGenerationRouteResponse`): `src/app/api/presets/[slug]/runs/route.ts`.
 */
export async function startPresetRunForRoute(
  input: UnifiedGenerationRouteInput,
  slug: string,
  dependencies: PresetRunRouteDependencies = {},
): Promise<UnifiedGenerationRouteResult> {
  if (!isPresetSlug(slug)) return refused(404, { code: PRESET_NOT_FOUND_CODE, error: 'This template is not available.' });

  const { data: { user }, error: authError } = await getVerifiedAuthUserResult(input.createUserSupabase() as SupabaseClient);
  if (authError || !user) {
    return refused(401, { code: 'UNAUTHORIZED', error: 'Unauthorized: Please log in to generate media.' });
  }

  let body: unknown;
  try {
    body = input.readRequestBody ? await input.readRequestBody() : await input.request.json();
  } catch {
    return refused(422, { code: INVALID_PRESET_INPUTS_CODE, error: 'The request body must be JSON.' });
  }

  try {
    // A run this account already started under this key answers first, before the template, the
    // catalog or the rate limit is read again: whatever changed since, a Check again finds it.
    // A missing or malformed key is the start's own refusal, below.
    let startKey: string | null = null;
    try {
      startKey = getGenerationStartIdempotencyKey(input.request, isRecord(body) ? body : {});
    } catch {
      startKey = null;
    }
    if (startKey) {
      const replayed = await (dependencies.replayPresetStart ?? replayPresetStart)(input.createAdminSupabase() as SupabaseClient, {
        userId: user.id,
        idempotencyKey: startKey,
      });
      if (replayed) return { ok: true, body: replayed };
    }

    const prepared = await (dependencies.preparePresetStart ?? preparePresetStart)({
      client: input.createAdminSupabase() as SupabaseClient,
      slug,
      viewer: { platform: presetPlatformForRequest(input.request), userId: user.id },
      body,
      dependencies: dependencies.service,
    });
    // A key a client sends in the body rather than the header goes on with the run.
    const idempotencyKey = isRecord(body) && typeof body.idempotencyKey === 'string' ? body.idempotencyKey : null;
    const startBody = idempotencyKey ? { ...prepared.startBody, idempotencyKey } : prepared.startBody;
    const result = await withGenerationPresetVersion(prepared.presetVersionId, () => (
      (dependencies.postUnifiedGenerationForRoute ?? postUnifiedGenerationForRoute)({
        ...input,
        readRequestBody: async () => startBody,
      })
    ));
    if (!result.ok) return { ...result, body: presetRefusalBody(result.body, prepared.inputBoxes) };
    // The creators' answer names the run's model and catalog revision; a template's never does.
    const answer: Record<string, unknown> = { ...result.body };
    delete answer.modelId;
    delete answer.catalogRevision;
    return { ok: true, body: { ...answer, preset: { slug, version: prepared.version }, statusPath: prepared.statusPath } };
  } catch (error) {
    if (error instanceof PresetRequestError) {
      return refused(error.status, {
        code: error.code,
        error: error.message,
        ...(Object.keys(error.fieldErrors).length > 0 ? { fieldErrors: error.fieldErrors } : {}),
      });
    }
    if (error instanceof CatalogError) {
      return refused(error.status, { code: error.code, error: error.message, fieldErrors: error.fieldErrors });
    }
    if (error instanceof GenerationStartIdempotencyError) {
      return refused(error.status, { code: error.code, error: error.message });
    }
    logBackendError('generation_preset_start_failed', { slug, error });
    return refused(500, { code: 'GENERATION_START_FAILED', error: 'Failed to start generation.' });
  }
}
