import { describe, expect, it } from 'vitest';

import {
  CREATOR_GRID_GAP,
  PROFILE_GALLERY_ASPECT_RATIO,
  PROFILE_GALLERY_GAP,
  creatorGridLayout,
  profileGridLayout,
  profileTileMargins,
} from '../lib/profile-grid-layout';
import { MEDIUM_WINDOW_MIN_WIDTH } from '../lib/window-class';

// What each grid computed before it followed the window (main cb51508ac), kept
// here as written there: every compact width must still get exactly this.
function phoneProfileGrid(width: number) {
  const pageWidth = Math.min(width, 430);
  const horizontalPadding = pageWidth < 390 ? 16 : 18;
  const contentWidth = pageWidth - horizontalPadding * 2;
  const cardWidth = Math.floor((contentWidth - 8 * (3 - 1)) / 3);
  return {
    columns: 3,
    horizontalPadding,
    cardWidth,
    cardHeight: Math.round(cardWidth / 0.74),
    warmTileWidth: pageWidth / 3,
    marginRight: (index: number) => (index % 3 === 3 - 1 ? 0 : 8),
  };
}

function phoneCreatorGrid(width: number) {
  const contentWidth = Math.min(width, 430);
  const horizontalPadding = contentWidth < 390 ? 14 : 16;
  return {
    columns: 2,
    horizontalPadding,
    tileWidth: Math.floor((contentWidth - horizontalPadding * 2 - 10) / 2),
    maxWidth: 430,
  };
}

describe('profileGridLayout', () => {
  it('gives every compact window the grid a phone has always drawn', () => {
    for (let width = 200; width < MEDIUM_WINDOW_MIN_WIDTH; width += 0.5) {
      const today = phoneProfileGrid(width);
      const layout = profileGridLayout(width);
      expect(layout.columns, String(width)).toBe(today.columns);
      expect(layout.listPadding, String(width)).toBe(today.horizontalPadding);
      expect(layout.tileWidth, String(width)).toBe(today.cardWidth);
      expect(layout.tileHeight, String(width)).toBe(today.cardHeight);
      expect(layout.slotWidth, String(width)).toBe(today.warmTileWidth);
      expect(layout.headerInset).toBe(0);
      for (let index = 0; index < 7; index += 1) {
        expect(profileTileMargins(layout, index)).toEqual({ marginRight: today.marginRight(index) });
      }
    }
  });

  it('draws the Pixel 9a and S24 at 411 as they are: 119 by 161', () => {
    expect(profileGridLayout(411)).toMatchObject({ columns: 3, tileWidth: 119, tileHeight: 161, listPadding: 18 });
  });

  it('adds columns as a window widens: four unfolded, five on a tablet upright, eight sideways', () => {
    expect(profileGridLayout(600).columns).toBe(4);
    expect(profileGridLayout(701).columns).toBe(4);
    expect(profileGridLayout(800).columns).toBe(5);
    // Seven of 134 since W3's cell of 150 (six of 158 before).
    expect(profileGridLayout(1024).columns).toBe(7);
    expect(profileGridLayout(1280).columns).toBe(8);
    expect(profileGridLayout(3000).columns).toBe(8);
  });

  it('keeps a tile about the size a phone shows it, at the phone shape', () => {
    // A phone's is 119 wide; a wider window's a little larger, as Explore's pins.
    for (let width = MEDIUM_WINDOW_MIN_WIDTH; width <= 1400; width += 1) {
      const layout = profileGridLayout(width);
      expect(layout.tileWidth, String(width)).toBeGreaterThanOrEqual(119);
      expect(layout.tileWidth, String(width)).toBeLessThanOrEqual(175);
      expect(layout.tileHeight).toBe(Math.round(layout.tileWidth / PROFILE_GALLERY_ASPECT_RATIO));
    }
  });

  it('spaces a wider grid evenly: whole gaps, and the outer edges at the padding', () => {
    for (const width of [600, 701, 800, 1024, 1280]) {
      const layout = profileGridLayout(width);
      expect(layout.spacing).toBe('around');
      const margins = profileTileMargins(layout, 0);
      expect(margins).toEqual({ marginLeft: PROFILE_GALLERY_GAP / 2, marginRight: PROFILE_GALLERY_GAP / 2 });
      // A slot is FlashList's cell: the list's width inside its padding over the
      // columns. It holds a tile and a gap, less what flooring the tile took (under a point).
      expect(layout.slotWidth * layout.columns).toBeCloseTo(width - layout.listPadding * 2, 9);
      const slot = layout.tileWidth + PROFILE_GALLERY_GAP;
      expect(layout.slotWidth - slot).toBeGreaterThanOrEqual(0);
      expect(layout.slotWidth - slot).toBeLessThan(1);
      // The list's padding plus half a gap: the 18 a phone's tiles start at.
      expect(layout.listPadding + (margins.marginLeft ?? 0)).toBe(18);
      expect(layout.headerInset).toBe(PROFILE_GALLERY_GAP / 2);
    }
  });
});

