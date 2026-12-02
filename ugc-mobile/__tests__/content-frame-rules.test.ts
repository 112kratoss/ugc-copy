import { describe, expect, it } from 'vitest';

import { appShellFor } from '../lib/app-shell-layout';
import { profileGridLayout } from '../lib/profile-grid-layout';
import { feedMediaMaxHeight, homeFeedColumn, readableColumnInset, readableColumnWidth } from '../lib/readable-column';
import { SHOWCASE_GRID_PADDING, getShowcaseGridLayout, showcaseCardWidth } from '../lib/showcase-feed-view-model';
import { readableColumnMaxWidth, windowClassFor } from '../lib/window-class';

/**
 * What a tab screen draws beside the navigation (#1018's review, finding 4).
 * The window's class decides the kind of layout, and the frame, the room the
 * navigation leaves, decides its sizes. A window of 600 to 679pt leaves a frame
 * under 600 beside the 80pt rail (and from 768 the 216pt sidebar leaves 552 to
 * 623): read by its own width that frame would be a phone's, and Home's column
 * would hug the rail with the room left over at its right, Explore would draw a
 * phone's two columns 244pt wide. Read by the window's class it is a medium
 * window's: Home's column centred in the frame, the grids fitted to it.
 *
 * The grids keep their floor of one column more than a phone's in a medium
 * window. In the frames under 572 that floor decides: Explore draws three pins
 * of 160 to 173 where a fit alone would draw two of 244 to 270 (a phone's pin is
 * 189.7), and Profile four tiles of 115 to 124 where a fit would draw three of
 * about 160 (a phone's is 119). The floor keeps the pins nearer a phone's.
 */

const HEIGHT = 900;

/** Per window: the frame beside its navigation, Home's inset, Explore's and Profile's columns, the readable column. */
const ROWS: { window: number; frame: number; home: number; explore: number; profile: number; readable: [number, number] }[] = [
  { window: 599, frame: 599, home: 0, explore: 2, profile: 3, readable: [599, 0] },
  { window: 600, frame: 520, home: 45, explore: 3, profile: 4, readable: [520, 0] },
  { window: 640, frame: 560, home: 65, explore: 3, profile: 4, readable: [560, 0] },
  { window: 679, frame: 599, home: 84.5, explore: 3, profile: 4, readable: [599, 0] },
  { window: 680, frame: 600, home: 85, explore: 3, profile: 4, readable: [600, 0] },
  { window: 701, frame: 621, home: 95.5, explore: 3, profile: 4, readable: [621, 0] },
  { window: 767, frame: 687, home: 128.5, explore: 3, profile: 4, readable: [640, 23.5] },
  { window: 768, frame: 552, home: 61, explore: 3, profile: 4, readable: [552, 0] },
  { window: 800, frame: 584, home: 77, explore: 3, profile: 4, readable: [584, 0] },
  { window: 839, frame: 623, home: 96.5, explore: 3, profile: 4, readable: [623, 0] },
  { window: 840, frame: 624, home: 97, explore: 3, profile: 4, readable: [624, 0] },
];

describe('what a tab screen draws beside the navigation', () => {
  for (const row of ROWS) {
    it(`lays out a ${row.window}pt window's frame of ${row.frame} by the window's class`, () => {
      const { frame } = appShellFor({ width: row.window, height: HEIGHT });
      expect(frame.width).toBe(row.frame);
      const compact = row.window < 600;

      // Home: its 430 column, against the left edge on a phone, centred in the frame otherwise.
      expect(homeFeedColumn(frame.width, frame.windowClass)).toEqual({ width: 430, inset: row.home });
      expect(feedMediaMaxHeight(frame.width, frame.height, frame.windowClass)).toBe(compact ? null : HEIGHT * 0.8);

      // Explore and Profile: a phone's columns on a phone, fitted to the frame otherwise.
      expect(getShowcaseGridLayout(frame.width, frame.windowClass).columns).toBe(row.explore);
      const profile = profileGridLayout(frame.width, frame.windowClass);
      expect(profile.columns).toBe(row.profile);
      expect(profile.spacing).toBe(compact ? 'trailing' : 'around');

      // The readable column: the frame's width up to 640, centred in it.
      expect(readableColumnMaxWidth(frame.width, frame.windowClass)).toBe(compact ? null : 640);
      expect(readableColumnWidth(frame.width, frame.windowClass)).toBe(row.readable[0]);
      expect(readableColumnInset(frame.width, frame.windowClass)).toBe(row.readable[1]);
    });
  }

  it("keeps Explore's pins and Profile's tiles about a phone's beside the navigation", () => {
    for (const row of ROWS.filter((candidate) => candidate.window >= 600)) {
      const { frame } = appShellFor({ width: row.window, height: HEIGHT });
      const grid = getShowcaseGridLayout(frame.width, frame.windowClass);
      const pin = showcaseCardWidth(frame.width, SHOWCASE_GRID_PADDING, grid.columnGap, grid.columns);
      // A phone's pin is 189.7 wide.
      expect(pin).toBeGreaterThanOrEqual(155);
      expect(pin).toBeLessThanOrEqual(230);
      // A phone's tile is 119 wide.
      const tile = profileGridLayout(frame.width, frame.windowClass).tileWidth;
      expect(tile).toBeGreaterThanOrEqual(110);
      expect(tile).toBeLessThanOrEqual(160);
    }
  });

  it("would draw a phone's layout in a medium window's frame if the frame's own width chose the kind", () => {
    // The review's finding, as the rules answer a width alone: a frame of 520
    // read by itself is compact. Every tab screen gives the window's class.
    expect(homeFeedColumn(520)).toEqual({ width: 430, inset: 0 });
    expect(getShowcaseGridLayout(520).columns).toBe(2);
    expect(homeFeedColumn(520, 'medium')).toEqual({ width: 430, inset: 45 });
    expect(getShowcaseGridLayout(520, 'medium').columns).toBe(3);
  });

  it('reads a width given alone as a window (a pushed screen, a sheet), as before', () => {
    for (const width of [411, 599, 600, 701, 800, 840, 1280]) {
      const windowClass = windowClassFor(width);
      expect(homeFeedColumn(width)).toEqual(homeFeedColumn(width, windowClass));
      expect(feedMediaMaxHeight(width, HEIGHT)).toBe(feedMediaMaxHeight(width, HEIGHT, windowClass));
      expect(profileGridLayout(width)).toEqual(profileGridLayout(width, windowClass));
      expect(getShowcaseGridLayout(width)).toEqual(getShowcaseGridLayout(width, windowClass));
      expect(readableColumnWidth(width)).toBe(readableColumnWidth(width, windowClass));
      expect(readableColumnInset(width)).toBe(readableColumnInset(width, windowClass));
      expect(readableColumnMaxWidth(width)).toBe(readableColumnMaxWidth(width, windowClass));
    }
  });
});
