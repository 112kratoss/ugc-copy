import { describe, expect, it } from 'vitest';

import {
  adaptiveGridColumns,
  EXPANDED_WINDOW_MIN_WIDTH,
  MEDIUM_WINDOW_MIN_WIDTH,
  READABLE_COLUMN_MAX_WIDTH,
  readableColumnMaxWidth,
  SHEET_MAX_WIDTH,
  sheetPanelFrame,
  TWO_PANE_MIN_HEIGHT,
  type AdaptiveGrid,
  windowClassFor,
  windowHoldsTwoPanes,
} from '../lib/window-class';
import { reelPanelLayout } from '../lib/reel-panel-layout';
import { createPanes } from '../lib/create-pane-layout';

describe('windowClassFor', () => {
  it("reads Material's breakpoints off the window's width", () => {
    expect(MEDIUM_WINDOW_MIN_WIDTH).toBe(600);
    expect(EXPANDED_WINDOW_MIN_WIDTH).toBe(840);
    expect(windowClassFor(360)).toBe('compact');
    expect(windowClassFor(599.9)).toBe('compact');
    expect(windowClassFor(600)).toBe('medium');
    expect(windowClassFor(839)).toBe('medium');
    expect(windowClassFor(840)).toBe('expanded');
    expect(windowClassFor(1280)).toBe('expanded');
  });

  it('calls every phone held upright compact, and the sizes Phase 0 drew wider', () => {
    // Galaxy S24 and Pixel 9a 411, iPhone 17 Pro Max 440, a small Android 360.
    for (const phone of [360, 393, 411, 440]) expect(windowClassFor(phone)).toBe('compact');
    expect(windowClassFor(701)).toBe('medium'); // unfolded foldable
    expect(windowClassFor(800)).toBe('medium'); // 10-inch tablet upright
    expect(windowClassFor(923)).toBe('expanded'); // a phone turned sideways
  });
});

describe('adaptiveGridColumns', () => {
  const grid: AdaptiveGrid = { compact: 2, cellWidth: 220, insetWidth: 16, max: 6 };

  it('keeps the phone count in a compact window, whatever the cells would fit', () => {
    for (let width = 0; width < MEDIUM_WINDOW_MIN_WIDTH; width += 1) {
      expect(adaptiveGridColumns(width, grid)).toBe(2);
    }
  });

  it('gives a wider window at least one column more than a phone', () => {
    // 600 fits 2.65 cells of 220: rounded up to 3, and never fewer than 3 however wide the cells.
    expect(adaptiveGridColumns(600, grid)).toBe(3);
    expect(adaptiveGridColumns(600, { ...grid, cellWidth: 400 })).toBe(3);
  });

  it('fits as many cells of about the target width as the window holds, up to the most', () => {
    expect(adaptiveGridColumns(701, grid)).toBe(3);
    expect(adaptiveGridColumns(1024, grid)).toBe(5);
    expect(adaptiveGridColumns(1280, grid)).toBe(6);
    expect(adaptiveGridColumns(3000, grid)).toBe(6);
  });

  it('never caps the readable column of a compact window, and caps every wider one at 640', () => {
    expect(READABLE_COLUMN_MAX_WIDTH).toBe(640);
    for (let width = 0; width < MEDIUM_WINDOW_MIN_WIDTH; width += 1) {
      expect(readableColumnMaxWidth(width)).toBeNull();
    }
    for (const width of [600, 701, 800, 840, 1280, 2000]) {
      expect(readableColumnMaxWidth(width)).toBe(640);
    }
  });

  it('only ever adds columns as the window widens', () => {
    let last = 0;
    for (let width = 300; width <= 2400; width += 1) {
      const columns = adaptiveGridColumns(width, grid);
      expect(columns).toBeGreaterThanOrEqual(last);
      last = columns;
    }
  });
});

