/**
 * Fleet playback metrics: what each session saw of video start-up and stalls,
 * aggregated on the phone and sent as a few hundred bytes a few times per
 * session (`/api/mobile/playback-metrics`).
 *
 * The delivery plan (docs/plans/social-media-delivery-final-plan-2026-09-19.md)
 * gates its remaining decisions — a preparation scheduler, a second rendition
 * for weak cellular — on start-up and rebuffering numbers that two phones on a
 * desk cannot give. This is the same session-level aggregation the large feeds
 * run: no per-play rows, a bounded reservoir of start times for percentiles,
 * counters for the rest. Nothing identifying travels: no user, no media, no
 * address — a random session id, the app version, the platform and the
 * network kind.
 *
 * `cold` starts are players that had no frame when asked to play; `warm` ones
 * had one (a prepared neighbour, a tile's player carried into the reel). A
 * start is the time from the request to the first sign of motion — the first
 * rendered frame or the player reporting that it is playing, whichever the
 * surface sees first. A stall is `loading` after motion has been shown.
 *
 * Each report also says which window class (`lib/window-class.ts`) the session
 * started in and whether a fold, a turn or a resize has put the window in
 * another class since: how much of the fleet uses a foldable or a tablet
 * (foldables and tablets plan, Phase 1 item 5). The class is the one read when
 * the reporter is first registered, so every report of a session carries the
 * same one. A session is one JS runtime: where a fold makes Android rebuild
 * the activity, `lib/root-remount-reload.ts` reloads the JS, and the next
 * session starts in the new class.
 *
 * Loads that fail, before motion or mid-play, are counted too, by cause, with
 * what came of them (`PlaybackFailures`): which of the two triggers of "Video couldn’t load"
 * fired, the player's own error or the app's own deadline, and why, and how
 * often the automatic retries (`lib/video-load-recovery.ts`) spared the reader
 * the card. Every bucket of a build that counts them carries the counts, zeros
 * included, so a build that saw no failure reads apart from one that cannot say.
 */

import { windowClassFor, type WindowClass } from './window-class';
import { VIDEO_LOAD_FAILURE_CAUSES, type VideoLoadFailureCause } from './video-load-recovery';

export type PlaybackSurface = 'feed' | 'viewer';
export type PlaybackStartKind = 'cold' | 'warm';
export type PlaybackNetwork = 'wifi' | 'cellular' | 'none' | 'other' | 'unknown';

/** Longer than this is an abandoned load, not a start. */
export const PLAYBACK_START_LIMIT_MS = 30_000;
/** A stall that outlives this is counted at the cap: the reader has left by then. */
export const PLAYBACK_STALL_LIMIT_MS = 60_000;
/** Start times kept per bucket for percentiles, reservoir-sampled so the sample stays unbiased. */
export const PLAYBACK_METRICS_SAMPLE_LIMIT = 32;
export const PLAYBACK_METRICS_FLUSH_INTERVAL_MS = 10 * 60_000;
export const PLAYBACK_METRICS_REPORTS_PER_SESSION = 12;

/**
 * Loads that failed, before motion or mid-play, one count per failed attempt by
 * its cause, and what came of them: `recovered`, an automatic retry showed motion and the
 * reader was never shown the failure; `shown`, the attempts gave up while the
 * clip was on screen: the reel's "Video couldn’t load" or a feed tile's Retry
 * chip (the two surfaces that count). A failure retried and then left (the
 * reader moved on), or given up off screen and never come back to, is neither.
 */
export type PlaybackFailures = Record<VideoLoadFailureCause, number> & { recovered: number; shown: number };

export type PlaybackMetricsBucket = {
  surface: PlaybackSurface;
  kind: PlaybackStartKind;
  starts: number;
  startTotalMs: number;
  startMaxMs: number;
  samples: number[];
  stalls: number;
  stallTotalMs: number;
  stallMaxMs: number;
  failures: PlaybackFailures;
};

