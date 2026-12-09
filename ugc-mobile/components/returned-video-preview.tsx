import { useIsFocused } from '@/lib/navigation-hooks';
import { VideoView, type VideoPlayer } from 'expo-video';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';

import { FEED_VIDEO_VIEW_PROPS } from '@/lib/feed-video-view-props';
import { useMediaZoomTileKey, useMediaZoomVideoOffer } from '@/lib/media-zoom-video-offer';
import {
  getReturnedVideoRests, restReturnedVideos, restsHeldByReturnedVideo, returnedVideoPlaysOn, subscribeToReturnedVideoRests,
} from '@/lib/returned-video-rest';
import { usePreviewPlaybackAllowed } from '@/lib/use-preview-playback-allowed';
import {
  acceptVideoReturn, claimReturnedVideoPlayer, getReturningVideoPlayer,
  isVideoLoanHeld, isVideoPlayerOnLoan, lenderUnmounting, peekReturnedVideoPlayer,
  reportReturnedVideoDrawn, subscribeToVideoLoanHolds, subscribeToVideoReturns,
} from '@/lib/video-player-loans';

/**
 * Poster grids acquire no decoder until a viewer actually returns one. The clip
 * a reel hands back carries on in its tile until the grid is next dragged
 * (lib/returned-video-rest.ts).
 */
export function ReturnedVideoPreview({ url }: { url: string }) {
  const tileKey = useMediaZoomTileKey();
  const focused = useIsFocused();
  const returningPlayer = useSyncExternalStore(subscribeToVideoReturns, getReturningVideoPlayer);
  const pending = useSyncExternalStore(
    subscribeToVideoReturns,
    () => tileKey ? peekReturnedVideoPlayer(tileKey, url) : null,
  );
  const lending = useSyncExternalStore(subscribeToVideoLoanHolds, () => Boolean(tileKey && isVideoLoanHeld(tileKey, url)));
  const [held, setHeld] = useState<VideoPlayer | null>(null);
  if (pending && pending !== held) setHeld(pending);
  else if (held && !pending && !lending && (
    !focused || isVideoPlayerOnLoan(held) || (returningPlayer && returningPlayer !== held)
  )) setHeld(null);

  useEffect(() => {
    if (!tileKey) return;
    return acceptVideoReturn(tileKey, url);
  }, [tileKey, url]);

  if (!held || !tileKey) return null;
  return <ReturnedVideoLayer player={held} tileKey={tileKey} url={url} returning={pending === held} />;
}

/**
 * The tile's say over the clip the reel left it: play on or rest, and no more
 * of the progress reports the reel listened to (a tile reads none; the reel
 * asks for them again of a player it is lent). A player the tile holds may
 * have been released under it; its poster is what shows then.
 */
function setPlaying(player: VideoPlayer, playing: boolean) {
  try {
    player.timeUpdateEventInterval = 0;
    if (playing) player.play();
    else player.pause();
  } catch {
    // Already released, or its native side is gone.
  }
}

function ReturnedVideoLayer({ player, tileKey, url, returning }: {
  player: VideoPlayer; tileKey: string; url: string; returning: boolean;
}) {
  const offer = useMediaZoomVideoOffer();
  const previewsAllowed = usePreviewPlaybackAllowed();
  const rests = useSyncExternalStore(subscribeToReturnedVideoRests, getReturnedVideoRests);
  const [restsHeld, setRestsHeld] = useState(rests);
  const restsNow = restsHeldByReturnedVideo(restsHeld, rests, returning);
  if (restsNow !== restsHeld) setRestsHeld(restsNow);
  const playsOn = returnedVideoPlaysOn({ previewsAllowed, restsHeld: restsNow, rests });
  const drawn = useRef(false);
  const release = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    claimReturnedVideoPlayer(tileKey, url);
    if (release.current) clearTimeout(release.current);
    return () => {
      if (lenderUnmounting(player)) return;
      player.pause();
      release.current = setTimeout(() => player.release(), 100);
    };
  }, [player, tileKey, url]);
  // The reel has landed and the clip is the tile's: it carries on, as the
  // owner asked of every section ("the video resumes in small preview",
  // 2026-12-09), or rests on the frame the reel left. Until then it is the
  // reel's to play or to stand still (`handBackVideoPlayer`), and a clip lent
  // to the reel again is the reel's.
  useEffect(() => {
    if (returning || isVideoPlayerOnLoan(player)) return;
    setPlaying(player, playsOn);
  }, [player, playsOn, returning]);
  // The app left, or on Android something came over the page (the shade, a
  // dialog, a Modal: `blur` is the activity's window losing the focus): the
  // clip rests, as the feeds' previews stop there
  // (lib/use-native-preview-playback.ts). It stays at rest when the app is
  // back, as after a drag.
  useEffect(() => {
    const left = AppState.addEventListener('change', (state) => {
      if (state !== 'active') restReturnedVideos();
    });
    const covered = Platform.OS === 'android' ? AppState.addEventListener('blur', restReturnedVideos) : null;
    return () => {
      left.remove();
      covered?.remove();
    };
  }, []);
  useEffect(() => offer?.({ player, url, hasFrame: () => drawn.current, reattach: () => {} }), [offer, player, url]);
  return (
    // On Android expo-video's view answers every touch that reaches it
    // (`VideoView.onTouchEvent`), whatever its own `pointerEvents` says: a tile
    // holding the clip did not open when pressed (Pixel 9a emulator,
    // 2026-12-09). A React view that takes no touches keeps them from it, as
    // the feed preview's frame does (components/feed-video-preview.tsx).
    <View collapsable={false} pointerEvents="none" style={StyleSheet.absoluteFill}>
      <VideoView
        {...FEED_VIDEO_VIEW_PROPS}
        player={player}
        contentFit="cover"
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
        onFirstFrameRender={() => {
          drawn.current = true;
          reportReturnedVideoDrawn(player);
        }}
      />
    </View>
  );
}
