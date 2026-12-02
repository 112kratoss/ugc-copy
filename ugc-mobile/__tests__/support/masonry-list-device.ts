import { RecyclerViewManager } from '@shopify/flash-list/dist/recyclerview/RecyclerViewManager';


/**
 * A stand-in for the part of a phone FlashList's list manager talks to: it
 * draws the tiles the manager asks for, reports each one's real height back
 * (as a cell's measurement does after a commit), scrolls, and changes the data.
 * The manager, its masonry layout and its draw window are FlashList's own.
 */
export type DeviceTile = {
  id: string;
  /** The tile's height in a column `COLUMN_WIDTH` wide. */
  height: number;
  /**
   * A picture's shape over a caption, for a tile whose height follows its width
   * as an Explore pin's does: measured at any width as `width / ratio + footer`.
   */
  ratio?: number;
  footer?: number;
};

/** What a cell measures in a column this wide. */
function measuredHeight(tile: DeviceTile, columnWidth: number) {
  return tile.ratio ? Math.round(columnWidth / tile.ratio) + (tile.footer ?? 0) : tile.height;
}

type Position = { x: number; y: number };

type ManagerInternals = {
  isFirstPaintOnUiComplete: boolean;
  engagedIndicesTracker: { scrollOffset: number };
};

export const DEVICE_WINDOW = { width: 360, height: 780 };
export const DEVICE_DRAW_DISTANCE = 900;
const COLUMN_WIDTH = DEVICE_WINDOW.width / 2;