export type PlaybackMetricsReport = {
  sessionId: string;
  app: { version: string | null; build: string | null; update: string | null };
  device: { platform: 'ios' | 'android'; os: string; model: string | null; network: PlaybackNetwork };
  /**
   * The window class the session started in, and whether the window has been
   * in another class since. Sent together, and left out together while no
   * window width has been read.
   */
  windowClass?: WindowClass;
  windowChanged?: boolean;
  /** Milliseconds of the session this report covers. */
  spanMs: number;
  buckets: PlaybackMetricsBucket[];
};

export type PlaybackMetricsReporter = {
  send: (report: PlaybackMetricsReport) => Promise<unknown>;
  app: () => PlaybackMetricsReport['app'];
  device: () => Omit<PlaybackMetricsReport['device'], 'network'>;
  network: () => Promise<PlaybackNetwork>;
  /** The app window's width (points on iOS, dp on Android), read when the reporter registers. */
  windowWidth: () => number;
  /**
   * Calls back with the window's new width whenever it changes; returns the
   * unsubscribe. React Native's `Dimensions` answers `get` from the same values
   * its change events carry, so the events see every width a read would.
   */
  subscribeToWindow: (onWidth: (width: number) => void) => () => void;
  /** Calls back when the app leaves the foreground; returns the unsubscribe. */
  subscribeToBackground: (onBackground: () => void) => () => void;
  /** Sampling for the reservoir; injectable so tests are deterministic. */
  random?: () => number;
};

type PendingStart = { at: number; surface: PlaybackSurface; kind: PlaybackStartKind };
type PendingStall = { at: number; surface: PlaybackSurface; kind: PlaybackStartKind };

const session = {
  id: createSessionId(),
  startedAt: Date.now(),
  spanFrom: Date.now(),
  /** The class of the first window width read in the session; null until one is. */
  windowClass: null as WindowClass | null,
  /** Whether a later width put the window in another class. Once true, true for the session. */
  windowChanged: false,
};

const buckets = new Map<string, PlaybackMetricsBucket>();
const pendingStarts = new Map<string, PendingStart>();
const pendingStalls = new Map<string, PendingStall>();
/** The bucket a key's last completed start went to: its stalls go there too. */
const playbackOf = new Map<string, { surface: PlaybackSurface; kind: PlaybackStartKind }>();

const reporting = {
  reporter: null as PlaybackMetricsReporter | null,
  timer: null as ReturnType<typeof setInterval> | null,
  unsubscribeBackground: null as (() => void) | null,
  unsubscribeWindow: null as (() => void) | null,
  sentReports: 0,
};

/**
 * A width the window had: the first sets the session's class, and any later
 * one in another class marks the session changed. A width that is not a
 * window's (zero, negative, not a number) is ignored.
 */
function noteWindowWidth(width: number) {
  if (!Number.isFinite(width) || width <= 0) return;
  const windowClass = windowClassFor(width);
  if (session.windowClass === null) {
    session.windowClass = windowClass;
  } else if (windowClass !== session.windowClass) {
    session.windowChanged = true;
  }
}

function sessionWindow(): Pick<PlaybackMetricsReport, 'windowClass' | 'windowChanged'> {
  return session.windowClass === null
    ? {}
    : { windowClass: session.windowClass, windowChanged: session.windowChanged };
}

