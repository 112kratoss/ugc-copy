import type { VideoPlayer } from 'expo-video';

/**
 * Players that have drawn a frame in a view: a reel's slide, a feed tile, a
 * poster grid's returned clip.
 *
 * A close hands the reel's own player to the tile it lands in only once it has
 * (components/media-zoom.tsx). The tile takes a player handed back as one that
 * is already showing its clip and lifts its poster for it; one handed back
 * before its first frame left the tile bare, with no poster and no spinner,
 * until the clip loaded, and for good if the load stalled (max review of
 * PR 1057, finding 1). A player keeps its source for its whole life, so once
 * drawn it stays drawable; one that fails is kept out by its failure.
 */
const drawn = new WeakSet<VideoPlayer>();

export function markVideoPlayerDrawn(player: VideoPlayer) {
  drawn.add(player);
}

export function hasVideoPlayerDrawn(player: VideoPlayer) {
  return drawn.has(player);
}
