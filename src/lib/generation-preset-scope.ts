import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The preset version a start in progress runs, for the one place that writes
 * the run's row (`startGenerationRecord` in `generation-services.ts`).
 *
 * A one-tap template's run goes through the creators' start
 * (`postUnifiedGenerationForRoute`) with a request the server built from the
 * preset (`generation-preset-run.ts`). The start cannot tell that request from
 * a creator's, and should not have to: it prices, queues, holds and submits it
 * the same way. Only the record differs. Its row names the version it ran
 * (`generations.preset_version_id`) and keeps neither the preset's prompt nor
 * any setting that carries prompt text, as a template run's private recipe
 * keeps none. Every read that serves a creation then has nothing of the hidden
 * prompt to give out, whoever writes that read later.
 *
 * Set only by the preset run route, never from anything a request carries.
 */
const scope = new AsyncLocalStorage<string>();

/** Runs a start as a run of this preset version. */
export function withGenerationPresetVersion<T>(presetVersionId: string, run: () => T): T {
  return scope.run(presetVersionId, run);
}

/** The preset version the start in progress runs, or null for every other start. */
export function currentGenerationPresetVersionId(): string | null {
  return scope.getStore() ?? null;
}

/**
 * A run's recorded settings without anything that carries prompt text: a
 * compiled prompt, a story's shots, a prompt mode and the like. Every key whose
 * name holds "prompt" is left out, so a key added later is left out with them.
 */
export function withoutPromptSettings(settings: unknown): Record<string, unknown> {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
  return Object.fromEntries(
    Object.entries(settings as Record<string, unknown>)
      .filter(([key, value]) => value !== undefined && !/prompt/i.test(key)),
  );
}
