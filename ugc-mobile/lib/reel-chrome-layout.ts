import type { ImmersivePreviewItem } from './immersive-preview-view-model';
import { mediaItemAspectRatio, mediaRectInScreen } from './media-zoom-transition';
import { reelCaptionBottom } from './reel-progress-view-model';
import { viewerTopBadgeTop } from './viewer-chrome';
import { getViewerActionSlots, type ViewerActionSlotId } from './viewer-actions';
import { windowClassFor } from './window-class';

/**
 * Where a reel slide's chrome goes: the right rail, the caption block, the
 * media counter, the progress bar, and the plate a written, audio or status
 * slide draws its words on (`components/reel-chrome.tsx`, `app/viewer.tsx`).
 *
 * On a phone it is where it has always been: the rail 14pt in from the right
 * edge and 96pt above the bottom inset, the caption from 18pt to 88pt in. A
 * compact window (under 600pt) gets exactly those numbers, whatever it holds.
 *
 * A wider window draws the media in its middle with black either side, and the
 * phone's places left the caption at the far left and the rail at the far
 * right of a tablet held sideways, 200–400pt from the picture (foldables and
 * tablets plan, Phase 0, 2026-12-01). There the chrome follows the media's own
 * frame instead:
 *
 * - The frame is the picture's rectangle (`mediaRectInScreen`, the same fit the
 *   slide and the zoom into it draw), widened about its centre to at least
 *   `REEL_CHROME_MIN_FRAME_WIDTH` so the caption keeps a phone's room beside a
 *   narrow picture.
 * - The rail stands just outside the picture's right edge, on the black, when
 *   the band there has room for it, as a reel on a large screen draws its
 *   actions; with no room (a picture as wide as the slide) it stands inside the
 *   frame's right edge, as on a phone.
 * - The caption starts 18pt inside the frame's left edge and is never wider than
 *   `REEL_CAPTION_MAX_WIDTH`, so a picture as wide as a tablet does not make a
 *   line of 170 characters.
 * - The counter and the progress bar keep to the frame.
 *
 * A short window (a phone turned sideways: 411pt tall) has no room for the
 * rail's six to eight buttons in one column: it ran off the top of the slide
 * and the next slide's rail showed under it (Phase 0). There the rail closes
 * its gaps, then splits into columns, the first column nearest the picture.
 * The split is worked out from the slots the post has, with every count label
 * counted as drawn, so a save or a comment that adds a count never moves the
 * rail under the finger.
 *
 * Everything here is arithmetic on the slide's size, so it is the same in the
 * reel, in the window a post grows in out of its tile, and in the reel's
 * loading shell, which all draw the chrome from one item.
 */

/** The reel's own shape: a slide with no picture, or whose picture's size is not known, is framed as one. */
export const REEL_NOMINAL_ASPECT_RATIO = 9 / 16;

// The phone's places, unchanged since before this module.
export const REEL_RAIL_EDGE_INSET = 14;
export const REEL_RAIL_BOTTOM_LIFT = 96;
export const REEL_RAIL_GAP = 12;
export const REEL_CAPTION_SIDE_INSET = 18;
/** The caption's right edge beside a rail inside the frame: the rail's 14, a 64pt button and 10 between. */
export const REEL_CAPTION_RAIL_INSET = 88;
export const REEL_COUNTER_SIDE_INSET = 18;
export const REEL_PLATE_SIDE_INSET = 22;
/** A plate's right edge beside a rail inside the frame: the rail's 14, a 64pt button and 12 between. */
export const REEL_PLATE_RAIL_INSET = 90;

// Wide windows.
/** The narrowest frame the chrome is laid out in: room for the creator row and its Follow pill. */
export const REEL_CHROME_MIN_FRAME_WIDTH = 360;
/** The widest the caption block gets: about 70 characters of its 14pt text. */
export const REEL_CAPTION_MAX_WIDTH = 480;
/** Between the picture's edge and a rail standing outside it. */
export const REEL_RAIL_OUTSIDE_GAP = 6;
/** A rail button's narrowest (`minWidth`) and widest (`maxWidth`) in `components/reel-chrome.tsx`. */
export const REEL_RAIL_BUTTON_MIN_WIDTH = 64;
export const REEL_RAIL_BUTTON_MAX_WIDTH = 76;
/** Between two columns of a split rail: the buttons' own sides already part them. */
export const REEL_RAIL_COLUMN_GAP = 4;
/** The rail's gaps when it is closed up to fit a short window. */
export const REEL_RAIL_TIGHT_GAP = 4;
export const REEL_RAIL_MAX_COLUMNS = 3;
/**
 * Below the top strip's badge row (the media counter, `viewerTopBadgeTop`):
 * the pill's 25pt and 7 of air. A rail inside the frame, under the counter,
 * never climbs into it; one outside the picture climbs only to its top.
 */
