import { describe, expect, it } from 'vitest';

import {
  AUTOMATIC_VIDEO_RETRY_DELAYS_MS,
  INITIAL_VIDEO_LOAD_RECOVERY,
  VIDEO_LOAD_FAILURE_CAUSES,
  classifyVideoLoadError,
  recoverFromVideoLoadFailure,
  recoverOnManualVideoRetry,
  type VideoLoadFailureCause,
  type VideoLoadRecovery,
} from '../lib/video-load-recovery';
import mobileApiOperationsV1 from '../../contracts/mobile-api-operations-v1.json';

/** Fails a load `times` times in a row on `platform`, returning each answer. */
function failRepeatedly(times: number, platform: string, cause: VideoLoadFailureCause = 'timeout') {
  let recovery: VideoLoadRecovery = INITIAL_VIDEO_LOAD_RECOVERY;
  const answers: Array<ReturnType<typeof recoverFromVideoLoadFailure>> = [];
  for (let index = 0; index < times; index += 1) {
    const answer = recoverFromVideoLoadFailure(recovery, { cause, platform });
    answers.push(answer);
    recovery = answer.recovery;
  }
  return answers;
}

describe('recovering a video load that failed', () => {
  it('tries again by itself after the one slow answer that showed the card, without the cache on iOS', () => {
    // The reproduction: one answer over expo-video's 5-second request limit
    // failed the cached load; the next attempt, uncached, played.
    const [first] = failRepeatedly(1, 'ios');

    expect(first).toEqual({ recovery: { automaticRetries: 1, uncached: true }, retryInMs: AUTOMATIC_VIDEO_RETRY_DELAYS_MS[0] });
  });

  it('tries twice, a moment apart and then longer, before the reader is shown the card', () => {
    const answers = failRepeatedly(4, 'ios');

    expect(answers.map((answer) => answer.retryInMs)).toEqual([500, 2_000, null, null]);
    expect(answers.at(-1)?.recovery).toEqual({ automaticRetries: AUTOMATIC_VIDEO_RETRY_DELAYS_MS.length, uncached: true });
  });

  it('keeps the cache on Android, whose player has no such request limit', () => {
    const answers = failRepeatedly(3, 'android', 'network');

    expect(answers.map((answer) => answer.retryInMs)).toEqual([500, 2_000, null]);
    expect(answers.every((answer) => !answer.recovery.uncached)).toBe(true);
  });

  it.each(['ios', 'android'])('shows the card at once on %s when the 30-second deadline stopped the load', (platform) => {
    const answer = recoverFromVideoLoadFailure(INITIAL_VIDEO_LOAD_RECOVERY, { cause: 'deadline', platform });

    expect(answer.retryInMs).toBeNull();
    expect(answer.recovery.automaticRetries).toBe(0);
    expect(answer.recovery.uncached).toBe(platform === 'ios');
  });

  it('gives a fresh round of retries when the reader presses Retry, still without the cache where it failed', () => {
    const [, , shown] = failRepeatedly(3, 'ios');
    expect(shown.retryInMs).toBeNull();

    const pressed = recoverOnManualVideoRetry(shown.recovery);
    expect(pressed).toEqual({ automaticRetries: 0, uncached: true });
    expect(recoverFromVideoLoadFailure(pressed, { cause: 'timeout', platform: 'ios' }).retryInMs).toBe(500);
  });

  it('never changes the recovery it was given', () => {
    const recovery = { automaticRetries: 1, uncached: false };
    recoverFromVideoLoadFailure(recovery, { cause: 'other', platform: 'ios' });
    recoverOnManualVideoRetry(recovery);

    expect(recovery).toEqual({ automaticRetries: 1, uncached: false });
  });
});

describe('the cause of a player error', () => {
  it.each([
    // iOS: expo-video's PlayerItemLoadException and the system's description.
    ['Failed to load the player item: The request timed out.', 'timeout'],
    ['Failed to load the player item: The Internet connection appears to be offline.', 'network'],
    ['Failed to load the player item: A server with the specified hostname could not be found.', 'network'],
    ['Failed to load the player item: The network connection was lost.', 'network'],
    ['Failed to load the player item: Could not connect to the server.', 'network'],
    ['Failed to load the player item: An SSL error has occurred and a secure connection to the server cannot be made.', 'network'],
    ['Failed to load the player item: The server is not correctly configured.', 'response'],
    // iOS: what reaches JS when the cache loader is answered with something that
    // is not a video (a storage error's JSON, an error page). Its exception has
    // no description of its own, so only its type's name gets through.
    ['Failed to load the player item: The operation couldn’t be completed. (ExpoVideo.VideoCacheUnsupportedFormatException error 1.)', 'response'],
    ['Failed to load the player item: Cannot Open', 'other'],
    // A phone set to another language describes network errors in it.
    ['Failed to load the player item: Se agotó el tiempo de espera de la solicitud.', 'other'],
    // Android: Media3's message and its cause's.
    ['A playback exception has occurred: Source error Response code: 404', 'response'],
    ['A playback exception has occurred: Source error Response code: 504', 'response'],
    ['A playback exception has occurred: Source error java.net.SocketTimeoutException: timeout', 'timeout'],
    ['A playback exception has occurred: Source error java.net.SocketTimeoutException: Read timed out', 'timeout'],
    ['A playback exception has occurred: Source error java.net.UnknownHostException: Unable to resolve host "magicbooklet.com": No address associated with hostname', 'network'],
    ['A playback exception has occurred: Source error java.net.ConnectException: Failed to connect to magicbooklet.com/203.0.113.10:443', 'network'],
    ['A playback exception has occurred: Source error javax.net.ssl.SSLHandshakeException: connection closed', 'network'],
    ['A playback exception has occurred: Source error java.net.SocketException: Software caused connection abort', 'network'],
    ['A playback exception has occurred: Decoder init failed: c2.android.avc.decoder, Format(1, null, video/avc)', 'other'],
    ['A playback exception has occurred: reason unknown', 'other'],
  ] as const)('reads %j as %s', (message, cause) => {
    expect(classifyVideoLoadError(message)).toBe(cause);
  });

  it.each([null, undefined, ''])('reads no message (%j) as other', (message) => {
    expect(classifyVideoLoadError(message)).toBe('other');
  });

  it('names only causes the fleet metrics count, as the operations contract lists them', () => {
    expect(VIDEO_LOAD_FAILURE_CAUSES).toEqual(mobileApiOperationsV1.operations.reportPlaybackMetrics.failureCauses);
  });
});
