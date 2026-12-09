import { videoPlaybackSurfaceOf, type VideoPlaybackAllowance } from '@/lib/media-performance';
import { getShowcaseFeedStreamUrl, getShowcasePreviewMediaItems } from '@/lib/showcase-media';
import { orderVideoTilesByPlacement, type VideoTilePlacement } from '@/lib/showcase-video-placement';
import type { ShowcaseFeedItem } from '@/lib/types';

export function isTextOnlyShowcasePost(item: ShowcaseFeedItem) {
  return (item.category === 'text' || item.postFormat === 'text') && !item.mediaUrl;
}

export function getShowcasePostDisplayText(item: ShowcaseFeedItem) {
  return item.body.trim() || item.prompt.trim() || item.title.trim() || 'Community post';
}

export function isShowcaseVideoPreviewCandidate(item: ShowcaseFeedItem) {
  return Boolean(item.mediaUrl) && (item.mediaKind === 'video' || item.category === 'video');
}

/**
 * Whether a feed tile's cover is actually streaming rather than showing its
 * poster — which is what decides if the corner play badge still belongs.
 *
 * The badge wears the system's play control: a filled triangle in a circle.
 * Playing video asks a custom player to "reference the behavior and interface
 * of the system video player", because "a custom experience that diverges
 * slightly from the system-provided experience can cause frustration". A play
 * control drawn over a video that is already playing is exactly that divergence
 * — so the badge marks a poster, and disappears once the poster does.
 *
 * Election is not enough on its own: a card can win the autoplay slot and still
 * show its poster forever when the server decided this item is poster-only
 * (`feedStreamUrl` null), and Reduce Motion turns every activation off. Both
 * cases have to keep the badge, which is why the caller passes `active` already
 * resolved against the motion preference.
 */
export function isShowcaseCoverVideoStreaming(item: ShowcaseFeedItem, active: boolean) {
  return active && showcaseCoverStreamsInFeed(item);
}

/**
 * Whether a feed has anything to play in this tile. The server leaves some
 * clips a poster (`feedStreamUrl` null: a clip just posted whose small copy is
 * not ready, one over the length ceiling with no teaser), and such a tile
 * neither streams nor takes a reel's player back.
 */
export function showcaseCoverStreamsInFeed(item: ShowcaseFeedItem) {
  const cover = getShowcasePreviewMediaItems(item)[0];
  return Boolean(cover && cover.mediaKind === 'video' && getShowcaseFeedStreamUrl(cover));
}

/**
 * Picks which visible videos may play, holding the ones already playing.
 *
 * `items` arrives in feed order, so "first qualified" means topmost on screen,
 * not most visible — `ViewToken` carries `isViewable` and nothing finer, so
 * there is no visible fraction to rank by without measuring layout ourselves.
 * Promoting purely by position would therefore let a video entering at the top
 * edge take the slot from one the reader is actually watching.
 *
 * So an id in `currentActiveIds` keeps its slot for as long as it stays
 * qualified, and positional order only fills the slots left over. Because
 * viewability is thresholded, "still qualified" means "still substantially on
 * screen" rather than "not yet completely gone".
 *
 * A screen that does measure its tiles passes `placementOf`, and the slots are
 * then offered in the order `orderVideoTilesByPlacement` gives: a playing clip
 * keeps its slot while most of it is in view, a clip an edge has cut off gives
 * it to one in full view, and the clip in full view nearest the middle of the
 * screen is promoted ahead of the topmost. A tile it cannot measure (null) is
 * placed as the feed orders it, so with none measured this is the rule above.
 *
 * `openedId` is the video whose post the reader opened from its tile and has
 * not scrolled away from since (`opened`, lib/showcase-feed-activation.ts,
 * which takes only a tile that has something to play, and lets it go at a
 * drag or once the tile is off screen). It is offered
 * its surface's slot before any other, in the report or not, cut off or
 * whole: the reel closes into that tile, and it is the one the reader is
 * looking at when the grid is back.
 *
 * Each surface spends its own allowance (`VideoPlaybackAllowance`), which is
 * what lets Home's shelf and its feed play at the same time instead of one
 * silencing the other: the shelf's cards come first in `items`, but they draw
 * on a budget the feed's cards cannot touch, so order starves neither. A feed
 * with no shelf over it passes `SHOWCASE_PLAYBACK_ALLOWANCE` and behaves
 * exactly as it did when this took a single number.
 */
