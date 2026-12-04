import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import mobileApiOperationsV1 from '../../contracts/mobile-api-operations-v1.json';
import {
  PLAYBACK_METRICS_FLUSH_INTERVAL_MS,
  PLAYBACK_METRICS_REPORTS_PER_SESSION,
  PLAYBACK_METRICS_SAMPLE_LIMIT,
  PLAYBACK_STALL_LIMIT_MS,
  PLAYBACK_START_LIMIT_MS,
  beginPlaybackStall,
  beginPlaybackStart,
  cancelPlaybackStall,
  cancelPlaybackStart,
  clearPlaybackMetricsForTests,
  completePlaybackStart,
  endPlaybackStall,
  flushPlaybackMetrics,
  forgetPlayback,
  notePlaybackFailure,
  notePlaybackFailureShown,
  notePlaybackRecovery,
  readPlaybackMetrics,
  setPlaybackMetricsReporter,
  type PlaybackMetricsReport,
} from '../lib/playback-metrics';
import { windowClassFor } from '../lib/window-class';

/** A phone held upright: 412 dp wide, a compact window. */
const PHONE_WIDTH = 412;
/** A Galaxy Z Fold's inner screen, unfolded: a medium window. */
const UNFOLDED_WIDTH = 673;
/** A tablet held sideways: an expanded window. */
const TABLET_LANDSCAPE_WIDTH = 1280;

function reporter(overrides: Partial<Parameters<typeof setPlaybackMetricsReporter>[0]> = {}, initialWidth = PHONE_WIDTH) {
  const background: { fire: () => void } = { fire: () => undefined };
  // The width the window has now, and the change event the platform would send.
  const window = {
    width: initialWidth,
    resize: (width: number) => {
      window.width = width;
      window.listener?.(width);
    },
    listener: null as ((width: number) => void) | null,
  };
  const send = vi.fn(async (_report: PlaybackMetricsReport) => undefined);
  const unsubscribe = vi.fn();
  const unsubscribeWindow = vi.fn();
  setPlaybackMetricsReporter({
    send,
    app: () => ({ version: '0.1.4', build: '72', update: '0558882d' }),
    device: () => ({ platform: 'android', os: '15', model: 'samsung SM-S928B' }),
    network: async () => 'wifi',
    windowWidth: () => window.width,
    subscribeToWindow: (onWidth) => {
      window.listener = onWidth;
      return unsubscribeWindow;
    },
    subscribeToBackground: (onBackground) => {
      background.fire = onBackground;
      return unsubscribe;
    },
    random: () => 0,
    ...overrides,
  });
  return { send, background, unsubscribe, unsubscribeWindow, window };
}

/** One start, so a flush has something to send. */
function playOnce(key: string) {
  beginPlaybackStart(key, { surface: 'feed', kind: 'cold' });
  completePlaybackStart(key);
}

