import { RVGridLayoutManagerImpl } from '@shopify/flash-list/dist/recyclerview/layout-managers/GridLayoutManager';
import { RVMasonryLayoutManagerImpl } from '@shopify/flash-list/dist/recyclerview/layout-managers/MasonryLayoutManager';
import { RecyclerViewManager } from '@shopify/flash-list/dist/recyclerview/RecyclerViewManager';

/**
 * A masonry grid whose tiles belong to their posts.
 *
 * FlashList 2.3.2 keeps what it knows of a tile (its measured height, where it
 * is placed) by the tile's index in the data, and on a data change only cuts or
 * grows the end of that list (`RVLayoutManager.modifyLayout`; its own
 * `deleteLayout` is never called). So when a post leaves the middle of the
 * data, every tile after it is laid out with the height of the post that used
 * to hold its index. The tiles on screen are measured again at once; the ones
 * above the screen are not, until the reader scrolls back up, and each one's
 * correction then re-places the tiles on screen. And the masonry decides every
 * tile's column again from the removal down (the shortest column wins), so the
 * tiles on screen trade columns the moment the post goes.
 *
 * Hiding or blocking a creator from a post deep in Explore did both: the grid
 * the reader came back to was arranged differently, and it kept rearranging on
 * the way up (the harness counted 119 on-screen moves after three removals,
 * `__tests__/flash-list-keyed-layouts.test.ts`).
 *
 * For a list whose data is named with `keyedMasonryData`, three things hold
 * instead, as they do in the platforms' own staggered grids:
 *
 * 1. A tile's layout follows its post across a data change, by key. A post
 *    that comes back (Undo) gets the layout it left with.
 * 2. A tile that has been drawn keeps its column. A post leaving above it, or
 *    a tile above it changing height, slides it within its column and never
 *    moves it across (short of `KEPT_COLUMN_REACH_IN_WINDOWS`). Tiles not drawn yet still go to the shorter column, so
 *    the columns even out again below what the reader has seen.
 * 3. The reader's place is kept: when tiles above the screen go or come back,
 *    the list's offset moves with the column on screen that moved least, so
 *    that column stays where it is (`takeKeyedMasonryShift`, applied to the
 *    native list by `useKeyedMasonryPlace`).
 * 4. It is kept when the window's width changes too (a fold, an unfold, a turn:
 *    new columns, or wider ones). FlashList re-places every tile and leaves the
 *    list at its offset, which then shows other posts; and it draws the tiles
 *    around that offset before the native list could be scrolled anywhere, so a
 *    scroll made afterwards lands on tiles not drawn yet, blank for a few frames.
 *    Instead the list's own offset moves, in the same pass, to where the post
 *    that was at the top of the screen now starts (`takeKeyedMasonryResize`,
 *    applied by `useKeyedMasonryPlace`), and the heights measured at the old
 *    width grow or shrink with the tiles' width, as a picture's does, so tiles
 *    measured but not drawn now are placed about where their next measurement
 *    will put them (FlashList estimates the tiles it never measured again).
 *    The post kept is the reader's: the one the last change kept, for as long
 *    as its tile still starts where that change put it on screen, so a fold
 *    back after an unfold, or a tablet turned and turned back, returns to it.
 *    Picked afresh each time, the post at the top was often another: unfolded,
 *    other posts start on screen above the kept one or level with it, and the
 *    highest of them was kept, the first of a row on a tie (on the Pixel 9a
 *    emulator, a fold back put the reader's post 824 px lower, 2026-12-02).
 *    Where the post starts on screen, not the list's offset, tells the reader's
 *    scroll from the list's own: the hook's corrections, made as the tiles drawn
 *    at the new width are measured, move the offset and leave the post where it
 *    is; a drag, a fling or the app's own scroll moves the post, and the next
 *    change picks the post at the top again.
 *    One case still shows a frame or two short: a change to fewer columns with
 *    the reader near the end of the loaded grid. The grid grows taller, and
 *    Android applies the native scroll before the taller content of the same
 *    commit, so it stops at the old end while the tiles are drawn at the post;
 *    the hook lands it there as the content reports its new size.
 *
 *    Rules 3 and 4 hold for a plain grid too when its data is named with
 *    `keyedGridData` and its list turns FlashList's correction off: a creator
 *    page's. Its cells are placed by index, so rule 3 is the reader's post kept
 *    where it is on screen when posts above it go or arrive, as FlashList's
 *    correction kept it (`followGridPosts`), and rule 4 grows each cell one
 *    column wide to the height the page says it has at the new width, and
 *    leaves the cells across the grid (a header, tabs) as they were. Why the
 *    creator page left the correction: it scrolls the native list through a
 *    view FlashList keeps a million points down the content (`ScrollAnchor`)
 *    and the scroll view's own `maintainVisibleContentPosition`, which on
 *    Android measures that view in pixels. A change of density (Display size,
 *    handled in place since SDK 58) moves it by a million points' worth of
 *    the difference, and the list went with it: to the top at 420 → 360 dpi,
 *    past the end at 360 → 420 (C4 on the Pixel_9a, 2026-12-03). An offset in
 *    points, which the hook scrolls to, means the same at any density.
 *
 * 5. A plain grid (not a masonry: Profile's) keeps its place through a change
 *    of width too, by FlashList's own correction
 *    (`maintainVisibleContentPosition`, left on for those lists). That
 *    correction follows the first cell that was on screen by its key, but finds
 *    it only among the cells drawn after the change, which are drawn around the
 *    list's old offset: past the first screens of a grid the cell has moved
 *    further than that, is not found, and the place is lost (an unfold three to
 *    four columns deep in Profile showed posts 20 to 90 further on; review of
 *    #1005). When it is found, the native list is scrolled to it after the cells
 *    around the old offset were drawn, so it lands on cells not drawn yet. So the
 *    list's own offset moves, in the same pass, by as much as that cell moved
 *    (`startGridResize`, `finishGridResize`): the cells are drawn where the
 *    correction will take the native list, the cell is found among them, and the
 *    correction lands on them. Two things it leaves: a pass in which posts also
 *    arrived or left, where FlashList's correction searches all the data and
 *    moves the offset itself; and a header above the grid that grew or shrank
 *    with the width (Profile's readable column), which the correction does not
 *    count, so the cells below it move on screen by as much.
 *
 * This reaches into FlashList's list manager and masonry layout by replacing
 * two methods of the first and three of the second. It is JavaScript only, so it ships in an OTA; the
 * tests (`flash-list-keyed-layouts.test.ts`, `flash-list-grid-resize.test.ts`,
 * `flash-list-keyed-grid.test.ts`) fail when the installed FlashList is not the
 * version this was read against, or no longer has the fault.
 */

