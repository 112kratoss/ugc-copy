/**
 * Where a video tile sits in the room a grid's reader can see, and the order
 * that gives the grid's videos for its playing slot.
 *
 * A list says of a tile only that it is viewable or not (`ViewToken`), so the
 * election used to take the topmost viewable video and hold it for as long as
 * it stayed viewable: more than half of it on screen. On Explore that left a
 * clip at the top playing on with half of it gone under the status bar, beside
 * a whole clip in the middle of the screen showing its poster (the owner's
 * recording, 2026-12-09: "the placement of the autoplay in general can also be
 * improved"). A screen that can measure its tiles says how each one sits, and
 * the election reads that here.
 */
export interface VideoTilePlacement {
  /**
   * How much of the tile's picture is in the room, 0 to 1. A picture taller
   * than the room is whole once it fills it.
   */
  visible: number;
  /** How far the picture's middle is from the room's middle, in room heights. */
  offCentre: number;
}

/**
 * A playing clip keeps its slot while this much of it is in view: a clip the
 * reader is watching does not lose its place to a neighbour for an edge.
 */
export const VIDEO_TILE_HOLD_VISIBLE = 0.75;

/**
 * And a clip takes the slot from one cut off further than that only when it is
 * in view this much itself: all of it, give or take an edge. The gap between
 * the two is what keeps a small scroll from handing the slot back and forth.
 */
export const VIDEO_TILE_FULL_VISIBLE = 0.9;

/**
 * `tile` and `room` along the list's scroll axis, in the same coordinates. The
 * room is the list's window less what is drawn over it (the status bar's
 * scrim, the dock). Null for a tile or a room without a height: nothing can be
 * said of it, and the election leaves it where the feed put it.
 */
export function videoTilePlacement(
  tile: { top: number; height: number },
  room: { top: number; bottom: number },
): VideoTilePlacement | null {
  const roomHeight = room.bottom - room.top;
  if (!(tile.height > 0) || !(roomHeight > 0)) return null;
  const inView = Math.max(0, Math.min(tile.top + tile.height, room.bottom) - Math.max(tile.top, room.top));
  return {
    visible: Math.min(1, inView / Math.min(tile.height, roomHeight)),
    offCentre: Math.abs(tile.top + tile.height / 2 - (room.top + roomHeight / 2)) / roomHeight,
  };
}

/** What is read of a list to place one of its cells in its window. FlashList's own handle has all of it. */
export interface CellWindowList<Card> {
  props: { data?: ReadonlyArray<Card> | null };
  getLayout(index: number): { y: number; height: number } | undefined;
  getFirstItemOffset(): number;
  getAbsoluteLastScrollOffset(): number;
  getWindowSize(): { height: number };
}

/**
 * Whether the cell of the card `isCard` picks out has any part in the list's
 * window, as the list stands when it is asked. The whole window, with what is
 * drawn over it: this is for telling a tile that has gone from one the reader
 * may still be looking at, and a part under the dock is not gone.
 *
 * Null where that cannot be said: no list, no such card in its data, a cell
 * not laid out, or a window without a height.
 */
export function listCellOnScreen<Card>(
  list: CellWindowList<Card> | null | undefined,
  isCard: (card: Card) => boolean,
): boolean | null {
  const data = list?.props.data;
  if (!list || !data) return null;
  const index = data.findIndex(isCard);
  if (index === -1) return null;
  // The cell first: a FlashList not laid out yet has none, and throws when
  // asked for its window.
  const cell = list.getLayout(index);
  if (!cell || !(cell.height > 0)) return null;
  const windowHeight = list.getWindowSize().height;
  if (!(windowHeight > 0)) return null;
  // A cell's place is counted from the first cell's, under the header.
  const top = list.getFirstItemOffset() + cell.y;
  const offset = list.getAbsoluteLastScrollOffset();
  return top + cell.height > offset && top < offset + windowHeight;
}

/**
 * The order the playing slots are offered in. `ids` are the viewable videos in
 * feed order and `heldIds` the ones playing now:
 *
 * 1. a playing clip still mostly in view (`VIDEO_TILE_HOLD_VISIBLE`), or one
 *    that cannot be measured: it keeps its slot, as it always has;
 * 2. the other clips in full view (`VIDEO_TILE_FULL_VISIBLE`), the nearest the
 *    middle of the room first, where the reader is looking once a scroll rests;
 * 3. a playing clip an edge has cut off: it plays on only where nothing whole
 *    can take its place;
 * 4. the rest, the one most in view first, and one that cannot be measured last.
 *
 * Ties keep the feed's order, and with no tile measured at all this is the old
 * order: the playing ones, then the feed.
 */
export function orderVideoTilesByPlacement(
  ids: readonly string[],
  heldIds: readonly string[],
  placementOf: (id: string) => VideoTilePlacement | null,
): string[] {
  const held = heldIds.filter((id) => ids.includes(id));
  const placed = new Map(ids.map((id) => [id, placementOf(id)]));
  const holds = (id: string) => {
    const placement = placed.get(id);
    return !placement || placement.visible >= VIDEO_TILE_HOLD_VISIBLE;
  };
  const whole = (id: string) => (placed.get(id)?.visible ?? 0) >= VIDEO_TILE_FULL_VISIBLE;
  const others = ids.filter((id) => !held.includes(id));

  return [
    ...held.filter(holds),
    // `sort` is stable: two clips side by side keep the feed's order.
    ...others.filter(whole).sort((left, right) => placed.get(left)!.offCentre - placed.get(right)!.offCentre),
    ...held.filter((id) => !holds(id)),
    ...others.filter((id) => !whole(id)).sort((left, right) => (placed.get(right)?.visible ?? -1) - (placed.get(left)?.visible ?? -1)),
  ];
}
