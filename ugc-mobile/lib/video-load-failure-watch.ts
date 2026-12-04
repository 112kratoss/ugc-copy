import type { VideoPlayer } from 'expo-video';

import { classifyVideoLoadError, type VideoLoadFailureCause } from './video-load-recovery';
import { markVideoPlayerFailed, videoPlayerFailure } from './video-player-failures';

/**
 * How long a player found failed on subscribing waits for the statusChange
 * that says why: that event is usually only milliseconds behind.
 */
export const VIDEO_FAILURE_EVENT_WAIT_MS = 250;

/**
 * Tells `onFailure` once, with the cause its error names, that `player` failed.
 * Returns the unsubscribe.
 *
 * A player can fail before anything listens to it: its status already reads
 * `error` while the statusChange carrying the error is still on its way to JS.
 * On the iOS simulator a refused connection failed 10 to 77 ms after the player
 * was made, ahead of the screen's effect (2026-12-04), and filing that as
 * `other` would hide the very network failures the fleet counts are for. So a
 * player found failed waits a moment for its event, and is `other` only if
 * none comes.
 *
 * The failure is marked on the player (lib/video-player-failures.ts), and a
 * player marked failed before this subscribed is told at once, by the cause
 * marked: a failed player's status does not stay `error` (expo-video's iOS
 * buffer observers can set `loading` after it, and the load deadline leaves the
 * player `idle`), so a later subscriber, such as the reel adopting a tile's
 * player, would otherwise hear nothing, or only `other`.
 */
export function watchVideoLoadFailure(
  player: Pick<VideoPlayer, 'status' | 'addListener'>,
  onFailure: (cause: VideoLoadFailureCause) => void,
): () => void {
  let settled = false;
  let fallback: ReturnType<typeof setTimeout> | null = null;
  const settle = (cause: VideoLoadFailureCause) => {
    if (settled) return;
    settled = true;
    if (fallback) clearTimeout(fallback);
    markVideoPlayerFailed(player, cause);
    onFailure(cause);
  };
  const subscription = player.addListener('statusChange', (event) => {
    if (event.status === 'error') settle(classifyVideoLoadError(event.error?.message));
  });
  const known = videoPlayerFailure(player);
  if (known) settle(known);
  else if (player.status === 'error') fallback = setTimeout(() => settle('other'), VIDEO_FAILURE_EVENT_WAIT_MS);
  return () => {
    settled = true;
    if (fallback) clearTimeout(fallback);
    subscription.remove();
  };
}
