import { SHOWCASE_GRID, showcaseWideMediaCap } from './showcase-feed-view-model';
import { adaptiveGridColumns, windowClassFor, type AdaptiveGrid } from './window-class';

/**
 * How many posts the app's search draws across, by the text size the phone is
 * set to and the window's width. On a phone: two across at the standard sizes;
 * one across at the accessibility sizes, where two-across cards cut a title to
 * a word ("Hyper…") and a count to "0 sav…" (search UX audit, 2026-11-13,
 * finding 13).
 *
 * React Native's fontScale on iOS: Large 1.0, xxxLarge about 1.35, the first
 * accessibility size (AX1) about 1.65. Android's largest standard size is 1.3
 * on most phones and 2.0 since Android 14's nonlinear scaling.
 */
export const SEARCH_POST_GRID_ONE_ACROSS_FONT_SCALE = 1.5;

/**
 * Search's columns at the accessibility text sizes. A phone keeps its one
 * across (379 wide on the Pixel 9a). A wider window keeps its cards wide, 277
 * to 420, half again the two-across card that cut titles on a phone (184), but
 * no longer stretches one card across a tablet, which under the picture cap
 * would be a strip: two unfolded and on a tablet held upright, four held
 * sideways.
 */
export const SEARCH_POST_GRID_LARGE_TEXT: AdaptiveGrid = {
  compact: 1,
  cellWidth: 340,
  insetWidth: 32,
  max: 4,
};

/**
 * At the standard text sizes the search draws its posts as Explore does, and so
 * with Explore's columns (`SHOWCASE_GRID`): two on a phone, three unfolded, four
 * on a tablet held upright, six held sideways.
 */
export function searchPostGridColumns(fontScale: number | undefined, windowWidth = 0): number {
  const largeText = (fontScale ?? 1) >= SEARCH_POST_GRID_ONE_ACROSS_FONT_SCALE;
  return adaptiveGridColumns(windowWidth, largeText ? SEARCH_POST_GRID_LARGE_TEXT : SHOWCASE_GRID);
}

/** A post card's width in the grid: about half, less the gap, or the whole row. */
export function searchPostGridCellWidth(columns: 1 | 2): '100%' | '48%' {
  return columns === 1 ? '100%' : '48%';
}

/** The tallest a phone draws a post's picture in the search, one or two across. */
const SEARCH_POST_PHONE_MAX_MEDIA_HEIGHT = 320;

/**
 * The tallest a post's picture is drawn in a column this wide. A phone keeps
 * its 320. A wider window keeps the phone's tallest shape instead, and never
 * more than half its frame's height (`showcaseWideMediaCap`), as Explore's grid
 * does: under a fixed 320 the wider cards cut tall pictures into strips, and by
 * shape alone a short wide window drew a tall picture nearly as tall as itself.
 */
export function searchPostMaxMediaHeight(columnWidth: number, windowWidth: number, frameHeight?: number): number {
  if (windowClassFor(windowWidth) === 'compact') return SEARCH_POST_PHONE_MAX_MEDIA_HEIGHT;
  return showcaseWideMediaCap(columnWidth, frameHeight);
}