describe('windowHoldsTwoPanes', () => {
  it('keeps one pane on every phone and every medium window, whatever their height', () => {
    for (let width = 0; width < EXPANDED_WINDOW_MIN_WIDTH; width += 1) {
      for (const height of [0, 411, 640, 841, 923, 1280, 2560]) {
        expect(windowHoldsTwoPanes({ width, height })).toBe(false);
      }
    }
    expect(windowHoldsTwoPanes({ width: 701, height: 841 })).toBe(false); // unfolded foldable
    expect(windowHoldsTwoPanes({ width: 800, height: 1280 })).toBe(false); // tablet upright
  });

  it("keeps one pane on a short wide window: a phone turned sideways (Material's compact height)", () => {
    expect(TWO_PANE_MIN_HEIGHT).toBe(480);
    expect(windowHoldsTwoPanes({ width: 923, height: 411 })).toBe(false);
    expect(windowHoldsTwoPanes({ width: 932, height: 430 })).toBe(false);
    expect(windowHoldsTwoPanes({ width: 1280, height: TWO_PANE_MIN_HEIGHT - 1 })).toBe(false);
  });

  it('gives two panes to an expanded window tall enough for them', () => {
    expect(windowHoldsTwoPanes({ width: EXPANDED_WINDOW_MIN_WIDTH, height: TWO_PANE_MIN_HEIGHT })).toBe(true);
    expect(windowHoldsTwoPanes({ width: 841, height: 701 })).toBe(true); // unfolded foldable turned sideways
    expect(windowHoldsTwoPanes({ width: 1280, height: 800 })).toBe(true); // tablet held sideways
  });

  it('answers a window not yet measured as one pane', () => {
    expect(windowHoldsTwoPanes({ width: 0, height: 0 })).toBe(false);
    expect(windowHoldsTwoPanes({ width: Number.NaN, height: 800 })).toBe(false);
    expect(windowHoldsTwoPanes({ width: 1280, height: Number.NaN })).toBe(false);
  });

  it('is the one rule the reel and Create split by, so they split at the same windows', () => {
    for (let width = 0; width <= 2000; width += 7) {
      for (let height = 0; height <= 1400; height += 13) {
        const twoPanes = windowHoldsTwoPanes({ width, height });
        expect(reelPanelLayout({ width, height }) !== null, `reel ${width}x${height}`).toBe(twoPanes);
        expect(createPanes({ width, height }) !== null, `create ${width}x${height}`).toBe(twoPanes);
      }
    }
  });
});

// W8: a sheet keeps clear of the window's side insets (the iPhone Duo's 84pt
// on the right, a camera cutout turned to one side), centred in the room
// between them; its scrim still covers the window. Without an inset nothing
// changes.
describe('sheetPanelFrame', () => {
  it('is what a sheet has always been without an inset: the window on a phone, 560 centred wider', () => {
    expect(sheetPanelFrame(411, { left: 0, right: 0 })).toBeNull();
    expect(sheetPanelFrame(1280, { left: 0, right: 0 })).toEqual({ width: '100%', maxWidth: SHEET_MAX_WIDTH, alignSelf: 'center' });
  });

  it('spans the room between the insets on a compact window', () => {
    expect(sheetPanelFrame(466, { left: 0, right: 84 })).toEqual({ marginLeft: 0, marginRight: 84 });
    expect(sheetPanelFrame(560, { left: 24, right: 0 })).toEqual({ marginLeft: 24, marginRight: 0 });
  });

  it('is held to 560, or to the room if less, and centred in that room on a wider one', () => {
    expect(sheetPanelFrame(951, { left: 0, right: 84 })).toEqual({ width: SHEET_MAX_WIDTH, alignSelf: 'center', marginLeft: 0, marginRight: 84 });
    expect(sheetPanelFrame(620, { left: 0, right: 84 })).toEqual({ width: 536, alignSelf: 'center', marginLeft: 0, marginRight: 84 });
  });
});
