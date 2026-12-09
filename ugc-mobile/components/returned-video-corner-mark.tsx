import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useMediaZoomTileKey } from '@/lib/media-zoom-video-offer';
import { isReturnedVideoPlaying, subscribeToReturnedVideoPlaying } from '@/lib/returned-video-rest';

/** Out quickly as the clip starts to move under it, back gently once it rests. */
const HIDE_MS = 120;
const SHOW_MS = 180;

const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

/**
 * A poster tile's ▶ (a creator's grid, Profile's Saved, a search pin). It says
 * "this is a clip, tap to play it", which is not true of a clip already playing
 * in the tile: the one a closing reel handed back (components/returned-video-
 * preview.tsx). It stands aside while that clip moves and comes back as the
 * clip rests, so the tile reads as the reel shrunk into it and nothing more
 * (max review of PR 1057, finding 3). Outside a zoom tile it simply shows.
 */
export function ReturnedVideoCornerMark({ children }: { children: ReactNode }) {
  const tileKey = useMediaZoomTileKey();
  const playing = useSyncExternalStore(subscribeToReturnedVideoPlaying, () => isReturnedVideoPlaying(tileKey));
  const opacity = useSharedValue(playing ? 0 : 1);
  useEffect(() => {
    opacity.set(withTiming(playing ? 0 : 1, { duration: playing ? HIDE_MS : SHOW_MS, easing: Easing.out(Easing.quad) }));
  }, [opacity, playing]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <Animated.View pointerEvents="none" style={[FILL, style]}>
      {children}
    </Animated.View>
  );
}
