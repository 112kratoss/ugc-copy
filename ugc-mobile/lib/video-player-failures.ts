import type { VideoLoadFailureCause } from './video-load-recovery';

/**
 * Players whose load has failed, by cause, for as long as each player lives.
 *
 * A failed player does not keep saying so. On iOS expo-video's observers set
 * `loading` when the item's buffer empties or stops looking likely to keep up,
 * with no check that the item failed (VideoPlayerObserver.swift in 55.0.21),
 * and a player the load deadline emptied reads `idle`, then `readyToPlay` once
 * it is paused with no item (iPhone 17 Pro simulator, 2026-12-04). So whether a
 * player failed is asked here, never of its status alone: a failed player read
 * as healthy was handed back to its feed tile, which took its poster away and
 * showed an empty surface with no Retry (re-review of PR 1038).
 *
 * Marked by whatever learns of the failure (`watchVideoLoadFailure`,
 * `useVideoLoadDeadline`), and read by everything that decides whether a player
 * may be lent, adopted or handed back (lib/video-player-loans.ts).
 */
let failures = new WeakMap<object, VideoLoadFailureCause>();

/** The player's load failed, for `cause`. The first cause stands. */
export function markVideoPlayerFailed(player: object, cause: VideoLoadFailureCause): void {
  if (!failures.has(player)) failures.set(player, cause);
}

/** Why the player's load failed, or null when it has not. */
export function videoPlayerFailure(player: object): VideoLoadFailureCause | null {
  return failures.get(player) ?? null;
}

/** Test support: forgets every failure, for tests that share one fake player. */
export function resetVideoPlayerFailures(): void {
  failures = new WeakMap();
}