export const REEL_TOP_BADGE_ROW_CLEARANCE = 32;

// A rail button's drawing (`RailActionButton`): a bare icon in a 48pt square, a
// round button of 54, and a 15pt label 5pt under either (pulled 2pt closer
// under a bare icon).
const BARE_BUTTON_HEIGHT = 48;
const ROUND_BUTTON_HEIGHT = 54;
const LABEL_GAP = 5;
const LABEL_LINE_HEIGHT = 15;
const BARE_LABEL_PULL = 2;

/**
 * How a rail slot is drawn: a bare icon (Share, the •••), a bare icon with a
 * count under it (Save, Comment), or a round button with a word (Details,
 * Remix, the owner's controls).
 */
export type ReelRailSlotShape = 'bare' | 'bare-count' | 'round-labelled';

const BARE_SLOTS: ReadonlySet<ViewerActionSlotId> = new Set(['share']);
const COUNT_SLOTS: ReadonlySet<ViewerActionSlotId> = new Set(['save', 'comment']);

export function reelRailSlotShape(id: ViewerActionSlotId): ReelRailSlotShape {
  if (BARE_SLOTS.has(id)) return 'bare';
  if (COUNT_SLOTS.has(id)) return 'bare-count';
  return 'round-labelled';
}

/**
 * The shapes of what the rail draws for `item`, in order, the ••• last:
 * `getViewerActionSlots` less a Details slot for a post with no details page,
 * as `ReelSlideChrome` draws them.
 */
export function reelRailShapes(item: ImmersivePreviewItem): ReelRailSlotShape[] {
  const shapes = getViewerActionSlots(item)
    .filter((slot) => slot.id !== 'details' || Boolean(item.details))
    .map((slot) => reelRailSlotShape(slot.id));
  shapes.push('bare');
  return shapes;
}

/**
 * A slot's height. A count is counted whether it shows or not, so the fit does
 * not change when one appears. The label grows with the system text size.
 */
export function reelRailSlotHeight(shape: ReelRailSlotShape, fontScale = 1): number {
  const label = LABEL_LINE_HEIGHT * (Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1);
  if (shape === 'bare') return BARE_BUTTON_HEIGHT;
  if (shape === 'bare-count') return BARE_BUTTON_HEIGHT + LABEL_GAP + label - BARE_LABEL_PULL;
  return ROUND_BUTTON_HEIGHT + LABEL_GAP + label;
}

/**
 * The shape the chrome frames a post at: its first picture's, as the reel
 * opens on it and the zoom into the reel flies it. Every page of the post keeps
 * that frame, so the rail does not move while the reader pages through it. A
 * written or audio post, and a picture of unknown size, is framed as the reel's
 * own shape.
 */
export function reelChromeAspectRatio(item: Pick<ImmersivePreviewItem, 'previewKind' | 'mediaItems'>): number {
  if (item.previewKind === 'text' || item.previewKind === 'audio') return REEL_NOMINAL_ASPECT_RATIO;
  const first = item.mediaItems?.[0];
  return mediaItemAspectRatio(first) ?? REEL_NOMINAL_ASPECT_RATIO;
}

export interface ReelChromeFrame {
  /** The frame's left edge, from the slide's left. */
  left: number;
  /** The frame's right edge, from the slide's right. */
  right: number;
}

/**
 * The frame the chrome follows in a slide of this size: the whole slide when it
 * is compact, otherwise the media's rectangle widened to at least
 * `REEL_CHROME_MIN_FRAME_WIDTH` about its centre and kept inside the slide.
 */