function sentReport(send: ReturnType<typeof reporter>['send'], call: number) {
  return send.mock.calls[call][0];
}

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('playback metrics', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-19T10:00:00.000Z'));
    clearPlaybackMetricsForTests();
  });

  afterEach(() => {
    clearPlaybackMetricsForTests();
    vi.useRealTimers();
  });

  it('measures a start from the request to the first sign of motion, per surface and kind', () => {
    beginPlaybackStart('feed:a', { surface: 'feed', kind: 'cold' });
    vi.advanceTimersByTime(240);
    completePlaybackStart('feed:a');
    // A repeated completion (a loop restart re-firing the first-frame event) is not a second start.
    completePlaybackStart('feed:a');
    beginPlaybackStart('viewer:b', { surface: 'viewer', kind: 'warm' });
    vi.advanceTimersByTime(40);
    completePlaybackStart('viewer:b');

    expect(readPlaybackMetrics().buckets).toEqual([
      expect.objectContaining({ surface: 'feed', kind: 'cold', starts: 1, startTotalMs: 240, startMaxMs: 240, samples: [240] }),
      expect.objectContaining({ surface: 'viewer', kind: 'warm', starts: 1, startTotalMs: 40, startMaxMs: 40, samples: [40] }),
    ]);
  });

  it('keeps the first request time when a key is asked again while pending', () => {
    beginPlaybackStart('feed:a', { surface: 'feed', kind: 'cold' });
    vi.advanceTimersByTime(100);
    beginPlaybackStart('feed:a', { surface: 'feed', kind: 'warm' });
    vi.advanceTimersByTime(100);
    completePlaybackStart('feed:a');

    expect(readPlaybackMetrics().buckets).toEqual([
      expect.objectContaining({ kind: 'cold', starts: 1, startTotalMs: 200 }),
    ]);
  });

  it('drops withdrawn requests and abandoned loads', () => {
    beginPlaybackStart('feed:a', { surface: 'feed', kind: 'cold' });
    cancelPlaybackStart('feed:a');
    completePlaybackStart('feed:a');
    beginPlaybackStart('feed:b', { surface: 'feed', kind: 'cold' });
    vi.advanceTimersByTime(PLAYBACK_START_LIMIT_MS + 1);
    completePlaybackStart('feed:b');

    expect(readPlaybackMetrics().buckets).toEqual([]);
  });

  it('records a stall against the playback it interrupted, capped at the limit', () => {
    beginPlaybackStart('viewer:a', { surface: 'viewer', kind: 'warm' });
    completePlaybackStart('viewer:a');
    beginPlaybackStall('viewer:a');
    vi.advanceTimersByTime(800);
    endPlaybackStall('viewer:a');
    beginPlaybackStall('viewer:a');
    vi.advanceTimersByTime(PLAYBACK_STALL_LIMIT_MS * 2);
    endPlaybackStall('viewer:a');
    // A stall on a key that never showed motion is a slow start, not a stall.
    beginPlaybackStall('viewer:unknown');
    endPlaybackStall('viewer:unknown');

    expect(readPlaybackMetrics().buckets).toEqual([
      expect.objectContaining({
        surface: 'viewer', kind: 'warm', starts: 1, stalls: 2, stallTotalMs: 800 + PLAYBACK_STALL_LIMIT_MS, stallMaxMs: PLAYBACK_STALL_LIMIT_MS,
      }),
    ]);
  });

  it('forgets a key without recording what was pending on it', () => {
    beginPlaybackStart('feed:a', { surface: 'feed', kind: 'cold' });
    completePlaybackStart('feed:a');
    beginPlaybackStall('feed:a');
    forgetPlayback('feed:a');
    endPlaybackStall('feed:a');

    expect(readPlaybackMetrics().buckets).toEqual([
      expect.objectContaining({ starts: 1, stalls: 0 }),
    ]);
  });

  it('keeps a bounded reservoir of start samples and exact totals', () => {
    reporter({ random: () => 0.999 });
    for (let index = 0; index < PLAYBACK_METRICS_SAMPLE_LIMIT + 20; index += 1) {
      beginPlaybackStart(`feed:${index}`, { surface: 'feed', kind: 'cold' });
      vi.advanceTimersByTime(10);
      completePlaybackStart(`feed:${index}`);
    }

    const [bucket] = readPlaybackMetrics().buckets;
    expect(bucket.starts).toBe(PLAYBACK_METRICS_SAMPLE_LIMIT + 20);
    expect(bucket.startTotalMs).toBe(10 * (PLAYBACK_METRICS_SAMPLE_LIMIT + 20));
    expect(bucket.samples).toHaveLength(PLAYBACK_METRICS_SAMPLE_LIMIT);
    // With random() near 1 the slot is always past the reservoir, so the first samples stay.
    expect(bucket.samples.every((sample) => sample === 10)).toBe(true);
  });

  it('sends the accumulated span when the app goes to the background, then starts over', async () => {
    const { send, background } = reporter();
    beginPlaybackStart('feed:a', { surface: 'feed', kind: 'cold' });
    vi.advanceTimersByTime(300);
    completePlaybackStart('feed:a');
    vi.advanceTimersByTime(5_000);

    background.fire();
    await settle();

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual({
      sessionId: expect.stringMatching(/^[A-Za-z0-9-]{8,13}$/),
      app: { version: '0.1.4', build: '72', update: '0558882d' },
      device: { platform: 'android', os: '15', model: 'samsung SM-S928B', network: 'wifi' },
      windowClass: 'compact',
      windowChanged: false,
      spanMs: 5_300,
      buckets: [
        {
          surface: 'feed', kind: 'cold', starts: 1, startTotalMs: 300, startMaxMs: 300, samples: [300], stalls: 0, stallTotalMs: 0, stallMaxMs: 0,
          failures: { timeout: 0, network: 0, response: 0, deadline: 0, other: 0, recovered: 0, shown: 0 },
        },
      ],
    });
    expect(readPlaybackMetrics().buckets).toEqual([]);

    // Nothing new: the next trip to the background sends nothing.
    background.fire();
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('flushes on the interval while a long session accumulates', async () => {
    const { send } = reporter();
    beginPlaybackStart('viewer:a', { surface: 'viewer', kind: 'warm' });
    completePlaybackStart('viewer:a');

    vi.advanceTimersByTime(PLAYBACK_METRICS_FLUSH_INTERVAL_MS);
    await settle();

    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reports the network as unknown when the probe fails, and drops a send that fails', async () => {
    const send = vi.fn(async () => {
      throw new Error('offline');
    });
    reporter({ send, network: async () => { throw new Error('no module'); } });
    beginPlaybackStart('feed:a', { surface: 'feed', kind: 'cold' });
    completePlaybackStart('feed:a');

    flushPlaybackMetrics();
    await settle();

    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0] as unknown as [PlaybackMetricsReport])[0].device.network).toBe('unknown');
    expect(readPlaybackMetrics().buckets).toEqual([]);
  });

  it('stops after the per-session report cap and unregisters cleanly', async () => {
    const { send, unsubscribe } = reporter();
    for (let index = 0; index < PLAYBACK_METRICS_REPORTS_PER_SESSION + 2; index += 1) {
      beginPlaybackStart(`feed:${index}`, { surface: 'feed', kind: 'cold' });
      completePlaybackStart(`feed:${index}`);
      flushPlaybackMetrics();
    }
    await settle();
    expect(send).toHaveBeenCalledTimes(PLAYBACK_METRICS_REPORTS_PER_SESSION);

    clearPlaybackMetricsForTests();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

describe('playback metrics failures', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z'));
    clearPlaybackMetricsForTests();
  });

  afterEach(() => {
    clearPlaybackMetricsForTests();
    vi.useRealTimers();
  });

  it('counts each failed load by its cause, and a give-up only where the reader saw it', () => {
    notePlaybackFailure({ surface: 'viewer', kind: 'cold', cause: 'timeout' });
    notePlaybackFailure({ surface: 'viewer', kind: 'cold', cause: 'timeout' });
    notePlaybackFailure({ surface: 'viewer', kind: 'cold', cause: 'network' });
    notePlaybackFailureShown({ surface: 'viewer', kind: 'cold' });
    notePlaybackFailure({ surface: 'viewer', kind: 'warm', cause: 'deadline' });
    notePlaybackFailureShown({ surface: 'viewer', kind: 'warm' });

    expect(readPlaybackMetrics().buckets).toEqual([
      expect.objectContaining({
        surface: 'viewer', kind: 'cold', starts: 0,
        failures: { timeout: 2, network: 1, response: 0, deadline: 0, other: 0, recovered: 0, shown: 1 },
      }),
      expect.objectContaining({
        surface: 'viewer', kind: 'warm', starts: 0,
        failures: { timeout: 0, network: 0, response: 0, deadline: 1, other: 0, recovered: 0, shown: 1 },
      }),
    ]);
  });

  it('counts a recovery in the bucket of the load that failed', () => {
    notePlaybackFailure({ surface: 'viewer', kind: 'cold', cause: 'timeout' });
    notePlaybackRecovery({ surface: 'viewer', kind: 'cold' });

    expect(readPlaybackMetrics().buckets[0].failures).toEqual(
      { timeout: 1, network: 0, response: 0, deadline: 0, other: 0, recovered: 1, shown: 0 },
    );
  });

  // A failed player's emptied buffer began a stall that the next attempt's
  // first frame then ended, across the retry's wait (review, 2026-12-04).
  it('records no stall that ends in a failure, and lets the next attempt end none', () => {
    playOnce('feed:a');
    beginPlaybackStall('feed:a');
    vi.advanceTimersByTime(1_500);
    cancelPlaybackStall('feed:a');
    vi.advanceTimersByTime(2_000);
    endPlaybackStall('feed:a');

    expect(readPlaybackMetrics().buckets[0]).toEqual(expect.objectContaining({ stalls: 0, stallTotalMs: 0 }));

    beginPlaybackStall('feed:a');
    vi.advanceTimersByTime(300);
    endPlaybackStall('feed:a');
    expect(readPlaybackMetrics().buckets[0]).toEqual(expect.objectContaining({ stalls: 1, stallTotalMs: 300 }));
  });

  it('sends a session whose only clip failed, as a bucket of failures alone', async () => {
    const { send, background } = reporter();
    notePlaybackFailure({ surface: 'viewer', kind: 'cold', cause: 'response' });
    notePlaybackFailureShown({ surface: 'viewer', kind: 'cold' });

    background.fire();
    await settle();

    expect(send).toHaveBeenCalledTimes(1);
    expect(sentReport(send, 0).buckets).toEqual([{
      surface: 'viewer', kind: 'cold', starts: 0, startTotalMs: 0, startMaxMs: 0, samples: [], stalls: 0, stallTotalMs: 0, stallMaxMs: 0,
      failures: { timeout: 0, network: 0, response: 1, deadline: 0, other: 0, recovered: 0, shown: 1 },
    }]);
  });

  it('sends nothing for buckets whose counts are all zero', async () => {
    const { send } = reporter();
    playOnce('feed:a');
    flushPlaybackMetrics();
    await settle();
    expect(send).toHaveBeenCalledTimes(1);

    flushPlaybackMetrics();
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends the failure counts under the keys and causes the operations contract carries', async () => {
    const contract = mobileApiOperationsV1.operations.reportPlaybackMetrics;
    const { send } = reporter();
    notePlaybackFailure({ surface: 'viewer', kind: 'cold', cause: 'timeout' });
    notePlaybackRecovery({ surface: 'viewer', kind: 'cold' });
    flushPlaybackMetrics();
    await settle();

    const [bucket] = sentReport(send, 0).buckets;
    const pinned = contract.failureReport.request.buckets[0];
    expect(Object.keys(bucket).sort()).toEqual(Object.keys(pinned).sort());
    expect(Object.keys(bucket.failures)).toEqual(Object.keys(pinned.failures));
    expect(Object.keys(bucket.failures).slice(0, contract.failureCauses.length)).toEqual(contract.failureCauses);
  });
});

