import { describe, expect, it } from 'vitest';

import {
  REEL_PANEL_MAX_WIDTH,
  REEL_PANEL_MIN_HEIGHT,
  REEL_PANEL_MIN_WIDTH,
  crossesIntoPanel,
  reelPanelLayout,
  reelScreenFor,
} from '../lib/reel-panel-layout';
import { EXPANDED_WINDOW_MIN_WIDTH } from '../lib/window-class';

describe('the details panel beside the reel', () => {
  it('never shows on a phone or a medium window: they keep the swipe-left page', () => {
    for (let width = 0; width < EXPANDED_WINDOW_MIN_WIDTH; width += 9) {
      for (const height of [411, 640, 841, 923, 1280]) {
        expect(reelPanelLayout({ width, height })).toBeNull();
        expect(reelScreenFor({ width, height })).toEqual({ width, height });
      }
    }
    // An unfolded foldable and a tablet held upright.
    expect(reelPanelLayout({ width: 701, height: 841 })).toBeNull();
    expect(reelPanelLayout({ width: 800, height: 1280 })).toBeNull();
  });

  it('keeps the swipe on a phone turned sideways, wide as it is', () => {
    expect(reelPanelLayout({ width: 923, height: 411 })).toBeNull();
    expect(reelPanelLayout({ width: 932, height: 430 })).toBeNull();
    expect(reelPanelLayout({ width: 1280, height: REEL_PANEL_MIN_HEIGHT - 1 })).toBeNull();
  });

  it('stands beside the media on a tablet held sideways', () => {
    expect(reelPanelLayout({ width: 1280, height: 800 })).toEqual({ panelWidth: 410, reelWidth: 870 });
    expect(reelScreenFor({ width: 1280, height: 800 })).toEqual({ width: 870, height: 800 });
  });

  it('is never narrower than a phone, nor wider than reads well', () => {
    expect(reelPanelLayout({ width: EXPANDED_WINDOW_MIN_WIDTH, height: 600 })?.panelWidth).toBe(REEL_PANEL_MIN_WIDTH);
    expect(reelPanelLayout({ width: 1600, height: 1000 })?.panelWidth).toBe(REEL_PANEL_MAX_WIDTH);
    for (let width = EXPANDED_WINDOW_MIN_WIDTH; width <= 2000; width += 17) {
      const layout = reelPanelLayout({ width, height: 800 });
      expect(layout).not.toBeNull();
      expect(layout!.panelWidth).toBeGreaterThanOrEqual(REEL_PANEL_MIN_WIDTH);
      expect(layout!.panelWidth).toBeLessThanOrEqual(REEL_PANEL_MAX_WIDTH);
      expect(layout!.panelWidth + layout!.reelWidth).toBe(width);
    }
  });

  it('answers a window not yet measured as no panel', () => {
    expect(reelPanelLayout({ width: 0, height: 0 })).toBeNull();
    expect(reelPanelLayout({ width: Number.NaN, height: 800 })).toBeNull();
  });
});

describe('a close the reel shrinks itself, beside the panel', () => {
  // A tablet held sideways: the reel's pane is 870pt of a 1280pt window.
  const pane = { width: 870 };
  const window = { width: 1280 };

  it('follows a tile that lies in the reel\'s pane, up to its edge', () => {
    expect(crossesIntoPanel({ x: 100, width: 200 }, pane, window)).toBe(false);
    expect(crossesIntoPanel({ x: 670, width: 200 }, pane, window)).toBe(false);
    // A tile partly off the left of the screen is not the panel's concern.
    expect(crossesIntoPanel({ x: -60, width: 200 }, pane, window)).toBe(false);
  });

  it('does not follow one that reaches into the panel, or lies in it', () => {
    expect(crossesIntoPanel({ x: 800, width: 200 }, pane, window)).toBe(true);
    expect(crossesIntoPanel({ x: 900, width: 120 }, pane, window)).toBe(true);
  });

  it('is never the question on a window with no panel, whose pane is the window', () => {
    const phone = { width: 411 };
    expect(crossesIntoPanel({ x: 300, width: 200 }, phone, phone)).toBe(false);
    expect(crossesIntoPanel({ x: 0, width: 411 }, phone, phone)).toBe(false);
    // The pane and the window measured a hair apart are the same width.
    expect(crossesIntoPanel({ x: 300, width: 200 }, { width: 411.3 }, { width: 411.5 })).toBe(false);
  });
});