function createSessionId() {
  const random = globalThis.crypto?.randomUUID?.();
  return (random ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`).slice(0, 13);
}

function bucketFor(surface: PlaybackSurface, kind: PlaybackStartKind) {
  const id = `${surface}:${kind}`;
  let bucket = buckets.get(id);
  if (!bucket) {
    bucket = {
      surface, kind, starts: 0, startTotalMs: 0, startMaxMs: 0, samples: [], stalls: 0, stallTotalMs: 0, stallMaxMs: 0,
      failures: { timeout: 0, network: 0, response: 0, deadline: 0, other: 0, recovered: 0, shown: 0 },
    };
    buckets.set(id, bucket);
  }
  return bucket;
}

function bucketHasMetrics(bucket: PlaybackMetricsBucket) {
  if (bucket.starts > 0 || bucket.stalls > 0) return true;
  const { failures } = bucket;
  return failures.recovered > 0 || failures.shown > 0 || VIDEO_LOAD_FAILURE_CAUSES.some((cause) => failures[cause] > 0);
}

/**
 * A playback request: the surface asked `key`'s player to show motion. A
 * second request for a key still pending keeps the earlier time — the first
 * ask is what the reader is waiting from.
 */
export function beginPlaybackStart(key: string, at: { surface: PlaybackSurface; kind: PlaybackStartKind }) {
  if (pendingStarts.has(key)) return;
  pendingStarts.set(key, { at: Date.now(), surface: at.surface, kind: at.kind });
}

/** Motion was shown for `key`. A key with no pending start is ignored: a loop restart, a repeated event. */
export function completePlaybackStart(key: string) {
  const pending = pendingStarts.get(key);
  if (!pending) return;
  pendingStarts.delete(key);
  playbackOf.set(key, { surface: pending.surface, kind: pending.kind });
  const elapsed = Date.now() - pending.at;
  if (elapsed < 0 || elapsed > PLAYBACK_START_LIMIT_MS) return;
  const bucket = bucketFor(pending.surface, pending.kind);
  bucket.starts += 1;
  bucket.startTotalMs += elapsed;
  bucket.startMaxMs = Math.max(bucket.startMaxMs, elapsed);
  // Reservoir sampling (Algorithm R): every start has the same chance of being
  // in the sample however many there are.
  if (bucket.samples.length < PLAYBACK_METRICS_SAMPLE_LIMIT) {
    bucket.samples.push(elapsed);
  } else {
    const random = reporting.reporter?.random ?? Math.random;
    const slot = Math.floor(random() * bucket.starts);
    if (slot < PLAYBACK_METRICS_SAMPLE_LIMIT) bucket.samples[slot] = elapsed;
  }
}

/** The request for `key` was withdrawn (scrolled away, unmounted) before motion: not a start, not a failure. */
export function cancelPlaybackStart(key: string) {
  pendingStarts.delete(key);
}

/** `key`'s player went back to loading after it had shown motion. */
export function beginPlaybackStall(key: string) {
  if (pendingStalls.has(key)) return;
  const playback = playbackOf.get(key);
  if (!playback) return;
  pendingStalls.set(key, { at: Date.now(), surface: playback.surface, kind: playback.kind });
}

/**
 * `key`'s load failed: the buffering it was in is the failure's, counted by its
 * cause, not a stall. Nothing pending is recorded, and the next attempt's
 * motion ends no stall begun by the failed player.
 */
export function cancelPlaybackStall(key: string) {
  pendingStalls.delete(key);
}

/** `key`'s player is playing again, or is gone: the stall ends here either way. */
export function endPlaybackStall(key: string) {
  const pending = pendingStalls.get(key);
  if (!pending) return;
  pendingStalls.delete(key);
  const elapsed = Math.min(Math.max(0, Date.now() - pending.at), PLAYBACK_STALL_LIMIT_MS);
  const bucket = bucketFor(pending.surface, pending.kind);
  bucket.stalls += 1;
  bucket.stallTotalMs += elapsed;
  bucket.stallMaxMs = Math.max(bucket.stallMaxMs, elapsed);
}

/** `key` is finished with: nothing pending on it is recorded. */
export function forgetPlayback(key: string) {
  pendingStarts.delete(key);
  pendingStalls.delete(key);
  playbackOf.delete(key);
}

/**
 * A load on `surface` failed, before motion or mid-play, for `cause`. A failure
 * after the player drew is filed as a `warm` start's.
 */
export function notePlaybackFailure(at: {
  surface: PlaybackSurface;
  kind: PlaybackStartKind;
  cause: VideoLoadFailureCause;
}) {
  bucketFor(at.surface, at.kind).failures[at.cause] += 1;
}

/**
 * The attempts at a clip on `surface` gave up, and the clip is on screen: the
 * reader sees the card, the chip or the poster in its place. Told once per
 * give-up, when it first meets the reader's eye, under the failure's bucket.
 */
export function notePlaybackFailureShown(at: { surface: PlaybackSurface; kind: PlaybackStartKind }) {
  bucketFor(at.surface, at.kind).failures.shown += 1;
}

/** An automatic retry on `surface` showed motion after failures the reader was never shown. */
export function notePlaybackRecovery(at: { surface: PlaybackSurface; kind: PlaybackStartKind }) {
  bucketFor(at.surface, at.kind).failures.recovered += 1;
}

function hasMetrics() {
  for (const bucket of buckets.values()) {
    if (bucketHasMetrics(bucket)) return true;
  }
  return false;
}

/**
 * Sends what has accumulated since the last flush and starts over. Nothing is
 * sent for an empty span, after `PLAYBACK_METRICS_REPORTS_PER_SESSION`, or
 * while no reporter is registered; a send that fails is dropped, never retried.
 */
export function flushPlaybackMetrics() {
  const reporter = reporting.reporter;
  if (!reporter || !hasMetrics() || reporting.sentReports >= PLAYBACK_METRICS_REPORTS_PER_SESSION) return;
  reporting.sentReports += 1;
  const now = Date.now();
  const report = {
    sessionId: session.id,
    app: reporter.app(),
    device: reporter.device(),
    ...sessionWindow(),
    spanMs: Math.max(0, now - session.spanFrom),
    buckets: Array.from(buckets.values()).filter(bucketHasMetrics),
  };
  buckets.clear();
  session.spanFrom = now;
  void reporter.network()
    .catch((): PlaybackNetwork => 'unknown')
    .then((network) => reporter.send({ ...report, device: { ...report.device, network } }))
    .catch(() => undefined);
}

/** Registers the sender and the flush triggers; returns the unregister. */
export function setPlaybackMetricsReporter(reporter: PlaybackMetricsReporter) {
  unregister();
  reporting.reporter = reporter;
  noteWindowWidth(reporter.windowWidth());
  reporting.unsubscribeWindow = reporter.subscribeToWindow(noteWindowWidth);
  reporting.unsubscribeBackground = reporter.subscribeToBackground(flushPlaybackMetrics);
  reporting.timer = setInterval(flushPlaybackMetrics, PLAYBACK_METRICS_FLUSH_INTERVAL_MS);
  return () => {
    if (reporting.reporter !== reporter) return;
    unregister();
  };
}

function unregister() {
  reporting.unsubscribeWindow?.();
  reporting.unsubscribeWindow = null;
  reporting.unsubscribeBackground?.();
  reporting.unsubscribeBackground = null;
  if (reporting.timer) clearInterval(reporting.timer);
  reporting.timer = null;
  reporting.reporter = null;
}

export function readPlaybackMetrics() {
  return {
    sessionId: session.id,
    startedAt: session.startedAt,
    buckets: Array.from(buckets.values()).map((bucket) => ({ ...bucket, samples: bucket.samples.slice(), failures: { ...bucket.failures } })),
    sentReports: reporting.sentReports,
    windowClass: session.windowClass,
    windowChanged: session.windowChanged,
  };
}

export function clearPlaybackMetricsForTests() {
  unregister();
  buckets.clear();
  pendingStarts.clear();
  pendingStalls.clear();
  playbackOf.clear();
  reporting.sentReports = 0;
  session.spanFrom = Date.now();
  session.windowClass = null;
  session.windowChanged = false;
}
