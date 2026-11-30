import { parsePublishedModelDescriptor } from '../../src/lib/generation-model-descriptor-parser';
import type { CatalogPlatform } from '../../src/lib/generation-model-catalog';
import type { GenerationModelOperationalConfig } from '../../src/lib/generation-model-runtime';
import type { PresetReleaseCheck, PresetValidationCatalog } from '../../src/lib/generation-preset-validation';
// A type alone: the catalog CLI imports this module, so a value import back would be a cycle.
import type { ActiveCatalogSnapshot } from './generation-model-catalog';

/**
 * The active catalog release as the one-tap templates are held to it, for both
 * ops CLIs: `ops:presets` checks a manifest or a stored version against it, and
 * a catalog publish or rollback reviews every live template against the new
 * release (`presetReleaseProblem`).
 */

/** A platform's catalog as the routes read it, built from the active release's entries. */
export function presetValidationCatalogFromRelease(
  active: ActiveCatalogSnapshot,
  platform: CatalogPlatform,
): PresetValidationCatalog {
  const operations = new Map<string, GenerationModelOperationalConfig>();
  const models = active.entries
    .filter((entry) => (platform === 'mobile' ? entry.mobileEnabled : entry.webEnabled))
    .map((entry) => {
      const descriptor = parsePublishedModelDescriptor(entry.publicDescriptor, entry.modelId, active.schemaVersion, {
        web: entry.webEnabled,
        mobile: entry.mobileEnabled,
      });
      operations.set(entry.modelId, {
        modelId: entry.modelId,
        kind: descriptor.kind,
        adapterKey: entry.adapterKey as GenerationModelOperationalConfig['adapterKey'],
        adapterConfig: entry.adapterConfig,
        providerModelMap: entry.providerModelMap,
        pricingStrategy: entry.pricingStrategy as GenerationModelOperationalConfig['pricingStrategy'],
        pricingConfig: entry.pricingConfig,
        validationStrategy: entry.validationStrategy as GenerationModelOperationalConfig['validationStrategy'],
        validationConfig: entry.validationConfig,
        verificationConfig: entry.verificationConfig,
      });
      return descriptor;
    });
  return {
    catalog: { schemaVersion: active.schemaVersion, revision: active.revision, defaults: { image: null, video: null, motion: null }, models },
    operations,
  };
}

/** The code catalog, for a check with no service role (a manifest's shape and prices before any release). */

/** The release a live template is held to after a publish or rollback, and before one is published or enabled. */
export function presetReleaseCheck(active: ActiveCatalogSnapshot): PresetReleaseCheck {
  return {
    revision: active.revision,
    models: new Set(active.entries.map((entry) => `${entry.kind}:${entry.modelId}`)),
    catalogs: {
      web: presetValidationCatalogFromRelease(active, 'web'),
      mobile: presetValidationCatalogFromRelease(active, 'mobile'),
    },
  };
}
