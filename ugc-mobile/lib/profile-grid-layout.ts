import { adaptiveGridColumns, windowClassFor, type AdaptiveGrid, type WindowClass } from './window-class';

/**
 * The geometry of the two profile grids, Profile's own (`components/profile-dashboard.tsx`)
 * and a creator's page (`components/creator-profile-screen.tsx`), by the width
 * each is laid out in (foldables and tablets plan, `archive/foldables-and-tablets-2026-12-01/`
 * in the parent folder): Profile's content frame, a tab's room beside the
 * navigation (`lib/use-content-frame.tsx`), and a creator's page's room: the
 * window on a phone, and on a wider one the room beside the rail or the
 * sidebar, where a pushed screen stands beside them (W7).
 *
 * A compact window gets exactly the numbers each grid has always drawn on a
 * phone, quirks included; the tests hold every compact width to them. A wider
 * window gets as many columns as keep a tile about the size a phone shows it,
 * spaced evenly.
 */

/** The gap between Profile's tiles, across and down. */
export const PROFILE_GALLERY_GAP = 8;
/** A Profile tile's shape: a little taller than wide. */
export const PROFILE_GALLERY_ASPECT_RATIO = 0.74;
/** A phone lays Profile out on a page the window's width, up to this. */
const PROFILE_PHONE_PAGE_MAX_WIDTH = 430;
/** Profile's side padding in a medium or expanded window: most phones'. */
const PROFILE_WIDE_PADDING = 18;
/** The widest a Profile tile is drawn in a medium or expanded window. */
const PROFILE_TILE_MAX_WIDTH = 160;

/**
 * Profile's columns: three on a phone, as always. A wider window gets as many
 * as keep a tile about a phone's (119 wide in a 125 slot on the Pixel 9a and
 * S24), a little larger as Explore's pins are. Beside the navigation that is
 * four unfolded (a frame of 621), and on a tablet four upright and seven
 * sideways beside the sidebar, five and eight beside the rail it folds to: the
 * room a fold gives goes to a column more, and the tiles keep their size (130
 * to 140). A cell of 160 drew 165 beside the folded sidebar (W3).
 */
export const PROFILE_GRID: AdaptiveGrid = {
  compact: 3,
  cellWidth: 150,
  insetWidth: PROFILE_WIDE_PADDING * 2,
  max: 8,
};

export interface ProfileGridLayout {
  columns: number;
  /** The list's padding on each side. */
  listPadding: number;
  tileWidth: number;
  tileHeight: number;
  /**
   * How a tile stands among its neighbours.
   * - `trailing`, the phone's: a gap after every tile but a row's last, each
   *   tile at the left of its slot. A slot is a little wider than a tile and
   *   its gap, so a row ends about 6pt short of the padding; that is how a
   *   phone has always drawn it, and it stays.
   * - `around`: half a gap on each side of every tile, in a list padded half a
   *   gap less, so every gap is whole and the outer edges keep the padding.
   */
  spacing: 'trailing' | 'around';
  /**
   * What the header's readable column is padded by, so it lines up with the
   * tiles' outer edges: half a gap where the list is padded half a gap less.
   */
  headerInset: number;
  /** A tile's slot across, in points: the size previews are decoded at ahead of a switch or a scroll. */
  slotWidth: number;
}

/**
 * Profile's grid in a frame this wide. `windowClass` is the window's class,
 * which a width given alone is read as: beside the rail a frame under 600 is a
 * medium window's, and gets the wider grid fitted to it (#1018's review,
 * finding 4).
 */
export function profileGridLayout(width: number, windowClass: WindowClass = windowClassFor(width)): ProfileGridLayout {
  if (windowClass === 'compact') {
    const pageWidth = Math.min(width, PROFILE_PHONE_PAGE_MAX_WIDTH);
    const padding = pageWidth < 390 ? 16 : 18;
    const columns = PROFILE_GRID.compact;
    const tileWidth = Math.floor((pageWidth - padding * 2 - PROFILE_GALLERY_GAP * (columns - 1)) / columns);
    return {
      columns,
      listPadding: padding,
      tileWidth,
      tileHeight: Math.round(tileWidth / PROFILE_GALLERY_ASPECT_RATIO),
      spacing: 'trailing',
      headerInset: 0,
      slotWidth: pageWidth / columns,
    };
  }
  const fitted = adaptiveGridColumns(width, PROFILE_GRID, windowClass);
  const listPadding = PROFILE_WIDE_PADDING - PROFILE_GALLERY_GAP / 2;
  // Rounding the fitted count to the nearer whole number left frames of 704 to
  // 710 with four tiles of 161 and 162 (#1022's review, note 2, W6): there a
  // column more keeps the tiles a phone's size.
  const columns = fitted < PROFILE_GRID.max
    && Math.floor((width - listPadding * 2) / fitted - PROFILE_GALLERY_GAP) > PROFILE_TILE_MAX_WIDTH
    ? fitted + 1
    : fitted;
  // FlashList's cell: the list's width inside its padding, shared between the
  // columns. A tile fills it but for half a gap on each side.
  const slotWidth = (width - listPadding * 2) / columns;
  const tileWidth = Math.floor(slotWidth - PROFILE_GALLERY_GAP);
  return {
    columns,
    listPadding,
    tileWidth,
    tileHeight: Math.round(tileWidth / PROFILE_GALLERY_ASPECT_RATIO),
    spacing: 'around',
    headerInset: PROFILE_GALLERY_GAP / 2,
    slotWidth,
  };
}

