import {
  CatalogError,
  quoteGenerationModel,
  type CatalogPlatform,
  type GenerationModelCatalog,
} from '@/lib/generation-model-catalog';
import type { GenerationModelOperationalConfig } from '@/lib/generation-model-runtime';
import type { PresetManifest, PresetVersionRecord } from '@/lib/generation-preset-manifest';
import { getGenerationPromptSafetyViolation } from '@/lib/generation-prompt-safety';
import {
  presetBoxSlot,
  presetAllowedLengths,
  presetSamplePriceWith,
  PresetRequestError,
  type PresetRunRequest,
} from '@/lib/generation-preset-run';
import { catalogRunQuoteInput } from '../../ugc-mobile/lib/model-catalog/protocol';
import { promptLimitViolation } from '../../ugc-mobile/lib/model-catalog/provider-prompt-limits';
import type { PresetPrice } from '../../ugc-mobile/lib/preset-policy/preset-policy';

/**
 * A one-tap template's manifest held to a catalog before it is staged
 * (`npm run ops:presets -- validate|stage`): its model offered on every
 * platform it names, each box on a slot of that model that takes its kind, the
 * hidden prompt within the model's prompt limit and clear of the prompt gate,
 * and a sample run that the catalog quotes, priced the way the routes price it.
 *
 * No `server-only` marker: the ops CLI runs this under tsx, against the live
 * release it reads with the service role, or the code catalog without one.
 */

export type PresetValidationCatalog = {
  catalog: GenerationModelCatalog;
  operations: Map<string, GenerationModelOperationalConfig>;
};

export type PresetValidationResult = {
  issues: string[];
  prices: Partial<Record<CatalogPlatform, PresetPrice>>;
};

/** A manifest as the version it would stage, for the run builder. */
export function presetVersionFromManifest(
  manifest: PresetManifest,
  identity: Pick<PresetVersionRecord, 'id' | 'presetId' | 'version'> = { id: 'manifest', presetId: 'manifest', version: 1 },
): PresetVersionRecord {
  return {
    ...identity,
    slug: manifest.slug,
    name: manifest.name,
    tagline: manifest.tagline,
    description: manifest.description,
    outputKind: manifest.output,
    boxes: manifest.boxes,
    demo: { before: [], after: null },
    modelKind: manifest.model.kind,
    modelId: manifest.model.id,
    settings: manifest.settings,
    prompt: manifest.prompt,
    rules: manifest.rules,
  };
}

function quote(snapshot: PresetValidationCatalog, run: PresetRunRequest): number {
  return quoteGenerationModel(catalogRunQuoteInput(run), {
    catalog: snapshot.catalog,
    operations: snapshot.operations,
  }).costCredits;
}

