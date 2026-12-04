/**
 * How wide the app's window is, as one of three classes, and what a grid does
 * at each (foldables and tablets plan, `archive/foldables-and-tablets-2026-12-01/`
 * in the parent folder).
 *
 * The breakpoints are Material's window size classes: compact under 600, medium
 * from 600, expanded from 840 (dp on Android, points on iOS). The class is read
 * from the window, never from the device: half of a tablet in split screen is
 * compact, an unfolded foldable is medium, a tablet held sideways is expanded,
 * and every phone held upright is compact.
 *
 * Every rule built on it answers a compact window with the layout the app has
 * always drawn on a phone, so a phone never changes; the tests hold each one to
 * that.
 */
export type WindowClass = 'compact' | 'medium' | 'expanded';

export const MEDIUM_WINDOW_MIN_WIDTH = 600;
export const EXPANDED_WINDOW_MIN_WIDTH = 840;

export function windowClassFor(windowWidth: number): WindowClass {
  if (windowWidth >= EXPANDED_WINDOW_MIN_WIDTH) return 'expanded';
  if (windowWidth >= MEDIUM_WINDOW_MIN_WIDTH) return 'medium';
  return 'compact';
}

/**
 * Below this height a wide window keeps one pane: Material's compact height. A
 * phone turned sideways (923 × 411) is expanded by its width, but a pane 411pt
 * tall beside another would scroll everything it holds behind a keyboard.
 */
export const TWO_PANE_MIN_HEIGHT = 480;

/**
 * Whether a window shows two panes side by side where a screen has a second one
 * to give (foldables and tablets plan, Phase 3: the reel's details beside its
 * media, Create's result beside its inputs): an expanded window, 840pt and
 * wider, at least 480pt tall. A phone, a medium window (an unfolded foldable, a
 * tablet held upright) and a short wide one (a phone turned sideways) keep the
 * one pane they have always had. Every two-pane screen asks this one question,
 * so they all split at the same windows.
 */
export function windowHoldsTwoPanes(window: { width: number; height: number }): boolean {
  const { width, height } = window;
  if (!(width > 0) || !(height > 0)) return false;
  return windowClassFor(width) === 'expanded' && height >= TWO_PANE_MIN_HEIGHT;
}

/**
 * The widest a bottom sheet is drawn in a medium or expanded window, centred
 * over the page with the scrim still across the whole window. A sheet that
 * spanned a tablet held sideways drew its rows and its text field 1200pt
 * across, far from the thumb and from what they were about (Phase 0,
 * 2026-12-01: the comments sheet, 1280pt wide). Material keeps its bottom
 * sheets to 640dp; this is a little narrower, about the widest phone held
 * sideways less its margins.
 */
export const SHEET_MAX_WIDTH = 560;

/**
 * How wide a bottom sheet may be in this window, or null where nothing caps
 * it: a compact window's sheets span it, as a phone's always have.
 */
export function sheetMaxWidth(windowWidth: number): number | null {
  return windowClassFor(windowWidth) === 'compact' ? null : SHEET_MAX_WIDTH;
}

/** How a sheet's panel stands across the window (`sheetPanelFrame`), as style a panel appends. */
export type SheetPanelFrame =
  | { width: '100%'; maxWidth: number; alignSelf: 'center' }
  | { width: number; alignSelf: 'center'; marginLeft: number; marginRight: number }
  | { marginLeft: number; marginRight: number };

/**
 * Where a sheet's panel stands across the window: on a phone it spans the
 * window (null, nothing to add), and wider it is held to `SHEET_MAX_WIDTH`,
 * centred. With a side inset (W8: the iPhone Duo's 84pt on the right, a camera
 * cutout turned to one side) it keeps clear of both: it spans the room between
 * them on a compact window, and wider it is held to 560 or that room if less,
 * centred in it. The margins centre it there: the panel and its margins are
 * centred in the window, which puts the panel in the middle of the room.
 * `sides` are the window's side insets as `sideInsetsFor` reads them.
 */
export function sheetPanelFrame(windowWidth: number, sides: { left: number; right: number }): SheetPanelFrame | null {
  const maxWidth = sheetMaxWidth(windowWidth);
  if (sides.left === 0 && sides.right === 0) {
    return maxWidth === null ? null : { width: '100%', maxWidth, alignSelf: 'center' };
  }
  const margins = { marginLeft: sides.left, marginRight: sides.right };
  if (maxWidth === null) return margins;
  const room = Math.max(0, windowWidth - sides.left - sides.right);
  return { width: Math.min(maxWidth, room), alignSelf: 'center', ...margins };
}

export interface AdaptiveGrid {
  /** The columns a phone has always had. A compact window keeps them. */
  compact: number;
  /** The cell width a wider window aims for: about what a phone shows. */
  cellWidth: number;
  /** What the grid's padding takes from the window's width. */
  insetWidth: number;
  /** The most columns at any width. */
  max: number;
}

/**
 * How many columns a grid gets in a window this wide.
 *
 * A compact window keeps the phone's count. A wider one gets at least one more,
 * and otherwise as many as keep each cell near `cellWidth`, up to `max`. Cells
 * that stay about a phone's size keep a picture the shape it has on a phone,
 * where two columns stretched across a tablet cut tall pictures into wide strips
 * (Phase 0, 2026-12-01: a portrait picture drawn 620 × 320 on Explore).
 *
 * `width` is what the grid is laid out in: a pushed screen's window, or a tab
 * screen's content frame (`lib/use-content-frame.tsx`). The kind of grid is the
 * window's (`windowClass`, the window's class; a width given alone is read as a
 * window's): beside the rail a 600pt window leaves a frame of 520, still a
 * medium window's, so it gets the wider grid fitted to its 520 (#1018's review,
 * finding 4). The floor of one column more than a phone's keeps a pin there
 * nearer a phone's than a fit alone would (`__tests__/content-frame-rules.test.ts`).
 */
export function adaptiveGridColumns(
  width: number,
  grid: AdaptiveGrid,
  windowClass: WindowClass = windowClassFor(width),
): number {
  if (windowClass === 'compact') return grid.compact;
  const fitted = Math.round((width - grid.insetWidth) / grid.cellWidth);
  return Math.min(grid.max, Math.max(grid.compact + 1, fitted));
}

/**
 * The widest the readable column is drawn: text, cards and controls that a
 * person reads across (Profile's header, a creator page's bio), centred in a
 * wider window rather than stretched across it; a creator page's card spans its
 * grid instead, as the web's does (W7). About a phone held sideways, so
 * a line keeps a phone's length (owner's rule for the web's Post Library,
 * 2026-11-07, carried to the app).
 */
export const READABLE_COLUMN_MAX_WIDTH = 640;

/**
 * How wide the readable column may be, or null where nothing caps it: a compact
 * window draws edge to edge as a phone always has. `width` is the room it is
 * centred in (a window, or a tab screen's frame) and `windowClass` the window's
 * class, which a width given alone is read as.
 */
export function readableColumnMaxWidth(
  width: number,
  windowClass: WindowClass = windowClassFor(width),
): number | null {
  return windowClass === 'compact' ? null : READABLE_COLUMN_MAX_WIDTH;
}
