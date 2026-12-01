import { readFileSync } from 'node:fs';
import path from 'node:path';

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

import { installKeyedMasonryLayouts } from '@/lib/keyed-masonry-layouts';

/**
 * Rule 5 of `lib/keyed-masonry-layouts.ts`: a plain grid (Profile's, a creator
 * page's) keeps the reader's place through a fold, an unfold or a turn, drawn
 * where the list lands.
 *
 * The list manager and its grid layout are FlashList's own. What runs after a
 * commit in FlashList's React hook (`applyOffsetCorrection` in
 * `useRecyclerViewController.tsx`, read here as of 2.3.2) is played by
 * `correct`: it looks for the cell it tracks among the cells drawn, and
 * scrolls the native list by as far as that cell moved.
 */

type Cell = { id: string };
type Window = { width: number; height: number };
type ManagerInternals = { isFirstPaintOnUiComplete: boolean; engagedIndicesTracker: { scrollOffset: number } };

const PHONE: Window = { width: 411, height: 840 };
const UNFOLDED: Window = { width: 701, height: 760 };
const TABLET_UPRIGHT: Window = { width: 800, height: 1180 };
const TABLET_SIDEWAYS: Window = { width: 1280, height: 700 };

/** Profile's tile: 0.74 across over down, a gap under it; the list's padding off the width. */
const profileCell = (cellWidth: number) => Math.round((cellWidth - 8) / 0.74) + 8;
/** A creator page's tile: a 4:5 picture over a caption, half a gap each side and a gap under it. */
const creatorCell = (cellWidth: number) => Math.round((cellWidth - 10) * 1.25) + 92 + 10;

function createGridDevice({
  columns: initialColumns,
  window,
  cellHeight,
  drawDistance,
  header = 600,
  count = 600,
  disabled = false,
}: {
  columns: number;
  window: Window;
  cellHeight: (cellWidth: number) => number;
  drawDistance: number;
  header?: number;
  count?: number;
  disabled?: boolean;
}) {
  const data: Cell[] = Array.from({ length: count }, (_, index) => ({ id: `post-${index}` }));
  let windowSize = { ...window };
  let columns = initialColumns;
  let firstItemOffset = header;
  const props = () => ({
    data,
    numColumns: columns,
    drawDistance,
    keyExtractor: (cell: Cell) => cell.id,
    renderItem: () => null,
    ...(disabled ? { maintainVisibleContentPosition: { disabled: true } } : {}),
  });
  const manager = new RecyclerViewManager<Cell>(props() as never);
  const internals = manager as unknown as ManagerInternals;
  manager.updateProps(props() as never);
  manager.processDataUpdate();
  manager.updateLayoutParams(windowSize, firstItemOffset);

  const cellWidth = () => windowSize.width / columns;
  const drawn = () => new Set(Array.from(manager.getRenderStack().values()).map((entry) => entry.index));

  /** Cells measure and report until the manager asks for no further render. */
  const settle = () => {
    for (let pass = 0; pass < 200; pass += 1) {
      const measured = [...drawn()]
        .filter((index) => index < data.length)
        .map((index) => ({ index, dimensions: { width: cellWidth(), height: cellHeight(cellWidth()) } }));
      const again = manager.modifyChildrenLayout(measured, data.length);
      internals.isFirstPaintOnUiComplete = true;
      if (!again) return;
    }
    throw new Error('the list never settled');
  };
  settle();
  settle();

  /** The native list's offset, which FlashList's own follows from scroll events. */
  let native = manager.getAbsoluteLastScrollOffset();
  /** FlashList's tracked cell, taken as each commit ends (`computeFirstVisibleIndexForOffsetCorrection`). */
  let tracked = { key: '', y: 0 };
  const track = () => {
    const index = Math.max(0, manager.computeVisibleIndices().startIndex);
    tracked = { key: manager.getDataKey(index), y: manager.getLayout(index).y };
  };
  /** `applyOffsetCorrection` with the data unchanged: the tracked cell, if drawn, is followed. */
  const correct = () => {
    const index = manager.getEngagedIndices().findValue((at: number) => manager.getDataKey(at) === tracked.key);
    let diff = 0;
    if (index !== undefined && index >= 0) diff = manager.getLayout(index).y - tracked.y;
    native += diff;
    return { found: index !== undefined && index >= 0, diff };
  };
  /** A scroll event from the native list. */
  const report = () => {
    manager.updateScrollOffset(native);
    settle();
  };
  track();

  /** Cells on screen at the native list's offset that are not drawn: holes. */
  const holes = () => {
    const top = native - firstItemOffset;
    const cells = drawn();
    let missing = 0;
    data.forEach((_, index) => {
      const layout = manager.getLayout(index);
      if (layout.y + layout.height > top && layout.y < top + windowSize.height && !cells.has(index)) missing += 1;
    });
    return missing;
  };
  const screenY = (key: string) => {
    const index = data.findIndex((cell) => cell.id === key);
    return firstItemOffset + manager.getLayout(index).y - native;
  };

  return {
    /** The reader scrolls the native list to `to`, a scroll event at a time, each commit tracking. */
    scrollTo(to: number, step = 80) {
      while (Math.abs(native - to) > 0.5) {
        native = native < to ? Math.min(to, native + step) : Math.max(to, native - step);
        report();
        track();
      }
    },
    /** The native list moves without a commit after it: FlashList's tracked cell is older than the offset. */
    nudge(by: number) {
      native += by;
      manager.updateScrollOffset(native);
    },
    /**
     * A fold, an unfold or a turn: the window and the columns change (and the
     * header's height with the readable column), FlashList takes them, its
     * cells are drawn and measured, and its correction runs. Returns where the
     * cell it tracked moved on screen, whether it was found, and the holes the
     * native list landed on before any scroll event came back.
     */
    resize(next: Window, nextColumns: number, nextHeader = firstItemOffset) {
      const key = tracked.key;
      const before = screenY(key);
      const headerMoved = nextHeader - firstItemOffset;
      windowSize = { ...next };
      columns = nextColumns;
      firstItemOffset = nextHeader;
      manager.updateProps(props() as never);
      manager.updateLayoutParams(windowSize, firstItemOffset);
      settle();
      const { found } = correct();
      const landedOnHoles = holes();
      const moved = screenY(key) - before - headerMoved;
      report();
      track();
      return { found, moved, landedOnHoles };
    },
    native: () => native,
    listOffset: () => internals.engagedIndicesTracker.scrollOffset,
    firstOnScreen: () => tracked.key,
  };
}