const KEPT_COLUMN = Symbol('keptColumn');
const KEEPS_COLUMNS = Symbol('keepsColumns');
const KEPT_COLUMN_REACH = Symbol('keptColumnReach');
const OUT_OF_ORDER = Symbol('outOfOrder');

/**
 * How far ahead of the shortest column a kept column may place its tile, in
 * window heights. Kept columns stand apart by what left one and not the other,
 * and stay so as far down as the reader has been (tiles not reached yet even
 * them out). That is the price of a tile never changing column, and of an Undo
 * putting every tile back; this only stops a grid from running on as one
 * column for screens on end after many posts leave one side. Past the reach a
 * tile gives its column up and goes to the shortest, as FlashList would put it.
 */
const KEPT_COLUMN_REACH_IN_WINDOWS = 1.5;

type Layout = {
  x: number;
  y: number;
  width: number;
  height: number;
  isHeightMeasured?: boolean;
  isWidthMeasured?: boolean;
  [KEPT_COLUMN]?: { column: number; of: number };
};

type MasonryInternals = {
  layouts: Layout[];
  spanTracker?: (number | undefined)[];
  columnHeights: number[];
  boundedSize: number;
  maxColumns: number;
  windowSize: { width: number; height: number };
  recomputeLayouts: (startIndex: number, endIndex: number) => void;
  placeSingleColumnItem: (layout: Layout) => void;
  getVisibleLayouts: (start: number, end: number) => unknown;
  getSpan?: (index: number, skipTracking?: boolean) => number;
  [KEEPS_COLUMNS]?: boolean;
  [KEPT_COLUMN_REACH]?: number;
  /** How far out of order down the grid a tile can be: what the search for the tiles to draw is widened by. */
  [OUT_OF_ORDER]?: number;
};

type ManagerInternals = {
  propsRef: {
    data?: readonly unknown[] | null;
    masonry?: boolean;
    keyExtractor?: (item: unknown, index: number) => string;
    maintainVisibleContentPosition?: { disabled?: boolean };
  };
  /** FlashList's: the cells on screen at the list's offset, first to last. */
  computeVisibleIndices?: () => { startIndex: number };
  /** FlashList's getter: the `numColumns` the list was given. */
  numColumns?: number;
  layoutManager?: MasonryInternals;
  engagedIndicesTracker: { scrollOffset: number; drawDistance: number };
  firstItemOffset: number;
  processDataUpdate: () => void;
  updateLayoutParams: (...args: unknown[]) => void;
};

type ListState = {
  scope: string;
  keys: string[];
  /** Layouts of posts that left, so one that comes back is laid out as it was. */
  left: Map<string, Layout>;
  /** The last time posts left: which, and where the list was before and after, for their return. */
  lastLeaving?: { keys: Set<string>; offsetBefore: number; offsetAfter: number };
  /**
   * How far past the last tile the list scrolls (its footer and bottom
   * padding), as seen when a change found the reader down there.
   */
  tail: number;
  /**
   * The post the last change of the window's width kept in place, by key, and
   * where on screen its tile was kept: the reader's post while it is still
   * there (rule 4).
   */
  resizeAnchor?: { key: string; top: number };
};

const LEFT_LAYOUTS_KEPT = 400;

/**
 * How far a tile, or the list, may lie from where it was left for the reader to
 * count as not having moved it: a native list reports its offset in whole pixels.
 */
const UNMOVED_WITHIN = 2;

/** What a change of the window's width did to keep the reader's place (rule 4 above). */
export type KeyedMasonryResize = {
  /** How far the list moved its own offset. */
  shift: number;
  /** The post kept in place: its index in the data, and where its tile starts below the top of the list's window. */
  anchorIndex: number;
  anchorTop: number;
};

const scopeByData = new WeakMap<object, string>();
const shiftByData = new WeakMap<object, number>();
const resizeByData = new WeakMap<object, KeyedMasonryResize>();
const stateByManager = new WeakMap<object, ListState>();

/**
 * Names `data` as the posts of one feed, `scope`, and returns it. A FlashList
 * masonry given data named this way lays its tiles out by post. Another scope
 * is another feed: its tiles start afresh.
 */
export function keyedMasonryData<T extends readonly unknown[]>(data: T, scope: string): T {
  scopeByData.set(data, scope);
  return data;
}