export function reelChromeFrame({ width, height, aspectRatio }: {
  width: number;
  height: number;
  aspectRatio: number | null | undefined;
}): ReelChromeFrame {
  if (windowClassFor(width) === 'compact') return { left: 0, right: 0 };
  const media = mediaRectInScreen({ width, height }, aspectRatio ?? REEL_NOMINAL_ASPECT_RATIO);
  const frameWidth = Math.min(width, Math.max(media.width, REEL_CHROME_MIN_FRAME_WIDTH));
  const left = Math.min(width - frameWidth, Math.max(0, media.x + media.width / 2 - frameWidth / 2));
  return { left, right: width - left - frameWidth };
}

export interface ReelRailLayout {
  /** Outside the picture's right edge, on the black, or inside the frame as on a phone. */
  placement: 'outside' | 'inside';
  /** From the slide's left edge to the rail's, for a rail outside the picture. */
  left: number | null;
  /** From the slide's right edge to the rail's, for a rail inside the frame. */
  right: number | null;
  bottom: number;
  /** Between the buttons in a column. */
  gap: number;
  /** 1 on a phone; up to `REEL_RAIL_MAX_COLUMNS` in a short window, the first nearest the picture. */
  columns: number;
}

export interface ReelChromeLayout {
  frame: ReelChromeFrame;
  rail: ReelRailLayout;
  /** The caption block's sides, from the slide's edges. */
  caption: { left: number; right: number };
  /** The media counter's distance from the slide's right edge. */
  counterRight: number;
  /** The progress bar's sides, from the slide's edges (the bar insets its line by 18pt itself). */
  progress: { left: number; right: number };
  /** A written, audio or status slide's padding either side of its plate. */
  plate: { left: number; right: number };
}

export interface ReelChromeLayoutInput {
  /** The slide's size: the window, on a phone. */
  width: number;
  height: number;
  topInset: number;
  bottomInset: number;
  /** `reelChromeAspectRatio` of the post. */
  aspectRatio: number | null | undefined;
  /** `reelRailShapes` of the post. */
  rail: readonly ReelRailSlotShape[];
  /** The system text size (`useWindowDimensions().fontScale`). */
  fontScale?: number;
}

/** The phone's chrome, for a compact slide: the numbers the reel has always drawn. */
export function compactReelChromeLayout(bottomInset: number): ReelChromeLayout {
  return {
    frame: { left: 0, right: 0 },
    rail: {
      placement: 'inside',
      left: null,
      right: REEL_RAIL_EDGE_INSET,
      bottom: bottomInset + REEL_RAIL_BOTTOM_LIFT,
      gap: REEL_RAIL_GAP,
      columns: 1,
    },
    caption: { left: REEL_CAPTION_SIDE_INSET, right: REEL_CAPTION_RAIL_INSET },
    counterRight: REEL_COUNTER_SIDE_INSET,
    progress: { left: 0, right: 0 },
    plate: { left: REEL_PLATE_SIDE_INSET, right: REEL_PLATE_RAIL_INSET },
  };
}

/** The slots in order, cut into `columns` runs of as near equal length as can be. */
export function splitReelRail<T>(slots: readonly T[], columns: number): T[][] {
  const count = Math.max(1, Math.min(columns, slots.length));
  const perColumn = Math.ceil(slots.length / count);
  const result: T[][] = [];
  for (let start = 0; start < slots.length; start += perColumn) result.push(slots.slice(start, start + perColumn));
  return result.length ? result : [[]];
}

function tallestColumn(heights: readonly number[], columns: number, gap: number): number {
  return Math.max(0, ...splitReelRail(heights, columns).map((column) => (
    column.reduce((sum, height) => sum + height, 0) + gap * Math.max(0, column.length - 1)
  )));
}

/**
 * The fewest columns, at the phone's gaps where they fit and closed up where
 * they do not, that keep the rail inside `available` points of height. A rail
 * that fits no way (a window shorter than a few buttons) takes the most
 * columns at the closed gaps.
 */
export function fitReelRail(heights: readonly number[], available: number): { columns: number; gap: number } {
  const most = Math.max(1, Math.min(REEL_RAIL_MAX_COLUMNS, heights.length));
  for (let columns = 1; columns <= most; columns += 1) {
    for (const gap of [REEL_RAIL_GAP, REEL_RAIL_TIGHT_GAP]) {
      if (tallestColumn(heights, columns, gap) <= available) return { columns, gap };
    }
  }
  return { columns: most, gap: REEL_RAIL_TIGHT_GAP };
}

