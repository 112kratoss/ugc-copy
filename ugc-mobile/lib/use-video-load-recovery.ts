import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import {
  INITIAL_VIDEO_LOAD_RECOVERY,
  recoverFromVideoLoadFailure,
  recoverOnManualVideoRetry,
  type VideoLoadFailureCause,
  type VideoLoadRecovery,
} from './video-load-recovery';

type Round = {
  /** The clip these loads are for. */
  subject: string;
  recovery: VideoLoadRecovery;
  /** When the next attempt starts by itself, or null when none will. */
  retryInMs: number | null;
};

function freshRound(subject: string): Round {
  return { subject, recovery: INITIAL_VIDEO_LOAD_RECOVERY, retryInMs: null };
}

/**
 * One clip's loads, attempt after attempt, by the rules of
 * `lib/video-load-recovery.ts`: which attempt is on, whether it goes around
 * expo-video's cache, and whether the next one starts by itself.
 *
 * `play()` cannot revive a failed native source, so each attempt is a
 * component keyed by `attempt` that builds its own player, reading `uncached`
 * when it starts. While `retrying`, the failed attempt keeps its sparkles up
 * instead of "Video couldn’t load": the next attempt is on its way.
 *
 * `subject` names the clip, for a screen that shows one clip after another in
 * the same place: a Home feed cell recycled for another post, or a tile that
 * let its player go and wants it again. A new subject starts a fresh round,
 * through the cache, with any retry the clip before had pending dropped.
 * `attempt` keeps counting across subjects, so no attempt key is used twice.
 */
export function useVideoLoadRecovery(subject = '') {
  const [attempt, setAttempt] = useState(0);
  const [round, setRound] = useState(() => freshRound(subject));
  // Set during render, so the new clip's first frame already reads its own
  // round (React's "storing information from previous renders").
  if (round.subject !== subject) setRound(freshRound(subject));

  // What the callbacks read: an attempt's events can arrive before a render.
  const subjectRef = useRef(subject);
  const recoveryRef = useRef(INITIAL_VIDEO_LOAD_RECOVERY);
  useLayoutEffect(() => {
    if (subjectRef.current === subject) return;
    subjectRef.current = subject;
    recoveryRef.current = INITIAL_VIDEO_LOAD_RECOVERY;
  }, [subject]);

  useEffect(() => {
    if (round.retryInMs === null) return;
    const timer = setTimeout(() => {
      setRound((current) => ({ ...current, retryInMs: null }));
      setAttempt((value) => value + 1);
    }, round.retryInMs);
    return () => clearTimeout(timer);
  }, [round]);

  /**
   * The attempt on failed, for `cause`. Answers whether the reader is shown
   * the card: no attempt starts by itself. Stable, so an attempt's player
   * listeners stay subscribed across renders.
   */
  const fail = useCallback((cause: VideoLoadFailureCause) => {
    const next = recoverFromVideoLoadFailure(recoveryRef.current, { cause, platform: Platform.OS });
    recoveryRef.current = next.recovery;
    setRound({ subject: subjectRef.current, recovery: next.recovery, retryInMs: next.retryInMs });
    return { shown: next.retryInMs === null };
  }, []);

  /** Retry pressed: the next attempt now, with a fresh round of automatic retries behind it. */
  const retry = useCallback(() => {
    recoveryRef.current = recoverOnManualVideoRetry(recoveryRef.current);
    setRound({ subject: subjectRef.current, recovery: recoveryRef.current, retryInMs: null });
    setAttempt((value) => value + 1);
  }, []);

  return { attempt, uncached: round.recovery.uncached, retrying: round.retryInMs !== null, fail, retry };
}
