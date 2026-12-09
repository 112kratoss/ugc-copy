/**
 * When a clip that a closing reel handed back to a poster tile comes to rest.
 *
 * A grid of posters (Profile's Saved, a creator's posts) plays nothing by
 * itself. The one clip the reader has just watched is the exception: the reel
 * shrinks into its tile and the clip carries on there
 * (components/returned-video-preview.tsx), as it does in a feed, so the close
 * is one motion and not a clip stopped on a frame. It rests on the frame it has
 * reached once the reader moves the grid: a clip scrolled out of sight would go
 * on decoding, and the feeds give the tile they opened its slot for exactly as
 * long (`opened` in lib/showcase-feed-activation.ts).
 *
 * The grids say that a drag has begun (`restReturnedVideos`); a tile counts the
 * drags since its clip came back. Free of React Native: its tests need none.
 */

let rests = 0;
const listeners = new Set<() => void>();

/** The reader has begun to drag a grid of poster tiles. */
export function restReturnedVideos() {
  rests += 1;
  listeners.forEach((listener) => listener());
}

export function subscribeToReturnedVideoRests(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** How many drags there have been: a tile compares the figure, never reads it. */
export function getReturnedVideoRests() {
  return rests;
}

/**
 * The figure a tile holds its clip to. While the reel is still handing the clip
 * back it follows the count, so a drag from before the close rests nothing;
 * from the landing on it stands, and the next drag is one more than it.
 */
export function restsHeldByReturnedVideo(held: number, current: number, returning: boolean) {
  return returning ? current : held;
}

/**
 * The poster tiles whose returned clip is playing now, by tile key
 * (`zoomTileKey`, lib/video-player-loans.ts). Read by the tile's corner mark,
 * which keeps its ▶ off a moving clip (components/returned-video-corner-mark.tsx),
 * and by a grid that plays a clip of its own: a creator's grid plays one with
 * no poster, and stands aside while a returned clip plays, so one clip moves at
 * a time (max review of PR 1057, findings 3 and 11). A screen that loses the
 * focus lets its returned clip go, so at most one plays anywhere.
 */
const playingTiles = new Set<string>();
const playingListeners = new Set<() => void>();

export function setReturnedVideoPlaying(tileKey: string, playing: boolean) {
  if (playingTiles.has(tileKey) === playing) return;
  if (playing) playingTiles.add(tileKey);
  else playingTiles.delete(tileKey);
  playingListeners.forEach((listener) => listener());
}

export function subscribeToReturnedVideoPlaying(listener: () => void) {
  playingListeners.add(listener);
  return () => {
    playingListeners.delete(listener);
  };
}

export function isReturnedVideoPlaying(tileKey: string | null) {
  return tileKey !== null && playingTiles.has(tileKey);
}

export function isAnyReturnedVideoPlaying() {
  return playingTiles.size > 0;
}

/**
 * Whether the clip handed back to a poster tile plays on there: where preview
 * clips may play at all (Settings → Playback, Reduce Motion), until the grid is
 * next dragged.
 */
export function returnedVideoPlaysOn({ previewsAllowed, restsHeld, rests: current }: {
  previewsAllowed: boolean;
  restsHeld: number;
  rests: number;
}) {
  return previewsAllowed && restsHeld === current;
}