describe('playback metrics window class', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T10:00:00.000Z'));
    clearPlaybackMetricsForTests();
  });

  afterEach(() => {
    clearPlaybackMetricsForTests();
    vi.useRealTimers();
  });

  it('reports the class the session started in, and keeps it changed once a fold has moved it', async () => {
    const { send, window } = reporter();

    playOnce('feed:a');
    flushPlaybackMetrics();
    window.resize(UNFOLDED_WIDTH);
    playOnce('feed:b');
    flushPlaybackMetrics();
    // Folded again: the session started compact and has been medium, which stays true.
    window.resize(PHONE_WIDTH);
    playOnce('feed:c');
    flushPlaybackMetrics();
    await settle();

    expect([0, 1, 2].map((call) => [sentReport(send, call).windowClass, sentReport(send, call).windowChanged])).toEqual([
      ['compact', false],
      ['compact', true],
      ['compact', true],
    ]);
  });

  it.each([
    // An iPad mini upright is medium, sideways expanded.
    ['into another class', 744, 1133, 'medium', true] as const,
    // A 13-inch iPad is expanded either way.
    ['within its class', 1032, 1376, 'expanded', false] as const,
    ['within a phone\'s class', PHONE_WIDTH, 599, 'compact', false] as const,
  ])('counts a turn %s only when the class changes', async (_label, startWidth, turnedWidth, windowClass, windowChanged) => {
    const { send, window } = reporter({}, startWidth);
    window.resize(turnedWidth);
    playOnce('feed:a');
    flushPlaybackMetrics();
    await settle();

    expect(sentReport(send, 0)).toEqual(expect.objectContaining({ windowClass, windowChanged }));
  });

  it('starts a session on a tablet held sideways as expanded', async () => {
    const { send } = reporter({}, TABLET_LANDSCAPE_WIDTH);
    playOnce('feed:a');
    flushPlaybackMetrics();
    await settle();

    expect(sentReport(send, 0)).toEqual(expect.objectContaining({ windowClass: 'expanded', windowChanged: false }));
  });

  it('ignores a width that is no window\'s, and leaves both fields out until one is read', async () => {
    const { send, window } = reporter({}, 0);
    window.listener?.(Number.NaN);
    window.listener?.(-1);
    playOnce('feed:a');
    flushPlaybackMetrics();
    window.resize(UNFOLDED_WIDTH);
    playOnce('feed:b');
    flushPlaybackMetrics();
    await settle();

    expect(sentReport(send, 0)).not.toHaveProperty('windowClass');
    expect(sentReport(send, 0)).not.toHaveProperty('windowChanged');
    expect(sentReport(send, 1)).toEqual(expect.objectContaining({ windowClass: 'medium', windowChanged: false }));
  });

  it('keeps the session\'s class when the reporter is registered again', async () => {
    reporter();
    const again = reporter({}, UNFOLDED_WIDTH);
    playOnce('feed:a');
    flushPlaybackMetrics();
    await settle();

    expect(sentReport(again.send, 0)).toEqual(expect.objectContaining({ windowClass: 'compact', windowChanged: true }));
  });

  it('stops listening to the window when it unregisters', () => {
    const { unsubscribeWindow } = reporter();
    expect(readPlaybackMetrics()).toEqual(expect.objectContaining({ windowClass: 'compact', windowChanged: false }));

    clearPlaybackMetricsForTests();

    expect(unsubscribeWindow).toHaveBeenCalledTimes(1);
    expect(readPlaybackMetrics()).toEqual(expect.objectContaining({ windowClass: null, windowChanged: false }));
  });

  it('sends only classes the operations contract lists, under the keys its report carries', async () => {
    const contract = mobileApiOperationsV1.operations.reportPlaybackMetrics;
    const { send } = reporter();
    playOnce('feed:a');
    flushPlaybackMetrics();
    await settle();

    for (const width of [1, 599, 600, 839, 840, 4000]) {
      expect(contract.windowClasses).toContain(windowClassFor(width));
    }
    expect(Object.keys(sentReport(send, 0)).sort()).toEqual(Object.keys(contract.windowReport.request).sort());
  });
});
