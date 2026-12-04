import { describe, expect, it } from 'vitest';

import { appShellFor } from '../lib/app-shell-layout';
import { profileGridLayout } from '../lib/profile-grid-layout';
import {
  feedMediaMaxHeight,
  homeColumnPlace,
  homeFeedColumn,
  homePanes,
  readableColumnInset,
  readableColumnWidth,
} from '../lib/readable-column';
import { SHOWCASE_GRID_PADDING, getShowcaseGridLayout, showcaseCardWidth, showcaseColumnCountWidth } from '../lib/showcase-feed-view-model';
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

  /**
   * Beside the sidebar, open and folded (W3). A tablet held upright leaves a
   * frame of 584 beside the open sidebar and 720 beside the rail it folds to,
   * and held sideways 1064 and 1200. The bounds are the ones above.
   *
   * Explore keeps its count through the fold, three upright and five sideways:
   * the fold widens the pins, and the masonry never deals its posts into other
   * columns. Adding a column there would take a smaller cell, which draws pins
   * under the 180 Explore holds in every window just past each added column
   * (`showcase-feed-view-model.test.ts`): between frames of 731 and 767 no
   * whole number of columns keeps a pin within 180 to 230.
   *
   * Profile's grid is not a masonry, and its order holds through a change of
   * columns, so the room a fold gives goes to a column more: four and five
   * upright, seven and eight sideways, tiles of 130 to 140. A cell of 160 drew
   * 165 beside the folded sidebar and 164 at the tablet's own sideways frame.
   */
  it.each([
    { window: { width: 800, height: 1280 }, frames: [584, 720], explore: [3, 3], profile: [4, 5] },
    { window: { width: 1280, height: 800 }, frames: [1064, 1200], explore: [5, 5], profile: [7, 8] },
  ])(
    'lays out Explore and Profile beside the sidebar at $window.width×$window.height, open and folded',
    ({ window, frames, explore, profile }) => {
      [false, true].forEach((sidebarFolded, index) => {
        const { frame } = appShellFor(window, { sidebarFolded });
        expect(frame.width).toBe(frames[index]);
        const grid = getShowcaseGridLayout(frame.width, frame.windowClass);
        expect(grid.columns).toBe(explore[index]);
        const pin = showcaseCardWidth(frame.width, SHOWCASE_GRID_PADDING, grid.columnGap, grid.columns);
        expect(pin).toBeGreaterThanOrEqual(155);
        expect(pin).toBeLessThanOrEqual(230);
        const tiles = profileGridLayout(frame.width, frame.windowClass);
        expect(tiles.columns).toBe(profile[index]);
        expect(tiles.tileWidth).toBeGreaterThanOrEqual(110);
        expect(tiles.tileWidth).toBeLessThanOrEqual(160);
      });
    },
  );

  /**
   * Profile's tiles keep 110 to 160 in every frame beside the navigation, not
   * only the frames sampled above (#1022's review, note 2, W6): rounding the
   * fitted count to the nearer whole number left frames of 704 to 710 (windows
   * 784 to 790 beside the folded sidebar) with four tiles of 161 and 162.
   * Past eight columns, the most it draws (frames over 1379), tiles grow.
   */
  it("keeps Profile's tiles within 110 to 160 in every frame beside the navigation", () => {
    for (let width = 600; width <= 1440; width += 1) {
      for (const sidebarFolded of [false, true]) {
        const { frame } = appShellFor({ width, height: 800 }, { sidebarFolded });
        const { tileWidth } = profileGridLayout(frame.width, frame.windowClass);
        expect(tileWidth, `frame ${frame.width} (${width}pt window)`).toBeGreaterThanOrEqual(110);
        expect(tileWidth, `frame ${frame.width} (${width}pt window)`).toBeLessThanOrEqual(160);
      }
    }
  });

  /**
   * The count holds through the sidebar's fold in every window that holds the
   * sidebar, not only at the two tablets above (#1022's review, note 1, W6).
   * Counted from each frame, windows 852 to 987, 1068 to 1203 and 1284 to 1419
   * wide dealt the posts into a column more as the sidebar folded: on the
   * emulator at 1180×800, four columns open and five folded. The count is taken
   * from the frame the open sidebar leaves, so folding it only widens the pins.
   */
  it("keeps Explore's count as the sidebar folds in every window that holds it", () => {
    for (let width = 768; width <= 1440; width += 1) {
      for (const leftInset of [0, 66, 75]) {
        const [open, folded] = [false, true].map((sidebarFolded) => {
          const shell = appShellFor({ width, height: 800 }, { leftInset, sidebarFolded });
          const grid = getShowcaseGridLayout(shell.frame.width, shell.frame.windowClass, showcaseColumnCountWidth(shell));
          return { columns: grid.columns, pin: showcaseCardWidth(shell.frame.width, SHOWCASE_GRID_PADDING, grid.columnGap, grid.columns) };
        });
        expect(folded.columns, `${width}pt, left inset ${leftInset}`).toBe(open.columns);
        // Folding the sidebar only widens the pins.
        expect(folded.pin).toBeGreaterThan(open.pin);
      }
    }
    // A window without the sidebar counts from its own frame, as before.
    const rail = appShellFor({ width: 841, height: 701 });
    expect(rail.holdsSidebar).toBe(true);
    const narrow = appShellFor({ width: 760, height: 900 });
    expect(narrow.holdsSidebar).toBe(false);
    expect(showcaseColumnCountWidth(narrow)).toBe(narrow.frame.width);
    const turnedPhone = appShellFor({ width: 923, height: 411 });
    expect(turnedPhone.holdsSidebar).toBe(false);
    expect(showcaseColumnCountWidth(turnedPhone)).toBe(turnedPhone.frame.width);
  });

  /**
   * Where a camera cutout insets the navigation, sideways (W3): the Pixel 9a
   * held sideways has 66 of it at the left (W1's check), the emulator's tablet
   * window 75. That leaves frames of 777 beside the rail, and 989 and 1125
   * beside the tablet's sidebar open and folded. A cell of 220 drew three pins
   * of 246 and four of 235 there; 216 draws four of 182 and five of 187 and
   * 214, and keeps the counts the tablet's own frames have above.
   */
  it.each([
    { window: { width: 923, height: 411 }, leftInset: 66, sidebarFolded: false, frame: 777, explore: 4 },
    { window: { width: 1280, height: 800 }, leftInset: 75, sidebarFolded: false, frame: 989, explore: 5 },
    { window: { width: 1280, height: 800 }, leftInset: 75, sidebarFolded: true, frame: 1125, explore: 5 },
  ])(
    "keeps Explore's pins and Profile's tiles about a phone's where a cutout insets the navigation: frame $frame",
    ({ window, leftInset, sidebarFolded, frame: expected, explore }) => {
      const { frame } = appShellFor(window, { leftInset, sidebarFolded });
      expect(frame.width).toBe(expected);
      const grid = getShowcaseGridLayout(frame.width, frame.windowClass);
      expect(grid.columns).toBe(explore);
      const pin = showcaseCardWidth(frame.width, SHOWCASE_GRID_PADDING, grid.columnGap, grid.columns);
      expect(pin).toBeGreaterThanOrEqual(155);
      expect(pin).toBeLessThanOrEqual(230);
      const tile = profileGridLayout(frame.width, frame.windowClass).tileWidth;
      expect(tile).toBeGreaterThanOrEqual(110);
      expect(tile).toBeLessThanOrEqual(160);
    },
  );

  /**
   * Home's two panes (W2): its 430 column with the context rail beside it, in a
   * frame 840 wide and 480 tall or more, measured on the frame the navigation
   * leaves. The windows are the plan's: a tablet held sideways and upright (and
   * the emulator's, whose cutout takes 75), the unfolded fold beside the rail,
   * the Duo's open screen and an 11-inch iPad sideways, a phone held sideways.
   */
  it.each([
    { window: { width: 1280, height: 800 }, leftInset: 0, sidebarFolded: false, frame: 1064, panes: 2 },
    { window: { width: 1280, height: 800 }, leftInset: 0, sidebarFolded: true, frame: 1200, panes: 2 },
    { window: { width: 1280, height: 800 }, leftInset: 75, sidebarFolded: false, frame: 989, panes: 2 },
    { window: { width: 1280, height: 800 }, leftInset: 75, sidebarFolded: true, frame: 1125, panes: 2 },
    { window: { width: 800, height: 1280 }, leftInset: 0, sidebarFolded: false, frame: 584, panes: 1 },
    { window: { width: 800, height: 1280 }, leftInset: 0, sidebarFolded: true, frame: 720, panes: 1 },
    { window: { width: 701, height: 841 }, leftInset: 0, sidebarFolded: false, frame: 621, panes: 1 },
    { window: { width: 951, height: 669 }, leftInset: 0, sidebarFolded: false, frame: 735, panes: 1 },
    { window: { width: 951, height: 669 }, leftInset: 0, sidebarFolded: true, frame: 871, panes: 2 },
    { window: { width: 1180, height: 820 }, leftInset: 0, sidebarFolded: false, frame: 964, panes: 2 },
    { window: { width: 923, height: 411 }, leftInset: 66, sidebarFolded: false, frame: 777, panes: 1 },
  ])(
    "gives Home $panes pane(s) in a frame of $frame ($window.width×$window.height)",
    ({ window, leftInset, sidebarFolded, frame: expected, panes }) => {
      const { frame } = appShellFor(window, { leftInset, sidebarFolded });
      expect(frame.width).toBe(expected);
      const layout = homePanes(frame.width, frame.height);
      expect(layout.panes).toBe(panes);
      const column = homeFeedColumn(frame.width, frame.windowClass);
      const place = homeColumnPlace(column, frame.width, layout, true);
      // 430 either way: the rail moves the column sideways and never re-lays it.
      expect(place.width).toBe(430);
      expect(homeColumnPlace(column, frame.width, layout, false)).toEqual({ width: 430, left: column.inset, right: column.inset });
      if (layout.panes === 2) {
        expect(place.left + place.width + layout.gap).toBe(layout.railLeft);
        expect(layout.railLeft + layout.railWidth + place.left).toBeCloseTo(frame.width, 6);
      }
    },
  );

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
