import { describe, expect, it } from 'vitest';

import {
  REEL_PANEL_MAX_WIDTH,
  REEL_PANEL_MIN_HEIGHT,
  REEL_PANEL_MIN_WIDTH,
  crossesIntoPanel,
  reelPanelLayout,
  reelScreenFor,
  reelStageSides,
} from '../lib/reel-panel-layout';
import { NO_SIDE_INSETS } from '../lib/app-shell-layout';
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
    expect(reelPanelLayout({ width: 1280, height: 800 })).toEqual({ panelWidth: 410, reelWidth: 870, panelInset: 0 });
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

  it('follows a tile that lies in the reel\'s pane, up to its edge', () => {
    expect(crossesIntoPanel({ x: 100, width: 200 }, pane)).toBe(false);
    expect(crossesIntoPanel({ x: 670, width: 200 }, pane)).toBe(false);
    // A tile partly off the left of the screen is not the panel's concern.
    expect(crossesIntoPanel({ x: -60, width: 200 }, pane)).toBe(false);
    // Half a point is measuring, not the panel.
    expect(crossesIntoPanel({ x: 670.4, width: 200 }, pane)).toBe(false);
  });

  it('does not follow one that reaches into the panel, or lies in it', () => {
    expect(crossesIntoPanel({ x: 800, width: 200 }, pane)).toBe(true);
    expect(crossesIntoPanel({ x: 900, width: 120 }, pane)).toBe(true);
  });
});

// W8: a right inset (the iPhone Duo's 84pt, a camera cutout turned to the
// right). The panel stands at the right edge: its ground runs under the inset
// and its content starts inside it, the panel as wide as the room left would
// make it.
describe('the details panel beside a right inset', () => {
  it('widens its ground over the inset and keeps its content clear of it', () => {
    const plain = reelPanelLayout({ width: 1280, height: 800 })!;
    const inset = reelPanelLayout({ width: 1280, height: 800 }, 48)!;
    expect(inset.panelInset).toBe(48);
    expect(inset.panelWidth - inset.panelInset).toBe(Math.round(Math.min(REEL_PANEL_MAX_WIDTH, Math.max(REEL_PANEL_MIN_WIDTH, 1232 * 0.32))));
    expect(inset.reelWidth + inset.panelWidth).toBe(1280);
    expect(plain.panelInset).toBe(0);
    // The Duo opened: 951 x 669, 84 on the right.
    expect(reelPanelLayout({ width: 951, height: 669 }, 84)).toEqual({ panelWidth: 444, reelWidth: 507, panelInset: 84 });
    expect(reelScreenFor({ width: 951, height: 669 }, 84)).toEqual({ width: 507, height: 669 });
  });

  it('reads an inset that is not a size as none, and keeps a phone\'s swipe whatever the inset', () => {
    for (const bad of [0, -12, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(reelPanelLayout({ width: 1280, height: 800 }, bad)).toEqual(reelPanelLayout({ width: 1280, height: 800 }));
    }
    expect(reelPanelLayout({ width: 923, height: 411 }, 48)).toBeNull();
    expect(reelScreenFor({ width: 923, height: 411 }, 48)).toEqual({ width: 923, height: 411 });
  });
});

describe("the reel's pane beside the panel", () => {
  it('keeps the window\'s insets in one pane, and leaves the right one to the panel beside it', () => {
    const duo = { left: 0, right: 84 };
    expect(reelStageSides(duo, false)).toBe(duo);
    expect(reelStageSides(duo, true)).toBe(NO_SIDE_INSETS);
    expect(reelStageSides({ left: 32, right: 48 }, true)).toEqual({ left: 32, right: 0 });
    expect(reelStageSides(NO_SIDE_INSETS, true)).toBe(NO_SIDE_INSETS);
  });
});
