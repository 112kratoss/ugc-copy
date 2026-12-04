/**
 * What a clip that failed to load does next: try again by itself, or show the
 * reader "Video couldn’t load" and its Retry button.
 *
 * Why it tries again (2026-12-04, reproduced on the iPhone simulator through a
 * proxy that held each answer): expo-video's iOS cache loader, which every
 * cached clip plays through, gives each request it makes 5 seconds
 * (`requestTimeoutInterval` in its `ResourceLoaderDelegate.swift`) and fails the
 * whole clip at the first one that runs over. One slow answer, from a cold
 * server function, a slow storage read or a weak network, showed the card,
 * though the same clip played on Retry. AVFoundation's own loader, which an
 * uncached clip plays through, waited out the same 6-second answers and played.
 *
 * So a load that fails is tried again by itself, twice, a moment apart, and on
 * iOS without the cache from then on: a clip that loops downloads again each
 * time round uncached (`cachedVideoSource`), in the reel, a result preview or a
 * feed tile alike, a cost only the clips that failed pay. Only then does the
 * card show. A load stopped by the app's own deadline (`useVideoLoadDeadline`,
 * 30 seconds, in the reel and the result previews; `MEDIA_DISPLAY_DEADLINE_MS`,
 * 15, on a feed tile) is not tried again: the reader has waited long enough,
 * and the card is theirs to press. Pressing Retry starts a new round.
 */

export const VIDEO_LOAD_FAILURE_CAUSES = ['timeout', 'network', 'response', 'deadline', 'other'] as const;

/**
 * Why a load failed, for the fleet metrics (`lib/playback-metrics.ts`):
 * - `timeout`: the player gave up waiting for an answer;
 * - `network`: no connection, or it broke;
 * - `response`: the server answered with something that is not the clip
 *   (an error status, an error page);
 * - `deadline`: no frame within the app's own deadline (30 s in the reel and
 *   the result previews, 15 s on a feed tile);
 * - `other`: anything else the player reported, decoding included.
 */
export type VideoLoadFailureCause = (typeof VIDEO_LOAD_FAILURE_CAUSES)[number];

/** The pause before each automatic retry, in order: their number is the budget. */
export const AUTOMATIC_VIDEO_RETRY_DELAYS_MS = [500, 2_000] as const;

export type VideoLoadRecovery = {
  /** Automatic retries spent since the clip was opened or Retry was last pressed. */
  automaticRetries: number;
  /** Whether attempts from now on skip expo-video's cache (iOS, once a load has failed). */
  uncached: boolean;
};

export const INITIAL_VIDEO_LOAD_RECOVERY: VideoLoadRecovery = { automaticRetries: 0, uncached: false };

/**
 * The source of one attempt: `cached`, the source as its player always reads
 * it, through expo-video's cache, unless this attempt goes around the cache
 * (`uncached`, read when the attempt starts). Only an iPhone's attempts after a
 * failed load do (`recoverFromVideoLoadFailure`). Android never goes around it,
 * so its loops never download the clip again, the cost
 * `__tests__/video-player-cache-coverage.test.ts` holds every player to; an
 * iPhone's uncached loops do, for the clips that failed only.
 */
export function videoAttemptSource<Source extends { useCaching?: boolean }>(cached: Source, uncached: boolean): Source {
  return uncached ? { ...cached, useCaching: false } : cached;
}

/**
 * After a failed load: the recovery to carry on with, and the wait before the
 * next attempt starts by itself, or null where the reader is shown the card.
 */
export function recoverFromVideoLoadFailure(
  recovery: VideoLoadRecovery,
  failure: { cause: VideoLoadFailureCause; platform: string },
): { recovery: VideoLoadRecovery; retryInMs: number | null } {
  // Every later attempt on iOS goes around the cache loader that failed this one.
  const uncached = recovery.uncached || failure.platform === 'ios';
  const delay = failure.cause === 'deadline' ? undefined : AUTOMATIC_VIDEO_RETRY_DELAYS_MS[recovery.automaticRetries];
  if (delay === undefined) return { recovery: { ...recovery, uncached }, retryInMs: null };
  return { recovery: { automaticRetries: recovery.automaticRetries + 1, uncached }, retryInMs: delay };
}

/** The reader pressed Retry: a fresh round of automatic retries, still around the cache where it failed. */
export function recoverOnManualVideoRetry(recovery: VideoLoadRecovery): VideoLoadRecovery {
  return { automaticRetries: 0, uncached: recovery.uncached };
}

// `unsupportedformat`: expo-video's iOS cache loader fails an answer that is not
// video (a storage error's JSON, an error page) with
// VideoCacheUnsupportedFormatException, which reaches JS only by its type's
// name: "The operation couldn’t be completed.
// (ExpoVideo.VideoCacheUnsupportedFormatException error 1.)".
const RESPONSE_PATTERN = /mime ?type|response code|status code|http status|invalidresponsecode|bad http|not correctly configured|unsupportedformat/i;
const TIMEOUT_PATTERN = /timed out|time out|timeout/i;
const NETWORK_PATTERN = new RegExp([
  'offline',
  'network connection',
  'not connected',
  'could not connect',
  'cannot connect',
  'unable to connect',
  'failed to connect',
  // Android: "Software caused connection abort".
  'connection (?:was )?(?:lost|reset|refused|abort(?:ed)?|closed)',
  'hostname could not be found',
  'unable to resolve host',
  'unknownhost',
  'no address associated',
  'network is unreachable',
  'secure connection',
  'ssl',
].join('|'), 'i');

/**
 * The cause of a player error, read from expo-video's message. iOS sends
 * "Failed to load the player item: " and the system's description of the
 * error, which is in the phone's language for network errors, so a phone set
 * to another language reports those as `other`. Android sends "A playback
 * exception has occurred: " and Media3's message with its cause's, in English.
 */
export function classifyVideoLoadError(message: string | null | undefined): Exclude<VideoLoadFailureCause, 'deadline'> {
  if (!message) return 'other';
  // Checked first: an error page's description can mention a timeout or a connection.
  if (RESPONSE_PATTERN.test(message)) return 'response';
  if (TIMEOUT_PATTERN.test(message)) return 'timeout';
  if (NETWORK_PATTERN.test(message)) return 'network';
  return 'other';
}