/** The space beside the tile at `index`, by how the layout spaces its tiles. */
export function profileTileMargins(layout: Pick<ProfileGridLayout, 'columns' | 'spacing'>, index: number) {
  if (layout.spacing === 'around') {
    return { marginLeft: PROFILE_GALLERY_GAP / 2, marginRight: PROFILE_GALLERY_GAP / 2 };
  }
  return { marginRight: index % layout.columns === layout.columns - 1 ? 0 : PROFILE_GALLERY_GAP };
}

/** The gap between a creator page's tiles: each cell pads half of it on either side. */
export const CREATOR_GRID_GAP = 10;
/** A creator page is drawn on a page the window's width, up to this, on a phone. */
export const CREATOR_PHONE_PAGE_MAX_WIDTH = 430;
/** A creator page's side padding in a medium or expanded window: most phones'. */
const CREATOR_WIDE_PADDING = 16;

/**
 * A creator page's columns: two on a phone, as always. A wider window gets as
 * many as keep a tile about a phone's (184 wide in a 194 slot on the Pixel 9a)
 * in the room beside its navigation: three unfolded (621 beside the rail),
 * three on a tablet held upright (584 beside the sidebar, 720 beside the rail
 * it folds to), five held sideways beside the sidebar (1064) and six beside the
 * rail (1200).
 */
export const CREATOR_GRID: AdaptiveGrid = {
  compact: 2,
  cellWidth: 200,
  insetWidth: CREATOR_WIDE_PADDING * 2,
  max: 6,
};

export interface CreatorGridLayout {
  columns: number;
  /** The list's padding on each side; every cell pads half a gap more. */
  listPadding: number;
  tileWidth: number;
  /** How wide the list is drawn at most, centred: a phone's page, or nothing in a wider window. */
  listMaxWidth: number | null;
  /**
   * What the header's card, the tabs and the rows across the page are padded by
   * inside the list, so their edges meet the tiles' outer edges and the page is
   * one frame (W7): half a gap in a wider window, where every cell pads half a
   * gap; nothing on a phone, whose page has always drawn them at the list's padding.
   */
  frameInset: number;
}

/**
 * A creator's page in a room this wide. `windowClass` is the window's, which a
 * width given alone is read as: beside the sidebar of a tablet held upright the
 * room is under 600 and still gets the wider grid, as Profile's does.
 */
export function creatorGridLayout(width: number, windowClass: WindowClass = windowClassFor(width)): CreatorGridLayout {
  if (windowClass === 'compact') {
    const pageWidth = Math.min(width, CREATOR_PHONE_PAGE_MAX_WIDTH);
    const padding = pageWidth < 390 ? 14 : 16;
    return {
      columns: CREATOR_GRID.compact,
      listPadding: padding,
      tileWidth: creatorTileWidthInGrid(pageWidth - padding * 2, CREATOR_GRID.compact),
      listMaxWidth: CREATOR_PHONE_PAGE_MAX_WIDTH,
      frameInset: 0,
    };
  }
  const columns = adaptiveGridColumns(width, CREATOR_GRID, windowClass);
  return {
    columns,
    listPadding: CREATOR_WIDE_PADDING,
    tileWidth: creatorTileWidthInGrid(width - CREATOR_WIDE_PADDING * 2, columns),
    listMaxWidth: null,
    frameInset: CREATOR_GRID_GAP / 2,
  };
}

/** A creator tile's picture is 4:5: 1.25 times as tall as the tile is wide (`CreatorPostTile`). */
export const CREATOR_TILE_PICTURE_ASPECT = 1.25;

/** A creator page's grid: how wide its columns stand together (the list's width inside its padding), and how many. */
export type CreatorGridShape = { width: number; columns: number };

/**
 * How wide a creator tile is in a grid `gridWidth` across in `columns`
 * columns, read from the grid alone (what FlashList knows of the page). A
 * phone's page lays its tiles and the gaps between them across the grid; a
 * wider window gives each column a tile a gap narrower than it. A phone's grid
 * is never as wide as its page (430), a wider window's at least 488 (the room
 * beside the rail of a 600 window, less its padding), so the grid's width tells
 * the two apart.
 */
export function creatorTileWidthInGrid(gridWidth: number, columns: number) {
  if (gridWidth <= CREATOR_PHONE_PAGE_MAX_WIDTH) {
    return Math.floor((gridWidth - CREATOR_GRID_GAP * (columns - 1)) / columns);
  }
  return Math.floor(gridWidth / columns - CREATOR_GRID_GAP);
}

/**
 * How tall a creator page's cell, measured `height` tall in the grid `from`,
 * stands in the grid `to`: the picture follows the tile's width, and the
 * caption and the gap under it stay as measured. The page's estimate for the
 * cells it drew before a fold, an unfold or a turn (`keyedGridData`): one that
 * is off moves what is on screen when the reader scrolls back up to the cell.
 */
export function creatorCellHeightAtWidth(height: number, from: CreatorGridShape, to: CreatorGridShape) {
  const picture = ({ width, columns }: CreatorGridShape) =>
    Math.round(creatorTileWidthInGrid(width, columns) * CREATOR_TILE_PICTURE_ASPECT);
  return Math.max(0, height + picture(to) - picture(from));
}