export function selectActiveShowcaseVideoIds(
  items: ShowcaseFeedItem[],
  allowance: VideoPlaybackAllowance,
  currentActiveIds: string[] = [],
  placementOf?: (item: ShowcaseFeedItem) => VideoTilePlacement | null,
  openedId: string | null = null,
) {
  const qualified: string[] = [];
  const qualifiedItems = new Map<string, ShowcaseFeedItem>();
  for (const item of items) {
    if (!isShowcaseVideoPreviewCandidate(item)) continue;
    qualified.push(item.id);
    qualifiedItems.set(item.id, item);
  }

  // Spent per surface, held ids first: a clip that is playing keeps its slot,
  // and only what is left of that surface's allowance is promoted into.
  const left = { ...allowance };
  const take = (id: string) => {
    const surface = videoPlaybackSurfaceOf(id);
    if (left[surface] <= 0) return false;
    left[surface] -= 1;
    return true;
  };

  const order = placementOf
    ? orderVideoTilesByPlacement(qualified, currentActiveIds, (id) => placementOf(qualifiedItems.get(id)!))
    : [
      ...currentActiveIds.filter((id) => qualified.includes(id)),
      ...qualified.filter((id) => !currentActiveIds.includes(id)),
    ];
  const offered = openedId ? [openedId, ...order.filter((id) => id !== openedId)] : order;
  const won = offered.filter(take);
  // The clips that keep their slot first and in their own order, so an
  // election that changes nothing returns the list it was given.
  const kept = currentActiveIds.filter((id) => won.includes(id));
  return [...kept, ...won.filter((id) => !kept.includes(id))];
}

/**
 * Picks the feed videos that keep a paused, loaded player beside the playing one.
 *
 * The feed reports viewability as it settles. `viewableIds` are the cards of
 * the last report that had any viewable card and `anchorIds` the videos it
 * chose to play; the caller keeps both through the empty reports that arrive
 * mid-scroll, between two cards. `activeIds` are the videos playing right now.
 *
 * Kept ready:
 * - an anchor that is not playing at this moment — the video being scrolled
 *   away from, which holds its frame and resumes if the reader comes back;
 * - the nearest video after the anchor (after the viewable cards when no video
 *   anchors them), where a forward scroll lands;
 * - the nearest video before it, where a scroll back lands.
 *
 * Only the two neighbours count against `limit`, so one anchor means at most
 * `limit + 1` players. Anchoring on the chosen video, not on whatever happens
 * to be viewable, is what carries the destination's player through the middle
 * of a scroll: deriving from a moment when the anchor is merely on screen once
 * spent a neighbour slot on it, released the player the reader was heading to,
 * and rebuilt it on arrival.
 */
export function selectPreparedShowcaseVideoIds(
  items: ShowcaseFeedItem[],
  { viewableIds, anchorIds, activeIds }: { viewableIds: string[]; anchorIds: string[]; activeIds: string[] },
  limit = 2,
) {
  const indexOf = (id: string) => items.findIndex((item) => item.id === id);
  const anchorIndices = anchorIds.map(indexOf).filter((index) => index !== -1);
  const rangeIndices = anchorIndices.length
    ? anchorIndices
    : viewableIds.map(indexOf).filter((index) => index !== -1);
  if (!rangeIndices.length) return [];

  const start = Math.min(...rangeIndices);
  const end = Math.max(...rangeIndices);
  const ahead = items.slice(end + 1).find(isShowcaseVideoPreviewCandidate)?.id;
  const behind = items.slice(0, start).reverse().find(isShowcaseVideoPreviewCandidate)?.id;
  const held = anchorIndices.map((index) => items[index].id);
  const neighbours = [ahead, behind]
    .filter((id): id is string => typeof id === 'string')
    .slice(0, Math.max(0, limit));

  return [...new Set([...held, ...neighbours])].filter((id) => !activeIds.includes(id));
}