/** A grid's shape: how wide its columns stand together (FlashList's bounded size), and how many there are. */
export type GridShape = { width: number; columns: number };

/** How tall a cell one column wide, measured `height` tall in a grid shaped `from`, stands in a grid shaped `to`. */
export type GridCellHeightAtWidth = (height: number, from: GridShape, to: GridShape) => number;

/** A cell whose height grows with its width, as a picture's does. */
const growsWithWidth: GridCellHeightAtWidth = (height, from, to) =>
  height * ((to.width / to.columns) / (from.width / from.columns));

const gridHeightByData = new WeakMap<object, GridCellHeightAtWidth>();

/**
 * Names `data` as the posts of one feed drawn as a plain grid that keeps the
 * reader's place itself (a creator page's), and returns it: rules 3 and 4 hold
 * for it as for a named masonry, applied to the native list by
 * `useKeyedMasonryPlace`, once its list turns FlashList's correction off
 * (`maintainVisibleContentPosition={{ disabled: true }}`; left on, rule 5 keeps
 * the place instead). `heightAtWidth` says how tall a cell one column wide
 * stands in the grid's new shape (its width and columns), for the cells
 * measured before a change of width and not drawn since; without it a cell's
 * height grows with its width. An estimate off by a few points moves what is
 * on screen by as much when the reader scrolls back up to that cell, which
 * FlashList's correction hid and nothing does now.
 */
export function keyedGridData<T extends readonly unknown[]>(
  data: T,
  scope: string,
  heightAtWidth: GridCellHeightAtWidth = growsWithWidth,
): T {
  scopeByData.set(data, scope);
  gridHeightByData.set(data, heightAtWidth);
  return data;
}

/** Whether a list is a named grid that keeps its own place: `keyedGridData`, and FlashList's correction off. */
function ownsGridPlace(manager: ManagerInternals) {
  const { data, masonry, maintainVisibleContentPosition } = manager.propsRef;
  return Boolean(data && !masonry && gridHeightByData.has(data) && maintainVisibleContentPosition?.disabled);
}

/** A list's grid layout, or undefined for any other layout or none yet. */
function gridLayoutOf(manager: ManagerInternals): GridInternals | undefined {
  const layoutManager = manager.layoutManager as unknown;
  return layoutManager instanceof RVGridLayoutManagerImpl ? (layoutManager as unknown as GridInternals) : undefined;
}

/** How tall a grid's cells stand, top to bottom. */
function gridContentHeight(grid: GridInternals) {
  let height = 0;
  for (const layout of grid.layouts) {
    if (layout) height = Math.max(height, layout.y + layout.height);
  }
  return height;
}

/**
 * How far the list given `data` moved its own offset to keep the reader's
 * place, once: the native list has to be scrolled to the list's offset.
 */
export function takeKeyedMasonryShift(data: readonly unknown[] | null | undefined): number {
  if (!data) return 0;
  const shift = shiftByData.get(data) ?? 0;
  shiftByData.delete(data);
  return shift;
}

/**
 * What the list given `data` did, once, to keep the reader's place through a
 * change of the window's width, or null when it changed nothing: the native
 * list has to be scrolled to the list's offset, and kept on the post while the
 * tiles drawn at the new width are measured.
 */
export function takeKeyedMasonryResize(data: readonly unknown[] | null | undefined): KeyedMasonryResize | null {
  if (!data) return null;
  const resize = resizeByData.get(data) ?? null;
  resizeByData.delete(data);
  return resize;
}

export type KeyedLayoutMove = {
  /** For each index of the new data, the index its post had before, or -1 for a post not there before. */
  from: number[];
  /** The first index whose post is not the one that held it before. */
  firstChanged: number;
  /** Whether the posts that stayed are still in the order they were in. */
  keepsOrder: boolean;
};

/**
 * What a data change does to the tiles, or null when it moves none: the same
 * posts in the same places, with or without more at the end (a next page) or
 * fewer (a lane trimmed to its first page).
 */
export function planKeyedLayoutMove(previous: readonly string[], next: readonly string[]): KeyedLayoutMove | null {
  const shared = Math.min(previous.length, next.length);
  let firstChanged = 0;
  while (firstChanged < shared && previous[firstChanged] === next[firstChanged]) firstChanged += 1;
  if (firstChanged === shared) return null;

  const previousIndex = new Map<string, number>();
  previous.forEach((key, index) => previousIndex.set(key, index));
  let keepsOrder = true;
  let last = -1;
  const from = next.map((key) => {
    const index = previousIndex.get(key) ?? -1;
    if (index >= 0) {
      if (index < last) keepsOrder = false;
      last = index;
    }
    return index;
  });
  return { from, firstChanged, keepsOrder };
}

function freshLayout(): Layout {
  return { x: 0, y: 0, width: 0, height: 0 };
}

function isMasonry(layoutManager: unknown): layoutManager is MasonryInternals {
  const candidate = layoutManager as MasonryInternals | undefined;
  return Boolean(candidate)
    && Array.isArray(candidate!.layouts)
    && Array.isArray(candidate!.columnHeights)
    && typeof candidate!.recomputeLayouts === 'function';
}

/**
 * The topmost tile on screen in each column, among the posts that stay: the
 * tiles one of which is kept where it is.
 */
function topmostOnScreenByColumn(manager: ManagerInternals, layouts: Layout[], stays: (index: number) => boolean) {
  const top = manager.engagedIndicesTracker.scrollOffset;
  const bottom = top + manager.layoutManager!.windowSize.height;
  const found = new Map<number, number>();
  for (let index = 0; index < layouts.length; index += 1) {
    const layout = layouts[index];
    if (!layout || layout.y + layout.height <= top || layout.y >= bottom || !stays(index)) continue;
    const held = found.get(layout.x);
    if (held === undefined || layout.y < layouts[held].y) found.set(layout.x, index);
  }
  return [...found.values()].map((index) => ({ index, y: layouts[index].y }));
}