describe('creatorGridLayout', () => {
  it('gives every compact window the grid a phone has always drawn', () => {
    for (let width = 200; width < MEDIUM_WINDOW_MIN_WIDTH; width += 0.5) {
      const today = phoneCreatorGrid(width);
      expect(creatorGridLayout(width), String(width)).toEqual({
        columns: today.columns,
        listPadding: today.horizontalPadding,
        tileWidth: today.tileWidth,
        listMaxWidth: today.maxWidth,
        frameInset: 0,
      });
    }
  });

  it('draws the Pixel 9a at 411 as it is: two tiles of 184 on a 430 page', () => {
    expect(creatorGridLayout(411)).toEqual({ columns: 2, listPadding: 16, tileWidth: 184, listMaxWidth: 430, frameInset: 0 });
  });

  it('spans a wider window with more columns: three unfolded, four on a tablet upright, six sideways', () => {
    expect(creatorGridLayout(701)).toMatchObject({ columns: 3, listMaxWidth: null });
    expect(creatorGridLayout(800)).toMatchObject({ columns: 4, listMaxWidth: null });
    expect(creatorGridLayout(1280)).toMatchObject({ columns: 6, listMaxWidth: null });
  });

  it('lays out the room beside the rail or the sidebar by the window\'s class (W7)', () => {
    // Unfolded beside the rail; a tablet upright beside the sidebar, a room
    // under 600 that keeps the wider grid, and beside the rail it folds to;
    // sideways beside each.
    expect(creatorGridLayout(621, 'medium')).toMatchObject({ columns: 3, listMaxWidth: null });
    expect(creatorGridLayout(584, 'medium')).toMatchObject({ columns: 3, tileWidth: 174, listMaxWidth: null });
    expect(creatorGridLayout(720, 'medium')).toMatchObject({ columns: 3 });
    expect(creatorGridLayout(1064, 'expanded')).toMatchObject({ columns: 5, tileWidth: 196 });
    expect(creatorGridLayout(1200, 'expanded')).toMatchObject({ columns: 6 });
  });

  it('pads what spans the page to the tiles\' outer edges in a wider window, and nothing on a phone', () => {
    expect(creatorGridLayout(411).frameInset).toBe(0);
    for (const [width, windowClass] of [[584, 'medium'], [701, 'medium'], [1064, 'expanded']] as const) {
      const layout = creatorGridLayout(width, windowClass);
      // Every cell pads half a gap: the first tile starts where the frame does.
      expect(layout.listPadding + layout.frameInset).toBe(layout.listPadding + CREATOR_GRID_GAP / 2);
      const slot = (width - layout.listPadding * 2) / layout.columns;
      const tilesEnd = layout.listPadding + slot * (layout.columns - 1) + CREATOR_GRID_GAP / 2 + layout.tileWidth;
      expect(width - layout.listPadding - layout.frameInset - tilesEnd).toBeGreaterThanOrEqual(0);
      expect(width - layout.listPadding - layout.frameInset - tilesEnd).toBeLessThan(1);
    }
  });

  it('keeps a tile about the size a phone shows it, filling its slot to the gap', () => {
    // A phone's is 184. Columns come in whole numbers, so a tile runs a little
    // either side of the 190 the target slot holds: 161 at the smallest, 230 at the largest.
    for (let width = MEDIUM_WINDOW_MIN_WIDTH; width <= 1400; width += 1) {
      const layout = creatorGridLayout(width);
      expect(layout.tileWidth, String(width)).toBeGreaterThanOrEqual(160);
      expect(layout.tileWidth, String(width)).toBeLessThanOrEqual(232);
      const slot = (width - layout.listPadding * 2) / layout.columns;
      expect(slot - CREATOR_GRID_GAP - layout.tileWidth).toBeGreaterThanOrEqual(0);
      expect(slot - CREATOR_GRID_GAP - layout.tileWidth).toBeLessThan(1);
    }
  });
});