/** `name` is what the data is given to the list as: the test's way to name it a feed (`keyedMasonryData`). */
export function createMasonryListDevice(
  initial: readonly DeviceTile[],
  name: (data: readonly DeviceTile[]) => readonly DeviceTile[] = (data) => data,
) {
  let data = name(initial);
  // The window and the columns change only with `resize`, as a fold or a turn changes them.
  let windowSize = { ...DEVICE_WINDOW };
  let columns = 2;
  // The header above the first tile, as the last `resize` gave it. The native
  // list's offset counts it; the list's own (`offset`) starts at the first tile.
  let header = 0;
  const props = () => ({
    data,
    masonry: true,
    numColumns: columns,
    optimizeItemArrangement: true,
    // Explore's (`SHOWCASE_DRAW_DISTANCE`): how far past the screen tiles are drawn.
    drawDistance: DEVICE_DRAW_DISTANCE,
    keyExtractor: (tile: DeviceTile) => tile.id,
    maintainVisibleContentPosition: { disabled: true },
    renderItem: () => null,
  });
  const manager = new RecyclerViewManager<DeviceTile>(props() as never);
  const internals = manager as unknown as ManagerInternals;
  // The first render: FlashList's hook takes the props and the data in, and the
  // layout that follows gives the list its window (`useRecyclerViewManager`).
  manager.updateProps(props() as never);
  manager.processDataUpdate();
  manager.updateLayoutParams(windowSize, 0);

  /** Cells measure and report until the manager asks for no further render. */
  const settle = () => {
    for (let pass = 0; pass < 200; pass += 1) {
      const drawn = pass === 0 && manager.getRenderStack().size === 0
        ? []
        : Array.from(manager.getRenderStack().values()).map((entry) => entry.index);
      const measured = drawn
        .filter((index) => index < data.length)
        .map((index) => ({ index, dimensions: { width: windowSize.width / columns, height: measuredHeight(data[index], windowSize.width / columns) } }));
      const again = manager.modifyChildrenLayout(measured, data.length);
      internals.isFirstPaintOnUiComplete = true;
      if (!again) return;
    }
    throw new Error('the list never settled');
  };
  settle();
  settle();

  const offset = () => internals.engagedIndicesTracker.scrollOffset;
  let undrawn = 0;

  /** The tiles the reader would see as holes: on screen by the layout, and not among the cells drawn. */
  const countUndrawn = () => {
    const drawn = new Set(Array.from(manager.getRenderStack().values()).map((entry) => entry.index));
    const top = offset();
    data.forEach((_, index) => {
      const layout = manager.getLayout(index);
      if (layout.y + layout.height > top && layout.y < top + windowSize.height && !drawn.has(index)) undrawn += 1;
    });
  };

  /** Where each tile on screen is drawn, measured from the top of the screen. */
  const onScreen = () => {
    const top = offset();
    const seen = new Map<string, Position>();
    data.forEach((tile, index) => {
      const layout = manager.getLayout(index);
      if (layout.y + layout.height > top && layout.y < top + windowSize.height) {
        seen.set(tile.id, { x: layout.x, y: layout.y - top });
      }
    });
    return seen;
  };

  /**
   * Runs `step`, then the passes that follow it, and counts the tiles that were
   * on screen before and are drawn somewhere else on it after. `scrolledBy` is
   * how far the reader's own finger moved the list in the step.
   */
  const movesDuring = (step: () => void, scrolledBy = 0) => {
    const before = onScreen();
    step();
    settle();
    countUndrawn();
    const after = onScreen();
    let moved = 0;
    before.forEach((was, id) => {
      const now = after.get(id);
      if (!now) return;
      if (Math.abs(now.x - was.x) > 0.5 || Math.abs(now.y - (was.y - scrolledBy)) > 0.5) moved += 1;
    });
    return moved;
  };

  return {
    manager,
    offset,
    onScreen,
    tiles: () => data,
    /** How many times, over every step so far, a tile on screen was not drawn. */
    undrawn: () => undrawn,
    /** The reader scrolls to `to` in steps, as scroll events arrive; returns the on-screen moves. */
    scrollTo(to: number, stepSize = 60) {
      let moved = 0;
      while (Math.abs(to - offset()) > 0.5) {
        const from = offset();
        const next = to > from ? Math.min(to, from + stepSize) : Math.max(to, from - stepSize);
        moved += movesDuring(() => {
          manager.updateScrollOffset(next + header, { x: 0, y: next > from ? 1 : -1 });
        }, next - from);
      }
      return moved;
    },
    /** The reader scrolls until the grid ends, as far as a scroll view lets them. */
    scrollToEnd() {
      for (let pass = 0; pass < 50; pass += 1) {
        const end = manager.getMaxScrollOffset() - header;
        if (Math.abs(end - offset()) < 0.5) return;
        this.scrollTo(end);
      }
      throw new Error('the list never reached its end');
    },
    /** The list is given new data, as a render with a new `data` prop does; returns the on-screen moves. */
    setData(next: readonly DeviceTile[]) {
      return movesDuring(() => {
        data = name(next);
        manager.updateProps(props() as never);
        manager.processDataUpdate();
      });
    },
    /** Every tile's place in the content, by post. */
    layouts() {
      return new Map(data.map((tile, index) => {
        const layout = manager.getLayout(index);
        return [tile.id, { x: layout.x, y: layout.y, height: layout.height }] as const;
      }));
    },
    /**
     * The window takes a new width and the grid new columns, as a fold, an unfold
     * or a turn gives it: FlashList places every tile again and the list stays at
     * the same offset. `firstItemOffset` is the header's height at the new width.
     */
    resize(next: { width: number; height: number }, nextColumns: number, firstItemOffset = 0) {
      windowSize = { ...next };
      columns = nextColumns;
      header = firstItemOffset;
      manager.updateProps(props() as never);
      manager.updateLayoutParams(windowSize, firstItemOffset);
      settle();
    },
    /**
     * The tiles a native list scrolled straight to `at` would show blank: on
     * screen there by the layout, and not among the cells drawn now.
     */
    holesAt(at: number) {
      const drawn = new Set(Array.from(manager.getRenderStack().values()).map((entry) => entry.index));
      let holes = 0;
      data.forEach((_, index) => {
        const layout = manager.getLayout(index);
        if (layout.y + layout.height > at && layout.y < at + windowSize.height && !drawn.has(index)) holes += 1;
      });
      return holes;
    },
    layoutOf(id: string) {
      const index = data.findIndex((tile) => tile.id === id);
      const layout = manager.getLayout(index);
      return { x: layout.x, y: layout.y, height: layout.height };
    },
  };
}

/**
 * Tiles whose height follows their width, as Explore's pins do: a picture at a
 * common shape over a caption that keeps its height. For a change of width.
 */
export function shapedDeviceTiles(count: number, prefix = 'pin'): DeviceTile[] {
  const ratios = [1, 3 / 4, 9 / 16, 16 / 9, 4 / 5, 2 / 3];
  let seed = 11;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  return Array.from({ length: count }, (_, index) => {
    const ratio = ratios[Math.floor(next() * ratios.length)];
    return { id: `${prefix}-${index}`, height: Math.round(COLUMN_WIDTH / ratio) + 44, ratio, footer: 44 };
  });
}

/** Tiles at the shapes Explore draws: a column-wide picture at a common ratio over a caption. */
export function deviceTiles(count: number, prefix = 'post'): DeviceTile[] {
  const ratios = [1, 3 / 4, 9 / 16, 16 / 9, 4 / 5, 2 / 3];
  let seed = 7;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index}`,
    height: Math.round(COLUMN_WIDTH / ratios[Math.floor(next() * ratios.length)]) + 44,
  }));
}