/** How wide a rail of `columns` columns of the widest buttons can be. */
function railSpan(columns: number, buttonWidth: number) {
  return columns * buttonWidth + (columns - 1) * REEL_RAIL_COLUMN_GAP;
}

export function reelChromeLayout(input: ReelChromeLayoutInput): ReelChromeLayout {
  const { width, height, topInset, bottomInset } = input;
  if (windowClassFor(width) === 'compact') return compactReelChromeLayout(bottomInset);

  const frame = reelChromeFrame(input);
  const frameLeftEdge = frame.left;
  const frameRightEdge = width - frame.right;
  const heights = input.rail.map((shape) => reelRailSlotHeight(shape, input.fontScale));

  // Outside the picture: nothing of the caption or the progress bar is under
  // it, so it comes down to the caption's own bottom line, and nothing but the
  // control row (Back, the sound control) is over it, as the counter is
  // inside the frame: it may rise to the badge row.
  const outsideBottom = reelCaptionBottom(bottomInset);
  const outsideFit = fitReelRail(heights, height - outsideBottom - viewerTopBadgeTop(topInset));
  const outsideRoom = width - frameRightEdge;
  const outsideNeeds = REEL_RAIL_OUTSIDE_GAP + railSpan(outsideFit.columns, REEL_RAIL_BUTTON_MAX_WIDTH) + REEL_RAIL_EDGE_INSET;

  let rail: ReelRailLayout;
  if (outsideRoom >= outsideNeeds) {
    rail = {
      placement: 'outside',
      left: frameRightEdge + REEL_RAIL_OUTSIDE_GAP,
      right: null,
      bottom: outsideBottom,
      ...outsideFit,
    };
  } else {
    // Inside the frame, as on a phone: above the caption and the progress bar,
    // and under the counter's badge row.
    const bottom = bottomInset + REEL_RAIL_BOTTOM_LIFT;
    const top = viewerTopBadgeTop(topInset) + REEL_TOP_BADGE_ROW_CLEARANCE;
    rail = {
      placement: 'inside',
      left: null,
      right: frame.right + REEL_RAIL_EDGE_INSET,
      bottom,
      ...fitReelRail(heights, height - bottom - top),
    };
  }

  // Beside a rail inside the frame the caption and a plate leave the room the
  // phone leaves for one column, and a button's width more for each other one.
  const extraColumns = railSpan(rail.columns, REEL_RAIL_BUTTON_MIN_WIDTH) - REEL_RAIL_BUTTON_MIN_WIDTH;
  const captionRightLimit = rail.placement === 'inside'
    ? frameRightEdge - REEL_CAPTION_RAIL_INSET - extraColumns
    : frameRightEdge - REEL_CAPTION_SIDE_INSET;
  const captionLeft = frameLeftEdge + REEL_CAPTION_SIDE_INSET;
  const captionWidth = Math.max(0, Math.min(REEL_CAPTION_MAX_WIDTH, captionRightLimit - captionLeft));
  const plateRight = rail.placement === 'inside'
    ? frame.right + REEL_PLATE_RAIL_INSET + extraColumns
    : frame.right + REEL_PLATE_SIDE_INSET;

  return {
    frame,
    rail,
    caption: { left: captionLeft, right: width - captionLeft - captionWidth },
    counterRight: frame.right + REEL_COUNTER_SIDE_INSET,
    progress: { left: frame.left, right: frame.right },
    plate: { left: frame.left + REEL_PLATE_SIDE_INSET, right: plateRight },
  };
}

/** `reelChromeLayout` for a post, from what the slide knows of it. */
export function reelChromeLayoutFor(item: ImmersivePreviewItem, size: Omit<ReelChromeLayoutInput, 'aspectRatio' | 'rail'>): ReelChromeLayout {
  if (windowClassFor(size.width) === 'compact') return compactReelChromeLayout(size.bottomInset);
  return reelChromeLayout({ ...size, aspectRatio: reelChromeAspectRatio(item), rail: reelRailShapes(item) });
}