/** Says of a list's layout whether its tiles keep their columns, and how far apart the columns may then stand. */
function setKeepsColumns(manager: ManagerInternals, keeps: boolean) {
  const layoutManager = manager.layoutManager;
  if (!isMasonry(layoutManager)) return;
  layoutManager[KEEPS_COLUMNS] = keeps;
  layoutManager[KEPT_COLUMN_REACH] = keeps ? layoutManager.windowSize.height * KEPT_COLUMN_REACH_IN_WINDOWS : 0;
  if (!keeps) layoutManager[OUT_OF_ORDER] = 0;
}

/** Has FlashList note the span of the tiles it has no span for, as it does for a tile new at the end. */
function noteSpans(layoutManager: MasonryInternals) {
  const spans = layoutManager.spanTracker;
  if (!spans || typeof layoutManager.getSpan !== 'function') return;
  spans.length = layoutManager.layouts.length;
  for (let index = 0; index < spans.length; index += 1) {
    if (spans[index] === undefined) layoutManager.getSpan(index);
  }
}

function followPosts(manager: ManagerInternals) {
  const { data, keyExtractor, masonry } = manager.propsRef;
  const scope = data ? scopeByData.get(data) : undefined;
  const layoutManager = isMasonry(manager.layoutManager) ? manager.layoutManager : undefined;
  const ownPlace = ownsGridPlace(manager);
  if (!data || scope === undefined || (!masonry && !ownPlace) || !keyExtractor) {
    stateByManager.delete(manager);
    setKeepsColumns(manager, false);
    return;
  }

  const previous = stateByManager.get(manager);
  const keys = data.map((item, index) => keyExtractor(item, index));
  const sameFeed = previous?.scope === scope;
  const state: ListState = {
    scope,
    keys,
    left: sameFeed ? previous.left : new Map(),
    lastLeaving: sameFeed ? previous.lastLeaving : undefined,
    tail: sameFeed ? previous.tail : 0,
    resizeAnchor: sameFeed ? previous.resizeAnchor : undefined,
  };
  stateByManager.set(manager, state);
  if (ownPlace) {
    followGridPosts(manager, previous, state);
    return;
  }
  if (!layoutManager) return;
  setKeepsColumns(manager, true);
  if (!previous || layoutManager.layouts.length !== previous.keys.length) return;

  if (previous.scope !== scope) {
    // Another feed. Its tiles are not these, so none keeps a height or a column.
    const fresh = keys.map(freshLayout);
    layoutManager.layouts.length = 0;
    layoutManager.layouts.push(...fresh);
    if (layoutManager.spanTracker) layoutManager.spanTracker.length = 0;
    noteSpans(layoutManager);
    layoutManager.recomputeLayouts(0, fresh.length - 1);
    return;
  }

  const move = planKeyedLayoutMove(previous.keys, keys);
  if (!move) return;

  const before = layoutManager.layouts.slice();
  const spansBefore = layoutManager.spanTracker?.slice();
  const tracker = manager.engagedIndicesTracker;
  const offsetBefore = tracker.scrollOffset;
  const windowHeight = layoutManager.windowSize.height;
  const start = -manager.firstItemOffset;
  // The list ends below its last tile, by a footer this layout knows nothing
  // of. A reader at the very end shows how far: the list is kept within that.
  // (A grid shorter than its window does not scroll, and shows nothing.)
  const pastTiles = offsetBefore - Math.max(start, Math.max(0, ...layoutManager.columnHeights) - windowHeight);
  if (pastTiles > 0) state.tail = Math.min(pastTiles, windowHeight);
  const stays = new Set<number>();
  move.from.forEach((index) => {
    if (index >= 0) stays.add(index);
  });
  const anchors = move.keepsOrder ? topmostOnScreenByColumn(manager, before, (index) => stays.has(index)) : [];

  previous.keys.forEach((key, index) => {
    if (stays.has(index) || !before[index]) return;
    state.left.delete(key);
    state.left.set(key, before[index]);
  });
  while (state.left.size > LEFT_LAYOUTS_KEPT) {
    state.left.delete(state.left.keys().next().value as string);
  }

  let newPosts = 0;
  const returned: number[] = [];
  const after = move.from.map((index, nextIndex) => {
    if (index >= 0 && before[index]) return before[index];
    const returning = state.left.get(keys[nextIndex]);
    if (returning) {
      state.left.delete(keys[nextIndex]);
      returned.push(nextIndex);
      return returning;
    }
    newPosts += 1;
    return freshLayout();
  });
  if (!move.keepsOrder) {
    // A new order (a refresh): heights still belong to their posts, columns are decided again.
    after.forEach((layout) => {
      delete layout[KEPT_COLUMN];
    });
  }

  layoutManager.layouts.length = 0;
  layoutManager.layouts.push(...after);
  if (layoutManager.spanTracker && spansBefore) {
    layoutManager.spanTracker.length = 0;
    layoutManager.spanTracker.push(...move.from.map((index) => (index >= 0 ? spansBefore[index] : undefined)));
  }
  noteSpans(layoutManager);
  // A post that left before the window's width changed comes back at the
  // grid's width now, its height scaled with it (rule 4): FlashList sets widths
  // only when the width or the columns change, and a measured one never again,
  // so it would stand wider or narrower than its column until drawn.
  returned.forEach((index) => {
    const layout = after[index];
    const width = (layoutManager.boundedSize / layoutManager.maxColumns) * (layoutManager.spanTracker?.[index] ?? 1);
    if (layout.width > 0 && Math.abs(layout.width - width) > 0.5) {
      layout.height *= width / layout.width;
      layout.width = width;
    }
  });
  layoutManager.recomputeLayouts(move.firstChanged, after.length - 1);

  const end = Math.max(start, Math.max(0, ...layoutManager.columnHeights) - windowHeight + state.tail);
  const leaving = new Set(previous.keys.filter((_, index) => !stays.has(index)));
  const arriving = keys.filter((_, index) => move.from[index] < 0);
  const returning = state.lastLeaving;
  state.lastLeaving = undefined;

  let offset = offsetBefore;
  if (
    returning
    && leaving.size === 0
    && arriving.length === returning.keys.size
    && arriving.every((key) => returning.keys.has(key))
    && Math.abs(offsetBefore - returning.offsetAfter) < UNMOVED_WITHIN
  ) {
    // The posts that just left are back and the reader has not moved (Undo):
    // the list goes back to where it was, whatever stopped it short then (the
    // end of a grid that had become shorter).
    offset = returning.offsetBefore;
  } else if (newPosts === 0) {
    // The tiles of a column move as one when posts above the screen go or
    // come back, and the two columns by different amounts. The list follows
    // the column that moved least: that column stays where it is on screen. A
    // post removed on screen leaves the other column, and so the list, still.
    // Each tile's layout is the one object it had before, now at its new place.
    // Not when posts the list has never held arrive (a refresh, "New posts"):
    // the reader asked for those, and the list stays where it is, as it did.
    let shift = 0;
    anchors.forEach((anchor, at) => {
      const moved = before[anchor.index].y - anchor.y;
      if (at === 0 || Math.abs(moved) < Math.abs(shift)) shift = moved;
    });
    offset = offsetBefore + shift;
  }
  // Kept within the grid, but never brought into it from where the list
  // already rests outside (an iPhone holding its refresh control open).
  offset = Math.min(Math.max(Math.min(start, offsetBefore), offset), Math.max(end, Math.min(start, offsetBefore)));
  if (leaving.size > 0 && arriving.length === 0 && move.keepsOrder) {
    state.lastLeaving = { keys: leaving, offsetBefore, offsetAfter: offset };
  }
  if (Math.abs(offset - offsetBefore) < 0.5) return;
  shiftByData.set(data, offset - offsetBefore);
  tracker.scrollOffset = offset;
}

