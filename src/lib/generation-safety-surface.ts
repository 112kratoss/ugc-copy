import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Which client a generation was started from, for the rules that apply to the
 * apps alone.
 *
 * The owner, 2026-11-30: "make these restrictions only coming from the apps .
 * let the web un restricted", then "make the website version fully un
 * restricted". The app stores' policies cover the apps: Google Play rejected the
 * Android app because its generator made sexual content, and App Review judges
 * the iPhone app the same way. Neither reviews the website. This is the same for
 * every account, not a rule for reviewers.
 *
 * - An app's start: every rule (the word gate's five categories, OpenAI).
 * - The website's start from text alone: only what concerns minors (the word
 *   gate's `minor_sexualization`, OpenAI's `sexual/minors`).
 * - The website's start with any picture, video or audio file in it (a start
 *   frame, a reference, a remix, a Seedance asset): every rule, as an app's.
 *   Nothing can tell whether the picture shows a real person, and a sexual or
 *   nude edit of one would be a non-consensual intimate image, which this app
 *   never makes.
 *
 * An app request carries `x-magicbooklet-client: mobile` (`ugc-mobile/lib/api-client.ts`
 * sets it on every call). The website's own calls carry none. A start this scope
 * does not cover — an agent's (MCP) start, a workflow step run later by a job —
 * reads as `app`, so anything unidentified gets the stricter rules.
 */
export type GenerationSafetySurface = 'app' | 'web';

const scope = new AsyncLocalStorage<GenerationSafetySurface>();

/**
 * The surface of a request, never looser than one already set around it: an
 * agent's start (MCP) runs inside an `app` scope and passes the agent's own
 * request, which carries no app header, to the same start route.
 */
export function generationSafetySurfaceForRequest(request: Request): GenerationSafetySurface {
  if (scope.getStore() === 'app') return 'app';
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

/**
 * A start's settings with its surface recorded, for the results check that
 * reads its render later, outside this scope (`generation-output-check`). A
 * website start is marked `web`. Any other start carries no mark, and a mark
 * copied from another run's settings (a remix reads its original's) is dropped,
 * so only the start itself can exempt its render. Settings that are not an
 * object stay as they are, except that a website start's become the mark alone.
 */
export function markGenerationSafetySurface(settings: unknown, surface: GenerationSafetySurface): unknown {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return surface === 'web' ? { safetySurface: 'web' } : settings;
  }
  const rest = { ...(settings as Record<string, unknown>) };
  delete rest.safetySurface;
  return surface === 'web' ? { ...rest, safetySurface: 'web' } : rest;
}
