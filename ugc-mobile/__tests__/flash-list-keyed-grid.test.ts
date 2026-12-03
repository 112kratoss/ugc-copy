import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  PixelRatio: {
    get: () => 3,
    getPixelSizeForLayoutSize: (size: number) => Math.round(size * 3),
    roundToNearestPixel: (size: number) => Math.round(size * 3) / 3,
  },
  Platform: { OS: 'android', select: (options: Record<string, unknown>) => options.android ?? options.default },
  View: 'View',
}));

import { RecyclerViewManager } from '@shopify/flash-list/dist/recyclerview/RecyclerViewManager';

import {
  installKeyedMasonryLayouts,
  keyedGridData,
  takeKeyedMasonryResize,
  takeKeyedMasonryShift,
} from '@/lib/keyed-masonry-layouts';
import { creatorCellHeightAtWidth, creatorGridLayout, type CreatorGridShape } from '@/lib/profile-grid-layout';

/**
 * A creator page's grid keeps the reader's post by its own offset (rules 3
 * and 4 of `lib/keyed-masonry-layouts.ts`, Explore's), not by FlashList's
 * correction (rule 5).
 *
 * Why: FlashList's correction scrolls the native list through an anchor view
 * it keeps 1,000,000 points down the content (`ScrollAnchor`) and the scroll
 * view's own `maintainVisibleContentPosition`, which measures that view in
 * pixels. A change of density (Android's Display size, handled in place since
 * SDK 58's `density` config change) moves the anchor by a million points'
 * worth of pixels' difference, and the scroll view follows it: to the top at
 * 420 → 360 dpi, past the end at 360 → 420 (C4 on the Pixel_9a, 2026-12-03,
 * `archive/foldables-and-tablets-2026-12-01/c4-sdk58/shots/b60-62`). A list
 * whose correction is off scrolls to an offset in points instead, which a
 * density change cannot misread.
 *
 * The list manager and its grid layout are FlashList's own, as in
 * `flash-list-grid-resize.test.ts`. What `useKeyedMasonryPlace` does with the
 * native list is played by the device: it is sent to the list's own offset
 * after a change, and kept on the post as the cells drawn at the new width
 * are measured.
 */

type Item = { kind: 'header' | 'tabs' | 'post'; id: string };
type Window = { width: number; height: number };
type ManagerInternals = { isFirstPaintOnUiComplete: boolean; engagedIndicesTracker: { scrollOffset: number } };

/** The Pixel_9a at 420 dpi, unfolded to 701, and at 360 dpi (the same 1080 px across). */
const PHONE: Window = { width: 411, height: 840 };
const UNFOLDED: Window = { width: 701, height: 841 };
const PHONE_360_DPI: Window = { width: 480, height: 980 };
/** The iPhone Duo: the app's window closed (beside the sensor bar) and open flat. */
const DUO_CLOSED: Window = { width: 381, height: 678 };
const DUO_OPEN: Window = { width: 951, height: 669 };

/**
 * The grid FlashList lays out on a creator page in a window: the list's width
 * inside its padding (a phone's page is at most 430 across), the page's
 * columns, and the width the page draws its tiles at.
 */
function gridOf(window: Window): CreatorGridShape & { tileWidth: number } {
  const layout = creatorGridLayout(window.width);
  const listWidth = Math.min(window.width, layout.listMaxWidth ?? window.width);
  return { width: listWidth - layout.listPadding * 2, columns: layout.columns, tileWidth: layout.tileWidth };
}
/** A creator tile as the page draws it: a 4:5 picture over a 92-point caption, and a gap under it. */
const creatorCell = (tileWidth: number) => Math.round(tileWidth * 1.25) + 92 + 10;
const HEADER = 560;
const TABS = 60;
/** The list's padding above the header: FlashList's first item offset. */
const TOP_PADDING = 12;
/** Where FlashList keeps its scroll anchor (`ScrollAnchor`'s first offset), in points. */
const ANCHOR_TOP = 1_000_000;

function creatorItems(count: number, prefix = 'post'): Item[] {
  return [
    { kind: 'header', id: 'header' },
    { kind: 'tabs', id: 'tabs' },
    ...Array.from({ length: count }, (_, index) => ({ kind: 'post' as const, id: `${prefix}-${index}` })),
  ];
}

