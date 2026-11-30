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
  buildPresetRunRequest,
  presetBoxSlot,
  presetAllowedLengths,
  presetPriceFromSamples,
  presetSampleInputs,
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

/** Everything wrong with a manifest against each named platform's catalog, and the price it would show there. */
export function validatePresetManifest(
  manifest: PresetManifest,
  catalogs: Partial<Record<CatalogPlatform, PresetValidationCatalog>>,
): PresetValidationResult {
  const issues: string[] = [];
  const prices: Partial<Record<CatalogPlatform, PresetPrice>> = {};
  const version = presetVersionFromManifest(manifest);

  const promptCategory = getGenerationPromptSafetyViolation([manifest.prompt]);
  if (promptCategory) issues.push(`The prompt is refused by the prompt gate (${promptCategory}).`);

  const platforms = (['web', 'mobile'] as const).filter((platform) => manifest.availability[platform]);
  if (platforms.length === 0) issues.push('availability names no platform.');

  for (const platform of platforms) {
    const snapshot = catalogs[platform];
    if (!snapshot) {
      issues.push(`No ${platform} catalog to check against.`);
      continue;
    }
    const descriptor = snapshot.catalog.models.find((model) => model.id === manifest.model.id && model.kind === manifest.model.kind);
    if (!descriptor) {
      issues.push(`The ${platform} catalog (${snapshot.catalog.revision}) does not offer ${manifest.model.kind} model ${manifest.model.id}.`);
      continue;
    }
    const lengthLimit = promptLimitViolation(manifest.model.id, descriptor.displayName, {
      prompt: manifest.prompt,
      hasReferenceImages: manifest.boxes.some((box) => box.kind === 'image'),
    });
    if (lengthLimit) issues.push(`${platform}: ${lengthLimit}`);

    let boxesFit = true;
    for (const box of manifest.boxes) {
      const slot = presetBoxSlot(descriptor, box);
      if (!slot) {
        issues.push(`${platform}: box ${box.key} names slot ${box.slot}, which ${manifest.model.id} does not have.`);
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
    if (manifest.rules.lengthFromBox && manifest.model.kind !== 'motion' && presetAllowedLengths(descriptor).length === 0) {
      issues.push(`${platform}: rules.lengthFromBox needs a model whose output length is a setting.`);
      boxesFit = false;
    }
    if (!boxesFit) continue;

    try {
      const options = { descriptor, catalogRevision: snapshot.catalog.revision };
      const sample = presetSampleInputs(version, descriptor);
      const credits = quote(snapshot, buildPresetRunRequest(version, sample.inputs, options));
      let shifted: number | null = null;
      if (sample.sampleSeconds !== null) {
        const longer = presetSampleInputs(version, descriptor, 2);
        shifted = quote(snapshot, buildPresetRunRequest(version, longer.inputs, options));
      }
      prices[platform] = presetPriceFromSamples(credits, shifted, sample.sampleSeconds);
    } catch (error) {
      issues.push(`${platform}: the sample run does not quote: ${describeRefusal(error)}`);
    }
  }
  return { issues, prices };
}
