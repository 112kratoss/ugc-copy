import { useEffect, useState } from 'react';
import type { VideoPlayer, VideoPlayerStatus } from 'expo-video';

import { markVideoPlayerFailed } from './video-player-failures';

/**
 * Stop a stalled native transport: no frame 30 seconds after the load began.
 * A load stopped here is not tried again by itself (lib/video-load-recovery.ts):
 * the reader has waited long enough, and Retry is theirs to press.
 *
 * The player is marked failed (lib/video-player-failures.ts) before it is
 * emptied: emptied, its status reads `idle`, then `readyToPlay` once paused
 * with no item on iOS, and nothing else would say it failed.
 */
export function useVideoLoadDeadline(player: VideoPlayer, status: VideoPlayerStatus) {
  const [timedOutPlayer, setTimedOutPlayer] = useState<VideoPlayer | null>(null);
  const timedOut = timedOutPlayer === player;
  useEffect(() => {
    if (timedOut || (status !== 'loading' && status !== 'idle')) return;
    const timer = setTimeout(() => {
      markVideoPlayerFailed(player, 'deadline');
      setTimedOutPlayer(player);
      player.pause();
      void player.replaceAsync(null).catch(() => undefined);
    }, 30_000);
    return () => clearTimeout(timer);
  }, [player, status, timedOut]);
  return timedOut;
}