/**
 * Rule 3 for a named grid that keeps its own place: when posts arrive or leave,
 * the list's offset follows the reader's post (the highest on screen among the
 * posts that stay) to where it will be drawn, as FlashList's correction did
 * with the correction on. A grid places its cells by index and FlashList keeps
 * their heights by index, so the post goes where the cell of its new index is
 * now. At the top the list stays at the top, with what arrived at the head of
 * the grid in view.
 */
function followGridPosts(manager: ManagerInternals, previous: ListState | undefined, state: ListState) {
  const grid = gridLayoutOf(manager);
  const data = manager.propsRef.data;
  if (!grid || !data || previous?.scope !== state.scope) return;
  const layouts = grid.layouts;
  if (layouts.length !== previous.keys.length) return;
  const move = planKeyedLayoutMove(previous.keys, state.keys);
  if (!move) return;

  const tracker = manager.engagedIndicesTracker;
  const offsetBefore = tracker.scrollOffset;
  const start = -manager.firstItemOffset;
  if (offsetBefore <= start + 0.5) return;
  const nextIndex = new Map<number, number>();
  move.from.forEach((index, next) => {
    if (index >= 0) nextIndex.set(index, next);
  });
  const windowHeight = grid.windowSize?.height ?? 0;
  const reader = topOfScreenPost(layouts, offsetBefore, offsetBefore + windowHeight, (index) => nextIndex.has(index));
  const slot = reader >= 0 ? layouts[nextIndex.get(reader)!] : undefined;
  // A post that moves past the grid's old end has no place yet: the list stays.
  if (!slot) return;
  const offset = Math.max(start, offsetBefore + slot.y - layouts[reader].y);
  if (Math.abs(offset - offsetBefore) < 0.5) return;
  shiftByData.set(data, offset - offsetBefore);
  tracker.scrollOffset = offset;
}

type ResizeStart = { anchorIndex: number; anchorTop: number; offsetBefore: number; startBefore: number };

/**
 * The post the last change of width kept, while the reader has not scrolled
 * since: its tile still starts where that change put it on screen. -1 when
 * there is none, it has left the data, or it has moved.
 */
function stillKeptPost(state: ListState | undefined, layouts: Layout[], top: number) {
  if (!state?.resizeAnchor) return -1;
  const { key, top: keptAt } = state.resizeAnchor;
  const index = state.keys.indexOf(key);
  const layout = index >= 0 ? layouts[index] : undefined;
  if (!layout || Math.abs(layout.y - top - keptAt) >= UNMOVED_WITHIN) return -1;
  return index;
}

/**
 * The highest tile that starts on the screen; else the highest not wholly above
 * it, a tile taller than the screen. Only among the tiles `among` allows.
 */