function describeRefusal(error: unknown): string {
  if (error instanceof PresetRequestError || error instanceof CatalogError) {
    const fields = Object.entries(error.fieldErrors ?? {}).map(([field, message]) => `${field}: ${message}`);
    return [error.message, ...fields].join(' ');
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Everything wrong with a version against each platform's catalog, and the
 * price it would show there: a manifest before it is staged, and a stored
 * version before it is published or enabled, or after a catalog release.
 */
export function validatePresetVersion(
  version: PresetVersionRecord,
  platforms: readonly CatalogPlatform[],
  catalogs: Partial<Record<CatalogPlatform, PresetValidationCatalog>>,
): PresetValidationResult {
  const issues: string[] = [];
  const prices: Partial<Record<CatalogPlatform, PresetPrice>> = {};

  const promptCategory = getGenerationPromptSafetyViolation([version.prompt]);
  if (promptCategory) issues.push(`The prompt is refused by the prompt gate (${promptCategory}).`);
  if (platforms.length === 0) issues.push('availability names no platform.');

  for (const platform of platforms) {
    const snapshot = catalogs[platform];
    if (!snapshot) {
      issues.push(`No ${platform} catalog to check against.`);
      continue;
    }
    const descriptor = snapshot.catalog.models.find((model) => model.id === version.modelId && model.kind === version.modelKind);
    if (!descriptor) {
      issues.push(`The ${platform} catalog (${snapshot.catalog.revision}) does not offer ${version.modelKind} model ${version.modelId}.`);
      continue;
    }
    const lengthLimit = promptLimitViolation(version.modelId, descriptor.displayName, {
      prompt: version.prompt,
      hasReferenceImages: version.boxes.some((box) => box.kind === 'image'),
    });
    if (lengthLimit) issues.push(`${platform}: ${lengthLimit}`);

    let boxesFit = true;
    for (const box of version.boxes) {
      const slot = presetBoxSlot(descriptor, box);
      if (!slot) {
        issues.push(`${platform}: box ${box.key} names slot ${box.slot}, which ${version.modelId} does not have.`);
        boxesFit = false;
        continue;
      }
      if (slot.kind !== box.kind) {
        issues.push(`${platform}: box ${box.key} is ${box.kind}, but slot ${box.slot} takes ${slot.kind}.`);
        boxesFit = false;
      }
      if (box.handle && !slot.supportsNaming) {
        issues.push(`${platform}: slot ${box.slot} takes no @handle, so box ${box.key} cannot have ${box.handle}.`);
        boxesFit = false;
      }
    }
    if (version.rules.lengthFromBox && version.modelKind !== 'motion' && presetAllowedLengths(descriptor).length === 0) {
      issues.push(`${platform}: rules.lengthFromBox needs a model whose output length is a setting.`);
      boxesFit = false;
    }
    if (!boxesFit) continue;

    try {
      prices[platform] = presetSamplePriceWith(version, descriptor, snapshot.catalog.revision, (run) => quote(snapshot, run));
    } catch (error) {
      issues.push(`${platform}: the sample run does not quote: ${describeRefusal(error)}`);
    }
  }
  return { issues, prices };
}

/** Everything wrong with a manifest against each named platform's catalog, and the price it would show there. */
export function validatePresetManifest(
  manifest: PresetManifest,
  catalogs: Partial<Record<CatalogPlatform, PresetValidationCatalog>>,
): PresetValidationResult {
  const platforms = (['web', 'mobile'] as const).filter((platform) => manifest.availability[platform]);
  return validatePresetVersion(presetVersionFromManifest(manifest), platforms, catalogs);
}

/** A catalog release as a live template is held to: its revision, its `kind:modelId` pairs, each platform's catalog. */
export type PresetReleaseCheck = {
  revision: string;
  models: ReadonlySet<string>;
  catalogs: Partial<Record<CatalogPlatform, PresetValidationCatalog>>;
};

/**
 * Why a live template must stop after a catalog release, or null. Its model
 * left the release; or, on a platform it is offered on where the release still
 * offers its model, the version no longer holds (a setting value or slot it
 * uses went, its sample run no longer quotes), so every start there would be
 * refused. A model the release keeps but no longer offers on a platform needs
 * nothing: the reads leave the template out there.
 */
export function presetReleaseProblem(
  version: PresetVersionRecord,
  availability: { web: boolean; mobile: boolean },
  release: PresetReleaseCheck,
): string | null {
  const model = `${version.modelKind}:${version.modelId}`;
  if (!release.models.has(model)) return `Model ${model} left catalog release ${release.revision}.`;
  const offered = (['web', 'mobile'] as const).filter((platform) => availability[platform]
    && release.catalogs[platform]?.catalog.models.some((entry) => entry.id === version.modelId && entry.kind === version.modelKind));
  if (offered.length === 0) return null;
  const { issues } = validatePresetVersion(version, offered, release.catalogs);
  return issues.length > 0 ? `Catalog release ${release.revision}: ${issues.join(' ')}`.slice(0, 500) : null;
}