type HeightAtWidth = (height: number, from: CreatorGridShape, to: CreatorGridShape) => number;

function createCreatorGridDevice({
  window: initialWindow,
  count = 240,
  ownPlace = true,
  heightAtWidth = creatorCellHeightAtWidth,
}: {
  window: Window;
  count?: number;
  /** The page's own rule (MVCP off, the data named); else FlashList's correction, as before. */
  ownPlace?: boolean;
  /** The page's estimate of a cell's height in another grid; null for none (heights grown with the width). */
  heightAtWidth?: HeightAtWidth | null;
}) {
  let window = { ...initialWindow };
  const grid = () => gridOf(window);
  const name = (items: Item[]) => {
    if (!ownPlace) return items;
    return heightAtWidth ? keyedGridData(items, 'creator:ana:posts', heightAtWidth) : keyedGridData(items, 'creator:ana:posts');
  };
  let data = name(creatorItems(count));
  const props = () => ({
    data,
    numColumns: grid().columns,
    drawDistance: 900,
    keyExtractor: (item: Item) => item.id,
    getItemType: (item: Item) => item.kind,
    overrideItemLayout: (layout: { span?: number }, item: Item) => {
      if (item.kind !== 'post') layout.span = grid().columns;
    },
    renderItem: () => null,
    ...(ownPlace ? { maintainVisibleContentPosition: { disabled: true } } : {}),
  });
  const windowSize = () => ({ width: grid().width, height: window.height });
  const manager = new RecyclerViewManager<Item>(props() as never);
  const internals = manager as unknown as ManagerInternals;
  manager.updateProps(props() as never);
  manager.processDataUpdate();
  manager.updateLayoutParams(windowSize(), TOP_PADDING);

  const cellWidth = () => grid().width / grid().columns;
  const measure = (index: number) => {
    const item = data[index];
    if (item.kind === 'header') return HEADER;
    if (item.kind === 'tabs') return TABS;
    return creatorCell(grid().tileWidth);
  };
  const drawn = () => new Set(Array.from(manager.getRenderStack().values()).map((entry) => entry.index));
  /** Cells measure and report until the manager asks for no further render. */
  const settle = () => {
    for (let pass = 0; pass < 200; pass += 1) {
      const measured = [...drawn()]
        .filter((index) => index < data.length)
        .map((index) => ({
          index,
          dimensions: { width: data[index].kind === 'post' ? cellWidth() : grid().width, height: measure(index) },
        }));
      const again = manager.modifyChildrenLayout(measured, data.length);
      internals.isFirstPaintOnUiComplete = true;
      if (!again) return;
    }
    throw new Error('the list never settled');
  };
  settle();
  settle();

  /** The native list's offset in points, which FlashList's own follows from scroll events. */
  let native = manager.getAbsoluteLastScrollOffset();
  /** Where FlashList's anchor view stands, in points (it moves by each of FlashList's corrections). */
  let anchorTop = ANCHOR_TOP;
  const end = () => Math.max(0, TOP_PADDING + manager.getChildContainerDimensions().height - window.height);
  const report = (direction = 0) => {
    manager.updateScrollOffset(native, direction ? { x: 0, y: direction } : undefined);
    settle();
  };
  const indexOf = (id: string) => data.findIndex((item) => item.id === id);
  const screenY = (id: string) => TOP_PADDING + manager.getLayout(indexOf(id)).y - native;
  /** The reader's post: the highest that starts on the screen. */
  const topPost = () => {
    let found: { id: string; y: number } | null = null;
    for (const item of data) {
      if (item.kind !== 'post') continue;
      const y = screenY(item.id);
      if (y < 0 || y >= window.height) continue;
      if (!found || y < found.y) found = { id: item.id, y };
    }
    if (!found) throw new Error('no post starts on screen');
    return found;
  };
  const holes = () => {
    const top = native - TOP_PADDING;
    const cells = drawn();
    let missing = 0;
    data.forEach((_, index) => {
      const layout = manager.getLayout(index);
      if (layout.y + layout.height > top && layout.y < top + window.height && !cells.has(index)) missing += 1;
    });
    return missing;
  };

  /**
   * The reader's post and where it was on screen: the highest post that
   * started on the screen when the reader last scrolled. A change of window
   * keeps it there, however the posts around it are arranged now (another post
   * of its row may start level with it, unfolded, and be the first of the row).
   */
  let reader: { id: string; y: number } | null = null;

  /** FlashList's correction (`applyOffsetCorrection`), for the list that leaves it on: the anchor moves, the native list with it. */
  let tracked = { key: '', y: 0 };
  const track = () => {
    if (ownPlace) return;
    const index = Math.max(0, manager.computeVisibleIndices().startIndex);
    tracked = { key: manager.getDataKey(index), y: manager.getLayout(index).y };
  };
  const correct = () => {
    if (ownPlace) return;
    const index = manager.getEngagedIndices().findValue((at: number) => manager.getDataKey(at) === tracked.key);
    if (index === undefined || index < 0) return;
    const diff = manager.getLayout(index).y - tracked.y;
    anchorTop += diff;
    native = Math.min(Math.max(0, native + diff), end());
  };
  track();

  /** What `useKeyedMasonryPlace` does once a change is taken: the native list goes to the list's offset, then follows the post. */
  const follow = (resize: { anchorIndex: number; anchorTop: number } | null) => {
    native = manager.getAbsoluteLastScrollOffset();
    const landedOnHoles = holes();
    report();
    for (let pass = 0; resize && pass < 10; pass += 1) {
      const target = Math.max(0, manager.getLayout(resize.anchorIndex).y + TOP_PADDING - resize.anchorTop);
      if (Math.abs(target - native) <= 1) break;
      native = target;
      report();
    }
    return landedOnHoles;
  };

  return {
    scrollTo(to: number, step = 80) {
      while (Math.abs(native - to) > 0.5) {
        const direction = native < to ? 1 : -1;
        native = native < to ? Math.min(to, native + step) : Math.max(to, native - step);
        report(direction);
        track();
      }
      reader = topPost();
    },
    /**
     * A fold, an unfold or a turn; with `density`, a change of Android's
     * Display size, which keeps the native list's offset in pixels, so in
     * points it scales by the old density over the new. Returns where the
     * reader's post moved on screen and the holes the native list landed on.
     */
    resize(next: Window, density?: { from: number; to: number }) {
      const post = reader ?? topPost();
      if (density) {
        const pixels = native * density.from;
        if (ownPlace) {
          native = pixels / density.to;
        } else {
          // The scroll view's `maintainVisibleContentPosition` keeps the
          // anchor view where it was on screen, in pixels.
          native = (pixels + anchorTop * (density.to - density.from)) / density.to;
        }
      }
      window = { ...next };
      manager.updateProps(props() as never);
      manager.updateLayoutParams(windowSize(), TOP_PADDING);
      settle();
      let landedOnHoles = 0;
      if (ownPlace) {
        landedOnHoles = follow(takeKeyedMasonryResize(data));
      } else {
        native = Math.min(Math.max(0, native), end());
        correct();
        landedOnHoles = holes();
        report();
        track();
      }
      return { moved: screenY(post.id) - post.y, landedOnHoles };
    },
    /** Posts arrive or leave; returns where the reader's post moved on screen. */
    setData(next: Item[]) {
      const post = topPost();
      reader = post;
      data = name(next);
      manager.updateProps(props() as never);
      manager.processDataUpdate();
      settle();
      if (ownPlace && takeKeyedMasonryShift(data) !== 0) follow(null);
      return screenY(post.id) - post.y;
    },
    /**
     * The reader scrolls up `distance` points a step at a time. Returns the
     * most a post on screen moved, at any step, by anything but the scroll:
     * a cell above it measured at a height its estimate missed.
     */
    scrollUpJump(distance: number, step = 60) {
      let worst = 0;
      const to = Math.max(0, native - distance);
      while (native - to > 0.5) {
        const post = topPost();
        const by = Math.min(step, native - to);
        native -= by;
        report(-1);
        worst = Math.max(worst, Math.abs(screenY(post.id) - post.y - by));
      }
      reader = topPost();
      return worst;
    },
    items: () => data,
    native: () => native,
    end,
    topPost,
  };
}

