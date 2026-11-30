import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Which client a generation was started from, for the rules that apply to the
 * apps alone.
 *
 * The owner, 2026-11-30: "make these restrictions only coming from the apps .
 * let the web un restricted". The app stores' policies cover the apps: Google
 * Play rejected the Android app because its generator made sexual content, and
 * App Review judges the iPhone app the same way. The website is not reviewed by
 * either. So the sexual-content rules added that day (the word gate's
 * `sexual_content` category and the OpenAI moderation check) apply to every
 * start an app makes and to none the website makes. This is the same for every
 * account, not a rule for reviewers. The older rules (anything sexual involving
 * a minor, undressing a person, see-through clothing, nudity) apply everywhere.
 *
 * An app request carries `x-magicbooklet-client: mobile` (`ugc-mobile/lib/api-client.ts`
 * sets it on every call). The website's own calls carry none. A start this scope
 * does not cover — an agent's (MCP) start, a workflow step run later by a job —
 * reads as `app`, so anything unidentified gets the stricter rules.
 */
export type GenerationSafetySurface = 'app' | 'web';

const scope = new AsyncLocalStorage<GenerationSafetySurface>();

export function generationSafetySurfaceForRequest(request: Request): GenerationSafetySurface {
  return request.headers.get('x-magicbooklet-client') === 'mobile' ? 'app' : 'web';
}

/** Runs a start with its surface known to the safety checks below it. */
export function withGenerationSafetySurface<T>(surface: GenerationSafetySurface, run: () => T): T {
  return scope.run(surface, run);
}

/** The surface of the start in progress; `app` when none was set. */
export function currentGenerationSafetySurface(): GenerationSafetySurface {
  return scope.getStore() ?? 'app';
}
