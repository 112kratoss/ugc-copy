import { useIsFocused } from '@/lib/navigation-hooks';
import { VideoView, type VideoPlayer } from 'expo-video';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';

import { useWindowInView } from '@/lib/app-foreground';
import { FEED_VIDEO_VIEW_PROPS } from '@/lib/feed-video-view-props';
import { useMediaZoomTileKey, useMediaZoomVideoOffer } from '@/lib/media-zoom-video-offer';
import {
  getReturnedVideoRests, restsHeldByReturnedVideo, returnedVideoPlaysOn, setReturnedVideoPlaying, subscribeToReturnedVideoRests,
} from '@/lib/returned-video-rest';
import { RETURNED_LONG_CLIP_CHECK_MS, RETURNED_LONG_CLIP_PLAY_ON_SECONDS, returnedLongClipIsSpent } from '@/lib/returned-long-clip';
import { usePreviewPlaybackAllowed } from '@/lib/use-preview-playback-allowed';
import {
  acceptVideoReturn, claimReturnedVideoPlayer, getReturningVideoPlayer,
  isVideoLoanHeld, isVideoPlayerOnLoan, lenderUnmounting, peekReturnedVideoPlayer,
  reportReturnedVideoDrawn, subscribeToVideoLoanHolds, subscribeToVideoReturns,
} from '@/lib/video-player-loans';
import { markVideoPlayerDrawn } from '@/lib/video-player-drawn';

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

/** Where a player's clock stands, or NaN for one already released. */
function playerSeconds(player: VideoPlayer) {
  try {
    return player.currentTime;
  } catch {
    return Number.NaN;
  }
}

/** Whether the player starts over at its end. A player the tile holds may have been released under it. */
function setLooping(player: VideoPlayer, loop: boolean) {
  try {
    player.loop = loop;
  } catch {
    // Already released, or its native side is gone.
  }
}

/** A clip a feed streams only the head of: one it would not loop whole (lib/returned-long-clip.ts). */
function isLongClip(player: VideoPlayer) {
  try {
    return player.duration > RETURNED_LONG_CLIP_PLAY_ON_SECONDS;
  } catch {
    return false;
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
  // A long clip plays on for thirty seconds of itself at most, and never past
  // its end: a short one loops out of the cache, a long one is still being
  // fetched as it plays (lib/returned-long-clip.ts). Then it rests, as after a
  // drag, on the frame it has reached. Each hand-back is its own thirty
  // seconds: a second reel's close finds this layer still mounted.
  const [spent, setSpent] = useState(false);
  if (returning && spent) setSpent(false);
  const playsOn = returnedVideoPlaysOn({ previewsAllowed, restsHeld: restsNow, rests }) && !spent;
  // Paused while the page cannot be seen: the app left or inactive (Control
  // Center, the notification centre, the app switcher), or on Android
  // something over the page (the shade, a dialog, a Modal), as the feeds'
  // clips pause there (lib/use-native-preview-playback.ts). It plays on once
  // the page is back, as a feed's clip does, unless the grid was dragged
  // meanwhile: a clip rested for good by a glance at Control Center read as
  // broken (max review of PR 1057, finding 9). `useWindowInView` reads a grid
  // drawn inside a Modal by its own window.
  const inView = useWindowInView();
  // The clip moves from the hand-back on: the reel plays it into the tile, and
  // the tile carries it on once the reel has gone. Said only from then, the
  // tile's ▶ stood on the moving clip for 0.7 s after the close had landed and
  // then faded (iPhone 17 Pro simulator, 2026-12-10); said from the hand-back,
  // it has gone under the shrinking reel. Told to the tile's corner mark and to
  // a grid that plays a clip of its own (lib/returned-video-rest.ts).
  const moving = playsOn && inView;
  useEffect(() => {
    setReturnedVideoPlaying(tileKey, moving);
  }, [moving, tileKey]);
  useEffect(() => () => setReturnedVideoPlaying(tileKey, false), [tileKey]);
  // A new native view for a player lent to a reel that never took it up (Back
  // during the opening flight): on Android a player draws in one view at a
  // time, and a view it has left does not reclaim it on its own. The feeds'
  // layer does the same (components/feed-video-preview.tsx).
  const [surfaceGeneration, setSurfaceGeneration] = useState(0);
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
    setPlaying(player, playsOn && inView);
  }, [inView, player, playsOn, returning, surfaceGeneration]);
  useEffect(() => {
    if (returning || !playsOn) return undefined;
    // Counted from the frame the reel left it on, as the tile begins to play it.
    const takenAtSeconds = playerSeconds(player);
    // A long clip stops at its end rather than starting over: the reel loops
    // it, and the loop had already gone back to the first frame when the end
    // was heard here, so the tile rested on frame zero (max review of PR 1057,
    // finding 10). A reel that takes it again loops it again (app/viewer.tsx).
    if (isLongClip(player)) setLooping(player, false);
    const spend = () => {
      if (!isVideoPlayerOnLoan(player) && isLongClip(player)) setSpent(true);
    };
    const ended = player.addListener('playToEnd', spend);
    const timer = setInterval(() => {
      if (returnedLongClipIsSpent({ takenAtSeconds, currentSeconds: playerSeconds(player) })) spend();
    }, RETURNED_LONG_CLIP_CHECK_MS);
    return () => {
      ended.remove();
      clearInterval(timer);
    };
  }, [player, playsOn, returning]);
  useEffect(() => offer?.({
    player,
    url,
    hasFrame: () => drawn.current,
    reattach: () => setSurfaceGeneration((generation) => generation + 1),
  }), [offer, player, url]);
  return (
    // On Android expo-video's view answers every touch that reaches it
    // (`VideoView.onTouchEvent`), whatever its own `pointerEvents` says: a tile
    // holding the clip did not open when pressed (Pixel 9a emulator,
    // 2026-12-09). A React view that takes no touches keeps them from it, as
    // the feed preview's frame does (components/feed-video-preview.tsx).
    <View collapsable={false} pointerEvents="none" style={StyleSheet.absoluteFill}>
      <VideoView
        key={surfaceGeneration}
        {...FEED_VIDEO_VIEW_PROPS}
        player={player}
        contentFit="cover"
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
        onFirstFrameRender={() => {
          drawn.current = true;
          markVideoPlayerDrawn(player);
          reportReturnedVideoDrawn(player);
        }}
      />
    </View>
  );
}
