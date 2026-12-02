import { describe, expect, it } from 'vitest';

import {
  creatorBarAction,
  creatorBarMessage,
  generationRunView,
  runViewSaysError,
  type GenerationRunState,
} from '../lib/generation-run-view';

const idle: GenerationRunState = {
  hasOutput: false,
  statusFailed: false,
  isGenerating: false,
  hasError: false,
  pollingInterrupted: false,
  attemptUnconfirmed: false,
};

/** Every combination of the six facts a run's view is chosen from. */
function* everyRunState(): Generator<GenerationRunState> {
  for (let bits = 0; bits < 64; bits += 1) {
    yield {
      hasOutput: Boolean(bits & 1),
      statusFailed: Boolean(bits & 2),
      isGenerating: Boolean(bits & 4),
      hasError: Boolean(bits & 8),
      pollingInterrupted: Boolean(bits & 16),
      attemptUnconfirmed: Boolean(bits & 32),
    };
  }
}

describe("a run's view", () => {
  it('is chosen in the order the full-screen view has always chosen it', () => {
    for (const run of everyRunState()) {
      // The workspace's own reading before the result pane (components/media-creation-screen.tsx).
      const failed = run.statusFailed || (!run.isGenerating && !run.hasOutput && run.hasError && !run.pollingInterrupted);
      const before = run.hasOutput
        ? 'result'
        : run.pollingInterrupted
          ? 'interrupted'
          : run.attemptUnconfirmed ? 'unconfirmed' : failed ? 'failed' : 'waiting';
      expect(generationRunView(run), JSON.stringify(run)).toBe(before);
    }
  });

  it('waits while a run is on its way, and says it failed once one ends with words for why', () => {
    expect(generationRunView({ ...idle, isGenerating: true })).toBe('waiting');
    expect(generationRunView({ ...idle, isGenerating: true, hasError: true })).toBe('waiting');
    expect(generationRunView({ ...idle, hasError: true })).toBe('failed');
    expect(generationRunView({ ...idle, statusFailed: true, isGenerating: true })).toBe('failed');
    expect(generationRunView({ ...idle, hasOutput: true, hasError: true })).toBe('result');
  });

  it('says the run went wrong only in the views made for it', () => {
    expect(runViewSaysError('failed')).toBe(true);
    expect(runViewSaysError('interrupted')).toBe(true);
    expect(runViewSaysError('unconfirmed')).toBe(true);
    expect(runViewSaysError('result')).toBe(false);
    expect(runViewSaysError('waiting')).toBe(false);
  });
});

describe("the Generate bar's button", () => {
  it('does on one pane exactly what it did before there were panes', () => {
    for (const hasOutput of [false, true]) {
      for (const inFlight of [false, true]) {
        for (const hasStatus of [false, true]) {
          const hasRun = inFlight || hasStatus;
          // The bar's reading before the result pane.
          const before = hasOutput ? 'result' : hasRun ? 'progress' : 'generate';
          expect(creatorBarAction({ twoPanes: false, hasOutput, inFlight, hasRun })).toBe(before);
        }
      }
    }
  });

  it('beside the result pane is Generate, waiting while the run is on its way', () => {
    expect(creatorBarAction({ twoPanes: true, hasOutput: false, inFlight: false, hasRun: false })).toBe('generate');
    expect(creatorBarAction({ twoPanes: true, hasOutput: false, inFlight: true, hasRun: true })).toBe('running');
    // A result or a failure stays in the pane, and the next run starts from the bar.
    expect(creatorBarAction({ twoPanes: true, hasOutput: true, inFlight: false, hasRun: true })).toBe('generate');
    expect(creatorBarAction({ twoPanes: true, hasOutput: false, inFlight: false, hasRun: true })).toBe('generate');
  });
});

describe("the bar's words about the run", () => {
  const failure = 'The image provider timed out.';

  it('are always the message on one pane', () => {
    for (const runError of [failure, null, 'Something else']) {
      expect(creatorBarMessage({ message: failure, paneView: null, runError })).toBe(failure);
    }
    expect(creatorBarMessage({ message: null, paneView: null, runError: failure })).toBeNull();
  });

  it('leave the run’s own error to the pane while the pane says it', () => {
    for (const paneView of ['failed', 'interrupted', 'unconfirmed'] as const) {
      expect(creatorBarMessage({ message: failure, paneView, runError: failure })).toBeNull();
    }
  });

  it('keep anything the pane is not saying', () => {
    // An upload that failed after a run's result or failure is the bar's to say.
    const upload = 'Could not upload. Try a JPG, PNG, or HEIC under the limit.';
    expect(creatorBarMessage({ message: upload, paneView: 'result', runError: upload })).toBe(upload);
    expect(creatorBarMessage({ message: upload, paneView: 'failed', runError: failure })).toBe(upload);
    expect(creatorBarMessage({ message: upload, paneView: 'waiting', runError: upload })).toBe(upload);
  });
});
