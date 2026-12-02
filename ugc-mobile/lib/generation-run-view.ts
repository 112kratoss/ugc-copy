/**
 * What the creator shows of a run, and what its Generate bar does beside it
 * (foldables and tablets plan, Phase 3, 2026-12-02).
 *
 * One pane (a phone, a medium window) draws the run over the page, full screen,
 * opened by Generate and put away by its ✕; an expanded window draws it in a
 * pane beside the page that is always in view (`lib/create-pane-layout.ts`).
 * Both draw the same views, chosen here in the one order, so the two can never
 * disagree on how a run went.
 */

/** The view a run is drawn in: its result, or how far it got. */
export type GenerationRunView = 'result' | 'interrupted' | 'unconfirmed' | 'failed' | 'waiting';

export interface GenerationRunState {
  /** The run made something: its primary output is in. */
  hasOutput: boolean;
  /** The server said the run failed. */
  statusFailed: boolean;
  /** A start, or a check of the run's progress, is on its way. */
  isGenerating: boolean;
  /** The view has words for what went wrong (the server's, or the screen's message). */
  hasError: boolean;
  /** Checking the run's progress stopped; the run itself may still be going. */
  pollingInterrupted: boolean;
  /** A start whose answer never came: checking it replays it under its key. */
  attemptUnconfirmed: boolean;
}

export function generationRunView(run: GenerationRunState): GenerationRunView {
  if (run.hasOutput) return 'result';
  if (run.pollingInterrupted) return 'interrupted';
  if (run.attemptUnconfirmed) return 'unconfirmed';
  if (run.statusFailed || (!run.isGenerating && run.hasError)) return 'failed';
  return 'waiting';
}

/** The views that say what went wrong, in the run's own words. */
export function runViewSaysError(view: GenerationRunView) {
  return view === 'interrupted' || view === 'unconfirmed' || view === 'failed';
}

/**
 * What the Generate bar's button does.
 *
 * - `generate`: Generate with its price.
 * - `progress`, `result`: one pane only. Once this tool has a run, the button opens its view
 *   over the page ("View progress", "View result"), as it always has on a phone; the view's
 *   ✕ or Back to creator gives Generate back.
 * - `running`: beside the result pane only. The run is in view there, so the button is
 *   Generate, waiting ("Generating…") while a start or a check of the run is on its way, and
 *   Generate again as soon as it is not, over a result or a failure that stays in the pane
 *   until the next run (the web's creators keep Generate's place the same way). A check that
 *   stopped is no run on its way: the pane offers Retry status check, and Generate waits, off,
 *   as it does while any run may still be going.
 */
export type CreatorBarAction = 'generate' | 'progress' | 'result' | 'running';

export function creatorBarAction({ twoPanes, hasOutput, inFlight, hasRun }: {
  /** The result has a pane of its own beside the page (`createLayout`). */
  twoPanes: boolean;
  /** This tool's run made something. */
  hasOutput: boolean;
  /** A start, or a check of a run's progress, is on its way (read beside the pane only). */
  inFlight: boolean;
  /** This tool has a run to open: one on its way, or one the server has answered for. */
  hasRun: boolean;
}): CreatorBarAction {
  if (twoPanes) return inFlight ? 'running' : 'generate';
  if (hasOutput) return 'result';
  return hasRun ? 'progress' : 'generate';
}

/**
 * The screen's message as the Generate bar says it. On one pane the bar says it whenever it
 * is Generate, as it always has. Beside the result pane, a message the pane is saying as the
 * run's own error (a failure, a refusal, a check that stopped) is left to the pane, where it
 * stays until the next run: the bar does not say it a second time, as the web's bar does not
 * beside its result. Anything else the message says (an upload that failed, a limit, why the
 * tool cannot change yet) is the bar's, as it was, and beside the pane the bar says it while a
 * run goes too, since the pane's wait shows no message. The pane's words are its own copy of the
 * run's (`runFailure` in the screen), so a message the page reuses never stands in for them.
 */
export function creatorBarMessage({ message, paneView, runError }: {
  message: string | null;
  /** The view the result pane draws this tool's run in; null on one pane, and for a tool with no run. */
  paneView: GenerationRunView | null;
  /** The words that view says the run went wrong in. */
  runError: string | null | undefined;
}): string | null {
  if (message && paneView && runViewSaysError(paneView) && runError === message) return null;
  return message;
}
