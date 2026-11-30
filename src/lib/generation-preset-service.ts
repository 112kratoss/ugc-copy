import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import {
  quoteGenerationModel,
  type CatalogPlatform,
  type GenerationModelDescriptor,
} from '@/lib/generation-model-catalog';
import {
  loadPublishedGenerationModelCatalog,
  type PublishedGenerationModelCatalogSnapshot,
} from '@/lib/generation-model-catalog-store';
import type { PresetVersionRecord } from '@/lib/generation-preset-manifest';
import {
  buildPresetRunRequest,
  presetPublicSummary,
  presetSampleInputs,
  presetSamplePriceWith,
  presetStartRequestBody,
  PresetRequestError,
  readPresetRunBody,
  type PresetRunRequest,
} from '@/lib/generation-preset-run';
import {
  listLivePresetVersions,
  loadPresetForViewer,
  presetPublicMediaUrl,
  type PresetForViewer,
} from '@/lib/generation-preset-store';
import {
  buildUnifiedGenerationQuoteInputForCatalog,
  loadUnifiedGenerationCatalog,
} from '@/lib/unified-generation-start-service';
import {
  PRESET_CHANGED_CODE,
  PRESET_NOT_FOUND_CODE,
  type PresetListResponse,
  type PresetPrice,
  type PresetQuoteResponse,
  type PresetResponse,
} from '../../ugc-mobile/lib/preset-policy/preset-policy';

/**
 * The one-tap templates' reads, quote and start preparation
 * (docs/plans/one-tap-templates-plan-2026-11-30.md). A preset is priced with
 * the live catalog by the start's own quote, so a release that changes a
 * model's price changes every template on it at once, and the price a page
 * shows is the one the start charges, or refuses.
 */

export type PresetViewer = {
  platform: CatalogPlatform;
  /** The verified caller, a guest included; null for a visitor with no token. */
  userId: string | null;
};

export type PresetServiceDependencies = {
  loadCatalog?: typeof loadPublishedGenerationModelCatalog;
  quoteModel?: typeof quoteGenerationModel;
};

/**
 * Where a page follows a preset's run (`?id=` the start's `predictionId`): the creators' own status
 * routes, one per kind, which take a queued run's handle too (`generation-run-handle.ts`).
 */
export const PRESET_STATUS_PATHS: Record<PresetVersionRecord['modelKind'], string> = {
  image: '/api/generate-image',
  video: '/api/generate-video',
  motion: '/api/generate',
};

/** The request header both apps send on every call; the website sends none. */
export function presetPlatformForRequest(request: Request): CatalogPlatform {
  return request.headers.get('x-magicbooklet-client') === 'mobile' ? 'mobile' : 'web';
}

function notFound(): PresetRequestError {
  return new PresetRequestError('This template is not available.', 404, PRESET_NOT_FOUND_CODE);
}

function descriptorFor(
  snapshot: PublishedGenerationModelCatalogSnapshot,
  version: Pick<PresetVersionRecord, 'modelId' | 'modelKind'>,
): GenerationModelDescriptor | null {
  return snapshot.catalog.models.find((model) => model.id === version.modelId && model.kind === version.modelKind) ?? null;
}

function quoteRun(
  snapshot: PublishedGenerationModelCatalogSnapshot,
  run: PresetRunRequest,
  quoteModel: typeof quoteGenerationModel,
): number {
  return quoteModel(buildUnifiedGenerationQuoteInputForCatalog(run, snapshot), {
    catalog: snapshot.catalog,
    operations: snapshot.operations,
  }).costCredits;
}

/** The price before the person's files are measured, or null when the sample run does not quote. */
export function presetSamplePrice(
  snapshot: PublishedGenerationModelCatalogSnapshot,
  version: PresetVersionRecord,
  descriptor: GenerationModelDescriptor,
  quoteModel: typeof quoteGenerationModel = quoteGenerationModel,
): PresetPrice | null {
  try {
    return presetSamplePriceWith(version, descriptor, snapshot.catalog.revision, (run) => quoteRun(snapshot, run, quoteModel));
  } catch (error) {
    // A preset its model's release no longer quotes shows no price and no Generate, and a catalog
    // publish disables it (`reviewLivePresetsForCatalog`, which quotes each live preset's sample run).
    logBackendError('generation_preset_sample_quote_failed', { slug: version.slug, version: version.version, error });
    return null;
  }
}

async function catalogFor(platform: CatalogPlatform, dependencies: PresetServiceDependencies) {
  return loadUnifiedGenerationCatalog(dependencies.loadCatalog ?? loadPublishedGenerationModelCatalog, platform);
}

function summaryOf(
  client: SupabaseClient,
  snapshot: PublishedGenerationModelCatalogSnapshot,
  version: PresetVersionRecord,
  staged: boolean,
  quoteModel: typeof quoteGenerationModel,
) {
  const descriptor = descriptorFor(snapshot, version);
  return presetPublicSummary(version, {
    descriptor,
    price: descriptor ? presetSamplePrice(snapshot, version, descriptor, quoteModel) : null,
    publicMediaUrl: (path) => presetPublicMediaUrl(client, path),
    staged,
  });
}

