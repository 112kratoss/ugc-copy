import { describe, expect, it } from 'vitest';

import {
  SEARCH_POST_GRID_ONE_ACROSS_FONT_SCALE,
  searchPostGridColumns,
  searchPostMaxMediaHeight,
} from '../lib/search-post-grid';
import { getShowcaseGridLayout, showcaseMediaShapeCap } from '../lib/showcase-feed-view-model';
import { MEDIUM_WINDOW_MIN_WIDTH } from '../lib/window-class';

const STANDARD_SCALES = [undefined, 0.82, 1, 1.24, 1.35];
const LARGE_SCALES = [SEARCH_POST_GRID_ONE_ACROSS_FONT_SCALE, 1.65, 2, 3.12];

// The search's posts sit inside the screen's 16pt margins, 10pt apart
// (`components/search-post-masonry.tsx`).
function columnWidth(windowWidth: number, columns: number) {
  return (windowWidth - 32 - 10 * (columns - 1)) / columns;
}

describe('searchPostGridColumns', () => {
  it('keeps a phone at two across, one at the accessibility text sizes, at every compact width', () => {
    for (let width = 0; width < MEDIUM_WINDOW_MIN_WIDTH; width += 1) {
      for (const scale of STANDARD_SCALES) expect(searchPostGridColumns(scale, width)).toBe(2);
      for (const scale of LARGE_SCALES) expect(searchPostGridColumns(scale, width)).toBe(1);
    }
    // Called as before, without a width: a phone's answer.
    expect(searchPostGridColumns(1)).toBe(2);
    expect(searchPostGridColumns(2)).toBe(1);
  });

  it("draws Explore's columns at the standard sizes in a wider window", () => {
    expect(searchPostGridColumns(1, 701)).toBe(3);
    expect(searchPostGridColumns(1, 800)).toBe(4);
    expect(searchPostGridColumns(1, 1280)).toBe(6);
    for (let width = 300; width <= 2000; width += 1) {
      expect(searchPostGridColumns(1, width)).toBe(getShowcaseGridLayout(width).columns);
    }
  });

  it('keeps cards at the accessibility sizes wide in a wider window, without one card spanning a tablet', () => {
    expect(searchPostGridColumns(2, 701)).toBe(2);
    expect(searchPostGridColumns(2, 800)).toBe(2);
    expect(searchPostGridColumns(2, 1280)).toBe(4);
    for (let width = MEDIUM_WINDOW_MIN_WIDTH; width <= 1400; width += 1) {
      const columns = searchPostGridColumns(2, width);
      // Half again the two-across cards that cut titles on a phone (184).
      expect(columnWidth(width, columns), String(width)).toBeGreaterThan(275);
      // Narrow enough that the tallest picture (the phone's shape) stays under
      // a tablet's height held sideways, 800.
      expect(columnWidth(width, columns), String(width)).toBeLessThanOrEqual(421);
      expect(searchPostMaxMediaHeight(columnWidth(width, columns), width)).toBeLessThan(720);
    }
  });
});

describe('searchPostMaxMediaHeight', () => {
  it('keeps the phone at 320, one or two across', () => {
    for (let width = 0; width < MEDIUM_WINDOW_MIN_WIDTH; width += 1) {
      expect(searchPostMaxMediaHeight(columnWidth(width, 2), width)).toBe(320);
      expect(searchPostMaxMediaHeight(columnWidth(width, 1), width)).toBe(320);
    }
  });

  it("keeps the phone's tallest shape in a wider window, never under 320", () => {
    for (const [width, columns] of [[701, 3], [800, 4], [1280, 6], [701, 2], [1280, 3]] as const) {
      const across = columnWidth(width, columns);
      const cap = searchPostMaxMediaHeight(across, width);
      expect(cap).toBe(showcaseMediaShapeCap(across));
      expect(cap).toBeGreaterThanOrEqual(320);
      // 320 over Explore's 189.7-wide pin.
      expect(cap / across).toBeCloseTo(Math.max(320 / across, 320 / 189.7), 1);
    }
  });
  it("holds a wider window's picture to half its frame's height, as Explore's grid does", () => {
    // Three across a 951pt window, the Duo's open screen, 669 tall.
    const across = columnWidth(951, 3);
    expect(searchPostMaxMediaHeight(across, 951, 669)).toBe(335);
    expect(searchPostMaxMediaHeight(across, 951)).toBe(showcaseMediaShapeCap(across));
    // A frame tall enough leaves the shape's cap as it was; a phone stays at 320.
    expect(searchPostMaxMediaHeight(across, 951, 1280)).toBe(showcaseMediaShapeCap(across));
    expect(searchPostMaxMediaHeight(columnWidth(390, 2), 390, 400)).toBe(320);
  });
});