afterEach(() => {
  installKeyedMasonryLayouts();
});

describe('a creator page left to FlashList\'s correction (the fault this answers)', () => {
  it('loses the reader\'s place on a change of density: to the top at 420 → 360 dpi, past the end at 360 → 420', () => {
    const device = createCreatorGridDevice({ window: PHONE, ownPlace: false });
    device.scrollTo(9000);
    // The post at the top of the screen ends up screens below it, then screens above.
    expect(device.resize(PHONE_360_DPI, { from: 2.625, to: 2.25 }).moved).toBeGreaterThan(5000);
    device.scrollTo(9000);
    expect(device.resize(PHONE, { from: 2.25, to: 2.625 }).moved).toBeLessThan(-5000);
  });
});

describe('a creator page\'s grid keeps the reader\'s post by its own offset', () => {
  it('through an unfold and a fold back, landing on drawn cells', () => {
    for (const depth of [1200, 5000, 20000]) {
      const device = createCreatorGridDevice({ window: PHONE });
      device.scrollTo(depth);
      expect(device.resize(UNFOLDED), `unfold at ${depth}`).toEqual({ moved: 0, landedOnHoles: 0 });
      expect(device.resize(PHONE), `fold at ${depth}`).toEqual({ moved: 0, landedOnHoles: 0 });
    }
  });

  it('through the iPhone Duo\'s fold round trip, closed (two columns) to open flat (five) and back', () => {
    expect([gridOf(DUO_CLOSED).columns, gridOf(DUO_OPEN).columns]).toEqual([2, 5]);
    const device = createCreatorGridDevice({ window: DUO_CLOSED });
    device.scrollTo(7000);
    expect(device.resize(DUO_OPEN)).toEqual({ moved: 0, landedOnHoles: 0 });
    expect(device.resize(DUO_CLOSED)).toEqual({ moved: 0, landedOnHoles: 0 });
  });

  it('through a change of density and back (Android\'s Display size)', () => {
    const device = createCreatorGridDevice({ window: PHONE });
    device.scrollTo(9000);
    const post = device.topPost().id;
    expect(device.resize(PHONE_360_DPI, { from: 2.625, to: 2.25 })).toEqual({ moved: 0, landedOnHoles: 0 });
    expect(device.resize(PHONE, { from: 2.25, to: 2.625 })).toEqual({ moved: 0, landedOnHoles: 0 });
    expect(device.topPost().id).toBe(post);
  });

  it('keeps the post when posts arrive above it or leave, as FlashList\'s correction did', () => {
    const device = createCreatorGridDevice({ window: PHONE, count: 120 });
    device.scrollTo(6000);
    const items = creatorItems(120);
    // Two new posts at the top of the grid (a refetch on the way back from the reel).
    expect(device.setData([items[0], items[1], { kind: 'post', id: 'new-a' }, { kind: 'post', id: 'new-b' }, ...items.slice(2)])).toBe(0);
    // One of them taken out again, and a post far above the screen.
    const now = device.items().filter((item) => item.id !== 'new-a' && item.id !== 'post-3');
    expect(device.setData([...now])).toBe(0);
  });

  it('stays at the top when the reader is there', () => {
    const device = createCreatorGridDevice({ window: PHONE });
    device.scrollTo(0);
    device.resize(UNFOLDED);
    expect(device.native()).toBe(0);
  });

  it('scrolls back up after an unfold with nothing on screen moving but by the scroll', () => {
    // The cells above the screen were measured at the old width: each one's
    // picture is estimated at the new tile width, its caption kept, so
    // measuring them on the way up changes nothing. A phone's tile is wider
    // for its cell than a wider window's, so the width of a cell alone would
    // not tell it (7 points a row across the Duo's fold).
    for (const [from, to] of [[DUO_CLOSED, DUO_OPEN], [DUO_OPEN, DUO_CLOSED], [PHONE, UNFOLDED]] as const) {
      const device = createCreatorGridDevice({ window: from });
      device.scrollTo(8000);
      device.resize(to);
      expect(device.scrollUpJump(4000), `${from.width} → ${to.width}`).toBeLessThanOrEqual(1);
    }
  });

  it('would jump on the way up with heights grown in proportion, as a picture alone grows (why the page gives its own)', () => {
    const device = createCreatorGridDevice({ window: PHONE, heightAtWidth: null });
    device.scrollTo(8000);
    device.resize(UNFOLDED);
    expect(device.scrollUpJump(4000)).toBeGreaterThan(10);
  });
});