function topOfScreenPost(layouts: Layout[], top: number, bottom: number, among: (index: number) => boolean = () => true) {
  let anchorIndex = -1;
  let overlapping = -1;
  layouts.forEach((layout, index) => {
    if (!layout || layout.y + layout.height <= top || !among(index)) return;
    if (overlapping < 0 || layout.y < layouts[overlapping].y) overlapping = index;
    if (layout.y >= top && layout.y < bottom && (anchorIndex < 0 || layout.y < layouts[anchorIndex].y)) {
      anchorIndex = index;
    }
  });
  // A tile mostly above the screen could end wholly above it at a narrower width.
  return anchorIndex >= 0 ? anchorIndex : overlapping;
}

/**
 * A grid's measured cells at their width in the grid's new shape, `to`: each
 * cell one column wide at the height the page says it has there
 * (`keyedGridData`), a wider one grown with its width. A cell across the whole
 * grid (a header, the tabs) is left as it was: no rule of width tells its
 * height. Cells not measured are estimated afresh by FlashList.
 */
function resizeGridHeights(grid: GridInternals, heightAtWidth: GridCellHeightAtWidth, to: GridShape) {
  const from: GridShape = { width: grid.boundedSize, columns: grid.maxColumns };
  if (!(from.width > 0) || !(to.width > 0) || from.columns < 1 || to.columns < 1) return;
  grid.layouts.forEach((layout, index) => {
    if (!layout?.isHeightMeasured) return;
    const span = grid.spanTracker?.[index] ?? 1;
    if (span >= from.columns) return;
    const height = span === 1 ? heightAtWidth(layout.height, from, to) : growsWithWidth(layout.height, from, to);
    layout.height = Math.max(0, height);
  });
}

/**
 * Before FlashList takes a new window size (rule 4): when a named feed's tiles
 * are about to change width, notes the reader's post (the one the last change
 * kept, while it is still where that change put it; else the post at the top of
 * the screen) and scales every remembered height by the tiles' new width over
 * their old (a named grid's: to the height its page gives). Null when the width
 * and the columns stay.
 */
function startResize(manager: ManagerInternals, windowSize: unknown): ResizeStart | null {
  const data = manager.propsRef.data;
  const width = (windowSize as { width?: unknown } | null)?.width;
  if (!data || !stateByManager.has(manager) || typeof width !== 'number') return null;
  const masonry = isMasonry(manager.layoutManager) ? manager.layoutManager : undefined;
  const grid = !masonry && ownsGridPlace(manager) ? gridLayoutOf(manager) : undefined;
  const layoutManager = masonry ?? grid;
  if (!layoutManager) return null;
  const columns = manager.numColumns ?? layoutManager.maxColumns;
  const layouts = layoutManager.layouts;
  if (layouts.length === 0 || columns < 1 || layoutManager.maxColumns < 1) return null;
  if (Math.abs(layoutManager.boundedSize - width) < 0.5 && layoutManager.maxColumns === columns) return null;

  const state = stateByManager.get(manager);
  const top = manager.engagedIndicesTracker.scrollOffset;
  const windowHeight = layoutManager.windowSize?.height ?? 0;
  if (grid && state) {
    // How far the list ends below its last cell (a footer, padding), as a
    // reader at the very end shows: kept for the new end, as `followPosts` keeps it.
    const pastCells = top - Math.max(-manager.firstItemOffset, gridContentHeight(grid) - windowHeight);
    if (pastCells > 0) state.tail = Math.min(pastCells, windowHeight);
  }
  const kept = stillKeptPost(state, layouts, top);
  const anchorIndex = kept >= 0 ? kept : topOfScreenPost(layouts, top, top + windowHeight);

  if (grid) {
    resizeGridHeights(grid, gridHeightByData.get(data) ?? growsWithWidth, { width, columns });
  } else {
    const from = layoutManager.boundedSize / layoutManager.maxColumns;
    const to = width / columns;
    if (from > 0 && to > 0 && Math.abs(to - from) > 0.5) {
      layouts.forEach((layout) => {
        if (layout) layout.height *= to / from;
      });
    }
  }
  if (anchorIndex < 0) return null;
  return {
    anchorIndex,
    anchorTop: layouts[anchorIndex].y - top,
    offsetBefore: top,
    startBefore: -manager.firstItemOffset,
  };
}

/**
 * After FlashList has placed the tiles for the new width: moves the list's own
 * offset so the noted post's tile starts where it did on screen, kept within
 * the grid as `followPosts` keeps it, before the tiles around it are drawn.
 */
function finishResize(manager: ManagerInternals, resize: ResizeStart) {
  const data = manager.propsRef.data;
  const masonry = isMasonry(manager.layoutManager) ? manager.layoutManager : undefined;
  const grid = masonry ? undefined : gridLayoutOf(manager);
  const layoutManager = masonry ?? grid;
  if (!data || !layoutManager) return;
  const layout = layoutManager.layouts[resize.anchorIndex];
  if (!layout) return;
  const state = stateByManager.get(manager);
  const start = -manager.firstItemOffset;
  if (resize.offsetBefore <= resize.startBefore + 0.5) {
    // At the top, or above it (an iPhone holding its refresh control open): the
    // list stays there against the header as it is now, which may be taller or
    // shorter at the new width. The native list does not move, so nothing is owed,
    // and no post is kept.
    manager.engagedIndicesTracker.scrollOffset = start + (resize.offsetBefore - resize.startBefore);
    if (state) state.resizeAnchor = undefined;
    return;
  }
  const contentHeight = masonry ? Math.max(0, ...masonry.columnHeights) : gridContentHeight(grid!);
  const end = Math.max(start, contentHeight - (layoutManager.windowSize?.height ?? 0) + (state?.tail ?? 0));
  const offset = Math.min(Math.max(start, layout.y - resize.anchorTop), Math.max(end, start));
  resizeByData.set(data, {
    shift: offset - resize.offsetBefore,
    anchorIndex: resize.anchorIndex,
    anchorTop: resize.anchorTop,
  });
  manager.engagedIndicesTracker.scrollOffset = offset;
  const key = state?.keys[resize.anchorIndex];
  if (state) state.resizeAnchor = key === undefined ? undefined : { key, top: resize.anchorTop };
}