afterEach(() => {
  installKeyedMasonryLayouts();
});

describe('FlashList as installed', () => {
  it('is the version rule 5 was read against, and its correction looks for the cell among those drawn', () => {
    // On a new version: read RVGridLayoutManagerImpl.updateLayoutParams and
    // useRecyclerViewController's applyOffsetCorrection again, run this file,
    // check Profile on a device unfolded deep in a grid, then move these pins.
    const root = path.resolve(__dirname, '../node_modules/@shopify/flash-list');
    const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };
    expect(manifest.version).toBe('2.3.2');
    const hook = readFileSync(path.join(root, 'src/recyclerview/hooks/useRecyclerViewController.tsx'), 'utf8');
    expect(hook).toContain('.getEngagedIndices()');
    expect(hook).toContain('scrollAnchorRef.current?.scrollBy(diff)');
  });

  it('still loses the place deep in a grid when left alone (the fault rule 5 answers)', () => {
    // When this fails FlashList has fixed it: take rule 5 out of lib/keyed-masonry-layouts.ts.
    installKeyedMasonryLayouts()?.();
    const device = createGridDevice({ columns: 3, window: PHONE, cellHeight: profileCell, drawDistance: 400 });
    device.scrollTo(5000);
    const unfold = device.resize(UNFOLDED, 4);
    expect(unfold.found && unfold.landedOnHoles === 0).toBe(false);
  });
});

describe('a grid through a change of width (rule 5)', () => {
  const profile = (window = PHONE, columns = 3) => createGridDevice({ columns, window, cellHeight: profileCell, drawDistance: 400 });
  const creator = (window = PHONE, columns = 2) => createGridDevice({ columns, window, cellHeight: creatorCell, drawDistance: 900 });

  it('keeps the cell at the top of the screen where it was, from the first screen to far down', () => {
    for (const depth of [300, 1000, 2000, 5000, 20000]) {
      const device = profile();
      device.scrollTo(depth);
      const unfold = device.resize(UNFOLDED, 4);
      expect(unfold, `unfold at ${depth}`).toEqual({ found: true, moved: 0, landedOnHoles: 0 });
    }
  });

  it('lands on drawn cells and keeps the place folding back, turning a tablet, and on a creator page', () => {
    const folding = profile(UNFOLDED, 4);
    folding.scrollTo(20000);
    expect(folding.resize(PHONE, 3)).toEqual({ found: true, moved: 0, landedOnHoles: 0 });

    const turning = profile(TABLET_UPRIGHT, 5);
    turning.scrollTo(1000);
    expect(turning.resize(TABLET_SIDEWAYS, 8)).toEqual({ found: true, moved: 0, landedOnHoles: 0 });
    expect(turning.resize(TABLET_UPRIGHT, 5)).toEqual({ found: true, moved: 0, landedOnHoles: 0 });

    const page = creator();
    page.scrollTo(16000);
    expect(page.resize(UNFOLDED, 3)).toEqual({ found: true, moved: 0, landedOnHoles: 0 });
    expect(page.resize(PHONE, 2)).toEqual({ found: true, moved: 0, landedOnHoles: 0 });
  });

  it('keeps the place when the header grows with the readable column, moving only by what it grew', () => {
    const device = profile();
    device.scrollTo(5000);
    // `moved` is counted net of the header: the cells below it move down by as much.
    expect(device.resize(UNFOLDED, 4, 640)).toEqual({ found: true, moved: 0, landedOnHoles: 0 });
    expect(device.resize(PHONE, 3, 600)).toEqual({ found: true, moved: 0, landedOnHoles: 0 });
  });

  it('lands on drawn cells when the list moved after FlashList last took its place', () => {
    const device = profile();
    device.scrollTo(5000);
    // Within a row, no commit: FlashList's tracked cell is the one it took at 5000.
    device.nudge(40);
    const unfold = device.resize(UNFOLDED, 4);
    expect(unfold.found).toBe(true);
    expect(unfold.landedOnHoles).toBe(0);
  });

  it('moves nothing at the top, or when neither the width nor the columns change', () => {
    const top = profile();
    // The header on screen, the first row under it.
    top.scrollTo(0);
    expect(top.resize(UNFOLDED, 4)).toEqual({ found: true, moved: 0, landedOnHoles: 0 });
    expect(top.native()).toBe(0);

    const still = profile();
    still.scrollTo(5000);
    const offset = still.listOffset();
    still.resize(PHONE, 3);
    expect(still.listOffset()).toBe(offset);
  });

  it('leaves a grid alone that turned FlashList\'s correction off', () => {
    const stock = createGridDevice({ columns: 3, window: PHONE, cellHeight: profileCell, drawDistance: 400, disabled: true });
    stock.scrollTo(5000);
    const offset = stock.listOffset();
    stock.resize(UNFOLDED, 4);
    // The list stays at its offset, as FlashList leaves it (the scroll event changes nothing).
    expect(stock.listOffset()).toBe(offset);
  });
});
