import type { VideoPlayer } from 'expo-video';

import { markVideoMovedByReader, wasVideoMovedByReader } from '@/lib/reader-video-moves';

/**
 * A new URL for the same media must preserve the viewer's playback decision.
 * Returns whether playback was requested on the new player.
 */
export function restoreVideoPlayback(
  player: VideoPlayer,
  previous: VideoPlayer | null,
  autoPlay: boolean,
  allowed: boolean,
): boolean {
  if (previous) {
    player.currentTime = previous.currentTime;
    // A place the reader dragged or tapped the clip to stays theirs on the new
    // player, so a tile the reel closes into does not count it as watched.
    if (wasVideoMovedByReader(previous)) markVideoMovedByReader(player);
    player.muted = previous.muted;
    player.volume = previous.volume;
    player.playbackRate = previous.playbackRate;
  }
  // Set this last: changing playbackRate can start AVPlayer on iOS.
  const resume = allowed && (previous ? wantsPlayback(previous) : autoPlay);
  if (resume) player.play();
  else player.pause();
  return resume;
}

/**
 * The replaced player's own request. `playing` turns true only once the native
 * player renders, so a player still loading (the viewer re-signs its source
 * about a second after opening) or one that failed reports `false` while its
 * request stands. Only a player that was ready and not playing had actually
 * been stopped; explicit pauses and the background gate arrive as `allowed`.
 */
function wantsPlayback(previous: VideoPlayer): boolean {
  return previous.playing || previous.status !== 'readyToPlay';
}

/**
 * Where a player had got to, for the attempt that takes over from it when it
 * fails (lib/use-video-load-recovery.ts); 0 when it cannot say: released, or
 * no clock yet.
 */
export function playbackPositionOf(player: Pick<VideoPlayer, 'currentTime'>): number {
  try {
    const seconds = player.currentTime;
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  } catch {
    return 0;
  }
}