type GridResizeStart = {
  /** The cell FlashList's own correction will follow: the first on screen, as it finds it. */
  anchorIndex: number;
  anchorY: number;
  offsetBefore: number;
  firstItemOffsetBefore: number;
};

type GridInternals = {
  layouts: Layout[];
  boundedSize: number;
  maxColumns: number;
  windowSize?: { width: number; height: number };
  /** Each cell's span, as FlashList last read it. */
  spanTracker?: (number | undefined)[];
};

/** The data length each list had at its last layout pass, to tell a pass that changed it. */
const lengthByManager = new WeakMap<object, number>();

/**
 * Before FlashList takes a new window size (rule 5): when a plain grid that
 * keeps its place by FlashList's own correction is about to change its cells'
 * width or its columns, notes the cell that correction will follow, where it
 * is now. Null for any other list, and when the width and the columns stay.
 */
function startGridResize(manager: ManagerInternals, windowSize: unknown): GridResizeStart | null {
  // Noted at every pass, before anything else, so the next pass can tell.
  const lengthBefore = lengthByManager.get(manager);
  lengthByManager.set(manager, manager.propsRef.data?.length ?? 0);
  const layoutManager = manager.layoutManager as unknown;
  if (!(layoutManager instanceof RVGridLayoutManagerImpl)) return null;
  const grid = layoutManager as unknown as GridInternals;
  const width = (windowSize as { width?: unknown } | null)?.width;
  const { data, keyExtractor, maintainVisibleContentPosition } = manager.propsRef;
  // The correction runs only for a list with keys, and with it left on.
  if (!data?.length || !keyExtractor || maintainVisibleContentPosition?.disabled) return null;
  // Posts arrived or left in the same pass: FlashList's correction then looks
  // through all the data and moves the list's offset itself, so moving it
  // here too would move it twice.
  if (lengthBefore !== undefined && lengthBefore !== data.length) return null;
  if (typeof width !== 'number' || grid.layouts.length === 0 || typeof manager.computeVisibleIndices !== 'function') return null;
  const columns = manager.numColumns ?? grid.maxColumns;
  if (Math.abs(grid.boundedSize - width) < 0.5 && grid.maxColumns === columns) return null;
  // The cell FlashList's correction tracks: the first on screen, by the same
  // reckoning, at the list's offset and the layout as it is before the change.
  const anchorIndex = manager.computeVisibleIndices().startIndex;
  const anchor = grid.layouts[anchorIndex];
  if (!(anchorIndex >= 0) || !anchor) return null;
  return {
    anchorIndex,
    anchorY: anchor.y,
    offsetBefore: manager.engagedIndicesTracker.scrollOffset,
    firstItemOffsetBefore: manager.firstItemOffset,
  };
}

/**
 * After FlashList has placed the cells for the new width: moves the list's own
 * offset by as much as the noted cell moved, which is how far FlashList's
 * correction will scroll the native list once this pass commits, so the cells
 * drawn now are the ones it lands on. The list's offset is counted from the
 * first cell, so a header that grew or shrank with the width (the readable
 * column) moves it the other way: nothing scrolls the native list for that.
 */
function finishGridResize(manager: ManagerInternals, resize: GridResizeStart) {
  const grid = manager.layoutManager as unknown as GridInternals | undefined;
  const anchor = grid?.layouts[resize.anchorIndex];
  if (!anchor) return;
  const moved = anchor.y - resize.anchorY;
  const headerMoved = manager.firstItemOffset - resize.firstItemOffsetBefore;
  manager.engagedIndicesTracker.scrollOffset = resize.offsetBefore + moved - headerMoved;
}

/**
 * How far out of order down the grid a tile of this layout can be: the most a
 * tile stands ahead of the shortest column where it is placed, and, when any
 * does, the tallest tile on top (the search asks where a tile ends, not where
 * it begins). 0 for a grid laid out by the shortest-column rule alone.
 */
function outOfOrder(layoutManager: MasonryInternals) {
  const columnWidth = layoutManager.boundedSize / layoutManager.maxColumns;
  const heights: number[] = new Array(layoutManager.maxColumns).fill(0);
  let ahead = 0;
  let tallest = 0;
  for (const layout of layoutManager.layouts) {
    if (!layout) continue;
    const first = Math.min(layoutManager.maxColumns - 1, Math.max(0, Math.round(layout.x / columnWidth)));
    const last = Math.min(layoutManager.maxColumns, first + Math.max(1, Math.round(layout.width / columnWidth)));
    if (last - first === 1) ahead = Math.max(ahead, layout.y - Math.min(...heights));
    for (let column = first; column < last; column += 1) {
      heights[column] = Math.max(heights[column], layout.y + layout.height);
    }
    tallest = Math.max(tallest, layout.height);
  }
  return ahead > 0.5 ? ahead + tallest : 0;
}

function columnOf(layoutManager: MasonryInternals, layout: Layout) {
  return Math.round(layout.x / (layoutManager.boundedSize / layoutManager.maxColumns));
}

let installed: (() => void) | null = null;

