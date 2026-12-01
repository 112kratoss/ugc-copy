/**
 * Keeping the reader's place in a masonry grid when the window's width changes:
 * a fold or an unfold, a turn, a split-screen divider dragged. A new width gives
 * the grid new columns or new tile sizes, FlashList places every tile again, and
 * the list stays at the same offset, which now shows other posts (the grid turns
 * `maintainVisibleContentPosition` off; Explore says why).
 *
 * So the grid notes, at every scroll, which post is at the top of the screen and
 * how far below the top of the list's window its tile starts; after a new width
 * it is scrolled to wherever that tile now starts, less the same distance.
 */

/** What the place needs of a list. FlashList's handle has all four. */
export type ResizePlaceList = {
  getFirstVisibleIndex: () => number;
  getLayout: (index: number) => { y: number } | undefined;
  getFirstItemOffset: () => number;
  getAbsoluteLastScrollOffset: () => number;
};

/** The post at the top of the screen, and where its tile starts on screen (it may be above it, negative). */
export type ResizePlaceAnchor = { id: string; top: number };

/**
 * The post to keep in view, or none while the list is at its top: at the top a
 * new width keeps it at the top, which the list does by itself.
 */
export function readResizePlaceAnchor(
  list: ResizePlaceList,
  cards: ReadonlyArray<{ id: string }>,
): ResizePlaceAnchor | null {
  const offset = list.getAbsoluteLastScrollOffset();
  if (!(offset > 0)) return null;
  const index = list.getFirstVisibleIndex();
  const card = index >= 0 ? cards[index] : undefined;
  const layout = card ? list.getLayout(index) : undefined;
  if (!card || !layout) return null;
  return { id: card.id, top: layout.y + list.getFirstItemOffset() - offset };
}

/** Where the list has to be for the anchor's tile to start where it did, or null when its post is gone. */
export function resizePlaceOffset(
  anchor: ResizePlaceAnchor,
  list: ResizePlaceList,
  cards: ReadonlyArray<{ id: string }>,
): number | null {
  const index = cards.findIndex((card) => card.id === anchor.id);
  if (index < 0) return null;
  const layout = list.getLayout(index);
  if (!layout) return null;
  return Math.max(0, layout.y + list.getFirstItemOffset() - anchor.top);
}
