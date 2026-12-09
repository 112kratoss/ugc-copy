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