/** `GET /api/presets`: the templates live on the caller's platform, whose model that platform's catalog offers. */
export async function listPresetsForRoute({
  client,
  platform,
  dependencies = {},
}: {
  client: SupabaseClient;
  platform: CatalogPlatform;
  dependencies?: PresetServiceDependencies;
}): Promise<PresetListResponse> {
  const versions = await listLivePresetVersions(client, platform);
  if (versions.length === 0) return { presets: [] };
  const snapshot = await catalogFor(platform, dependencies);
  const quoteModel = dependencies.quoteModel ?? quoteGenerationModel;
  return {
    presets: versions
      .filter((version) => descriptorFor(snapshot, version) !== null)
      .map((version) => summaryOf(client, snapshot, version, false, quoteModel)),
  };
}

/** `GET /api/presets/:slug`: the template the viewer may open, or `PRESET_NOT_FOUND`. */
export async function getPresetForRoute({
  client,
  slug,
  viewer,
  requestedVersion,
  dependencies = {},
}: {
  client: SupabaseClient;
  slug: string;
  viewer: PresetViewer;
  requestedVersion: number | null;
  dependencies?: PresetServiceDependencies;
}): Promise<PresetResponse> {
  const found = await loadPresetForViewer(client, { slug, platform: viewer.platform, userId: viewer.userId, requestedVersion });
  if (!found) throw notFound();
  const snapshot = await catalogFor(viewer.platform, dependencies);
  if (!descriptorFor(snapshot, found.version) && !found.staged) throw notFound();
  return { preset: summaryOf(client, snapshot, found.version, found.staged, dependencies.quoteModel ?? quoteGenerationModel) };
}

async function presetForRun(
  client: SupabaseClient,
  slug: string,
  viewer: PresetViewer,
  version: number,
): Promise<PresetForViewer> {
  const found = await loadPresetForViewer(client, { slug, platform: viewer.platform, userId: viewer.userId, requestedVersion: version });
  if (!found) throw notFound();
  if (found.version.version !== version) {
    throw new PresetRequestError('This template was just updated. Check it again, then generate.', 409, PRESET_CHANGED_CODE);
  }
  return found;
}

function runFor(
  snapshot: PublishedGenerationModelCatalogSnapshot,
  found: PresetForViewer,
  inputs: Parameters<typeof buildPresetRunRequest>[1],
): PresetRunRequest {
  const descriptor = descriptorFor(snapshot, found.version);
  if (!descriptor) throw notFound();
  return buildPresetRunRequest(found.version, inputs, { descriptor, catalogRevision: snapshot.catalog.revision });
}

/** `POST /api/presets/:slug/quote`: the price of a run with these clip lengths. */
export async function quotePresetForRoute({
  client,
  slug,
  viewer,
  body,
  dependencies = {},
}: {
  client: SupabaseClient;
  slug: string;
  viewer: PresetViewer;
  body: unknown;
  dependencies?: PresetServiceDependencies;
}): Promise<PresetQuoteResponse> {
  const parsed = readPresetRunBody(body, { forStart: false });
  const found = await presetForRun(client, slug, viewer, parsed.version);
  const snapshot = await catalogFor(viewer.platform, dependencies);
  const descriptor = descriptorFor(snapshot, found.version);
  if (!descriptor) throw notFound();
  // A page asks once its clip is measured, naming what it has: a required box it does not name yet
  // is priced as the sample run's (a picture, or a clip of the sample length), as the price before
  // it was, since the start will need it. A box that is not required and not named is priced empty,
  // as the start runs it (every box is required for now: `parsePresetManifest`).
  const named = new Set(parsed.inputs.map((input) => input.box));
  const required = new Set(found.version.boxes.filter((box) => box.required).map((box) => box.key));
  const inputs = [
    ...parsed.inputs,
    ...presetSampleInputs(found.version, descriptor).inputs.filter((input) => !named.has(input.box) && required.has(input.box)),
  ];
  const run = runFor(snapshot, found, inputs);
  return { version: found.version.version, costCredits: quoteRun(snapshot, run, dependencies.quoteModel ?? quoteGenerationModel) };
}

/**
 * A start's preset half: the version to record and the creators' start body
 * the server built for it. The start itself (`postUnifiedGenerationForRoute`)
 * prices, holds and submits it like any creator's run.
 */
export async function preparePresetStart({
  client,
  slug,
  viewer,
  body,
  dependencies = {},
}: {
  client: SupabaseClient;
  slug: string;
  viewer: PresetViewer & { userId: string };
  body: unknown;
  dependencies?: PresetServiceDependencies;
}): Promise<{
  presetVersionId: string;
  version: number;
  statusPath: string;
  startBody: Record<string, unknown>;
  /** The box each of the start body's inputs came from, by index: a refusal names a box, never a slot. */
  inputBoxes: string[];
}> {
  const parsed = readPresetRunBody(body, { forStart: true });
  const found = await presetForRun(client, slug, viewer, parsed.version);
  const snapshot = await catalogFor(viewer.platform, dependencies);
  const run = runFor(snapshot, found, parsed.inputs);
  const named = new Set(parsed.inputs.map((input) => input.box));
  return {
    presetVersionId: found.version.id,
    version: found.version.version,
    statusPath: PRESET_STATUS_PATHS[found.version.modelKind],
    startBody: presetStartRequestBody(run, parsed.expectedCostCredits),
    // `buildPresetRunRequest` puts each named box's file on the run in the version's box order.
    inputBoxes: found.version.boxes.filter((box) => named.has(box.key)).map((box) => box.key),
  };
}