/**
 * Replaces the five FlashList methods, once. Returns what puts FlashList's own
 * back (the tests' control), or null when the installed FlashList does not
 * have the methods this was written against, and is left as it is.
 */
export function installKeyedMasonryLayouts(): (() => void) | null {
  if (installed) return installed;
  const managerPrototype = RecyclerViewManager.prototype as unknown as ManagerInternals;
  const masonryPrototype = RVMasonryLayoutManagerImpl.prototype as unknown as MasonryInternals;
  const stockProcessDataUpdate = managerPrototype.processDataUpdate;
  const stockUpdateLayoutParams = managerPrototype.updateLayoutParams;
  const stockPlace = masonryPrototype.placeSingleColumnItem;
  const stockRecompute = masonryPrototype.recomputeLayouts;
  // The base class's, which the masonry inherits: ours goes on the masonry alone.
  const stockVisible = masonryPrototype.getVisibleLayouts;
  if (
    typeof stockProcessDataUpdate !== 'function'
    || typeof stockUpdateLayoutParams !== 'function'
    || typeof stockPlace !== 'function'
    || typeof stockRecompute !== 'function'
    || typeof stockVisible !== 'function'
  ) {
    return null;
  }

  managerPrototype.processDataUpdate = function processDataUpdate(this: ManagerInternals) {
    try {
      followPosts(this);
    } catch {
      // FlashList's own handling below still runs: the grid is laid out by index, as before.
      stateByManager.delete(this);
    }
    stockProcessDataUpdate.call(this);
  };

  // The layout manager is made here, after the first data has been seen. A new
  // window size is taken here too, and with it the reader's place (rule 4).
  managerPrototype.updateLayoutParams = function updateLayoutParams(this: ManagerInternals, ...args: unknown[]) {
    let resize: ResizeStart | null = null;
    let gridResize: GridResizeStart | null = null;
    try {
      resize = startResize(this, args[0]);
      // A plain grid's place (rule 5); a masonry's is rule 4's.
      if (!resize) gridResize = startGridResize(this, args[0]);
    } catch {
      resize = null;
      gridResize = null;
    }
    stockUpdateLayoutParams.apply(this, args);
    setKeepsColumns(this, stateByManager.has(this));
    try {
      if (resize) finishResize(this, resize);
      else if (gridResize) finishGridResize(this, gridResize);
    } catch {
      // The list stays at its offset, as FlashList leaves it.
    }
  };

  masonryPrototype.placeSingleColumnItem = function placeSingleColumnItem(this: MasonryInternals, layout: Layout) {
    const kept = this[KEEPS_COLUMNS] ? layout[KEPT_COLUMN] : undefined;
    if (kept && kept.of === this.maxColumns) {
      const ahead = this.columnHeights[kept.column] - Math.min(...this.columnHeights);
      if (ahead <= (this[KEPT_COLUMN_REACH] ?? 0)) {
        layout.x = (this.boundedSize / this.maxColumns) * kept.column;
        layout.y = this.columnHeights[kept.column];
        this.columnHeights[kept.column] += layout.height;
        return;
      }
      // Too far ahead of the shortest column (`KEPT_COLUMN_REACH_IN_WINDOWS`):
      // the tile is placed as FlashList places it, and keeps that column from here.
      delete layout[KEPT_COLUMN];
    }
    stockPlace.call(this, layout);
  };

  masonryPrototype.recomputeLayouts = function recomputeLayouts(
    this: MasonryInternals,
    startIndex: number,
    endIndex: number,
  ) {
    stockRecompute.call(this, startIndex, endIndex);
    if (!this[KEEPS_COLUMNS]) return;
    // A tile keeps the column it has once it and every tile before it have
    // been measured: the choice then rests on real heights, and is the one
    // FlashList itself would go on making. Chosen any earlier, on estimates,
    // kept columns would drift apart in height.
    let measured = 0;
    while (measured < this.layouts.length && this.layouts[measured]?.isHeightMeasured) measured += 1;
    for (let index = startIndex; index < measured; index += 1) {
      const layout = this.layouts[index];
      if (!layout[KEPT_COLUMN] || layout[KEPT_COLUMN].of !== this.maxColumns) {
        layout[KEPT_COLUMN] = { column: columnOf(this, layout), of: this.maxColumns };
      }
    }
    this[OUT_OF_ORDER] = outOfOrder(this);
  };

  // FlashList finds the tiles to draw with a binary search that takes them to
  // lie in order down the grid: the shortest-column rule guarantees it, and a
  // kept column does not, so a tile on screen could be left out (30 of them in
  // the test, after four posts left one column). The search is widened by how
  // far out of order a tile can be; it then finds a few more tiles than are
  // near the screen, and never fewer. Nothing is widened while every tile is
  // where FlashList would put it.
  masonryPrototype.getVisibleLayouts = function getVisibleLayouts(this: MasonryInternals, start: number, end: number) {
    const wider = this[KEEPS_COLUMNS] ? this[OUT_OF_ORDER] ?? 0 : 0;
    return stockVisible.call(this, start - wider, end + wider);
  };

  installed = () => {
    managerPrototype.processDataUpdate = stockProcessDataUpdate;
    managerPrototype.updateLayoutParams = stockUpdateLayoutParams;
    masonryPrototype.placeSingleColumnItem = stockPlace;
    masonryPrototype.recomputeLayouts = stockRecompute;
    delete (masonryPrototype as Partial<MasonryInternals>).getVisibleLayouts;
    installed = null;
  };
  return installed;
}

installKeyedMasonryLayouts();
