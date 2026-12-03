import { readableColumnMaxWidth, windowClassFor, type WindowClass } from './window-class';

/**
 * Where a screen's content sits on a wide window (foldables and tablets plan,
 * `archive/foldables-and-tablets-2026-12-01/` in the parent folder): in one
 * centred column, so a row's label and its chevron, a field and its button,
 * a post's picture and its byline stay together instead of running to the far
 * edges of a tablet. The owner's rule for the web's Post Library, "cap and
 * centre" (2026-11-07: images symmetrical, never cropped to a sliver at tablet
 * widths), is the same rule.
 *
 * A scroll view is never made narrower for it: its content is padded by the
 * column's margin, so the scroll view keeps the whole window and a drag in the
 * margin still scrolls it, as a drag beside a readable column does in UIKit
 * (`readableContentGuide`, which React Native does not expose). A block inside
 * that content which would otherwise span the window is held to the column by a
 * margin or a maximum width instead (Home's shelf, a profile's header over a
 * grid that spans the window). A compact window gets exactly the padding it
 * always had: every answer here gives a compact window today's numbers, so a
 * phone draws as it always has. Nothing switches views between window classes,
 * so a fold, an unfold or a turn re-lays the same views out and never remounts
 * a field, a list or an open sheet.
 */

/**
 * The readable column's width in this room (a window, or a tab screen's frame):
 * the room's own in a compact window, and in a wider one the room's up to
 * `READABLE_COLUMN_MAX_WIDTH`. `windowClass` is the window's class, which a
 * width given alone is read as: beside the rail a frame under 600 is still a
 * medium window's (#1018's review, finding 4).
 */
export function readableColumnWidth(width: number, windowClass: WindowClass = windowClassFor(width)): number {
  const max = readableColumnMaxWidth(width, windowClass);
  return max === null ? width : Math.min(width, max);
}

/**
 * How far in from each side of the room the readable column starts: the
 * padding a screen adds to its own on each side. 0 in a compact window.
 */
export function readableColumnInset(width: number, windowClass: WindowClass = windowClassFor(width)): number {
  return (width - readableColumnWidth(width, windowClass)) / 2;
}

/**
 * The widest Home's feed has ever been drawn (`components/home-dashboard.tsx`
 * capped its page at this since before large screens were looked at). On a wide
 * window it is the feed's column, centred.
 *
 * Narrower than the readable column on purpose. A picture in the feed is as wide
 * as the column, so a wider column draws every card taller, and the cards would
 * then change height at every fold and unfold (430 against a phone's 411 is a 5%
 * change; 640 would be 55%). Home's ranked lanes run with FlashList's
 * `maintainVisibleContentPosition` off, so a change that large moves the reader
 * off their post. At 430 a turn between two tablet or foldable windows changes
 * no card, and a fold changes them no more than it did before (about 5%, from a
 * phone narrower than 430).
 *
 * The one turn that does is a phone's: held sideways it is a wide window only
 * about 411 tall, where the picture cap below shortens a 4:5 picture from 466
 * to 329. Nothing re-anchors the list, so a reader ten posts down lands two or
 * three posts further on, and is put back when the phone turns upright again.
 * Phones are to stay upright (the plan's decision 1; the lock is parked in
 * `experiments/android-large-screen-activity/` for the next store build), which
 * ends it; keeping the place through the turn would take a re-anchor of the
 * list like Explore's rule 4 (`lib/keyed-masonry-layouts.ts`).
 */
export const HOME_FEED_COLUMN_MAX_WIDTH = 430;

export interface HomeFeedColumn {
  /** The column's width: the top bar, the shelf, the lanes and the cards share it. */
  width: number;
  /** The space left of the column, and on a wide window right of it too: what centres it. */
  inset: number;
}

/**
 * Home's column in a frame this wide: Home's content frame, the room the
 * navigation leaves the tab (`lib/use-content-frame.tsx`). A compact window
 * keeps the column where it has always been, against the left edge (`inset`
 * 0): a phone is never wider than the column, and the hard rule is that a phone
 * draws as today. A medium or expanded window centres it in the frame, however
 * narrow the frame: beside the rail a 600pt window leaves 520, and the column
 * stands 45 in from the rail rather than against it (#1018's review, finding
 * 4). `windowClass` is the window's class, which a width given alone is read as.
 */
export function homeFeedColumn(frameWidth: number, windowClass: WindowClass = windowClassFor(frameWidth)): HomeFeedColumn {
  const width = Math.min(frameWidth, HOME_FEED_COLUMN_MAX_WIDTH);
  if (windowClass === 'compact') return { width, inset: 0 };
  return { width, inset: (frameWidth - width) / 2 };
}

/**
 * Home's context rail (W2 of the foldables and tablets plan): the web's rail
 * beside its feed (`.home-grid` in `src/app/globals.css`: a 336px rail, 1.5rem
 * from the column). The pair is 790 wide, which a frame of 840 holds with 25
 * each side, more than the page's own 18.
 */
export const HOME_CONTEXT_RAIL_WIDTH = 336;
export const HOME_CONTEXT_RAIL_GAP = 24;

/**
 * The frame that holds Home's two panes, measured on the frame the navigation
 * leaves, not the window: a tablet held sideways (1064 beside the open
 * sidebar, 1200 beside the folded one), an 11-inch iPad sideways (964), the
 * Duo's open screen beside the folded sidebar (871). Not a tablet held upright
 * (584, 720), an unfolded fold (621) or the Duo beside the open sidebar (735).
 * The height keeps a phone held sideways (411) to one pane whatever its width.
 */
export const HOME_TWO_PANE_MIN_FRAME_WIDTH = 840;
export const HOME_TWO_PANE_MIN_FRAME_HEIGHT = 480;

export type HomePanes =
  | { panes: 1 }
  | {
    panes: 2;
    /** Home's column, `HOME_FEED_COLUMN_MAX_WIDTH` as in one pane: the rail never re-lays it. */
    columnWidth: number;
    gap: number;
    railWidth: number;
    /** The pair's left edge, the column's: the pair is centred in the frame. */
    left: number;
    /** The rail's left edge: the column, then the gap. */
    railLeft: number;
  };

/**
 * One pane or two in Home's frame. In two, the 430 column, the gap and the
 * rail stand side by side, centred together in the frame. The column's width
 * is the one pane's, so the rail coming or going (a fold, a turn, the sidebar
 * folded) moves the column sideways and changes no card: Home's lanes run
 * without `maintainVisibleContentPosition`, and a card that changed height
 * would move the reader off their post.
 */
export function homePanes(frameWidth: number, frameHeight: number): HomePanes {
  if (frameWidth < HOME_TWO_PANE_MIN_FRAME_WIDTH || frameHeight < HOME_TWO_PANE_MIN_FRAME_HEIGHT) return { panes: 1 };
  const columnWidth = HOME_FEED_COLUMN_MAX_WIDTH;
  const left = (frameWidth - (columnWidth + HOME_CONTEXT_RAIL_GAP + HOME_CONTEXT_RAIL_WIDTH)) / 2;
  return {
    panes: 2,
    columnWidth,
    gap: HOME_CONTEXT_RAIL_GAP,
    railWidth: HOME_CONTEXT_RAIL_WIDTH,
    left,
    railLeft: left + columnWidth + HOME_CONTEXT_RAIL_GAP,
  };
}

export interface HomeColumnPlace {
  width: number;
  /** The room left of the column. */
  left: number;
  /** The room right of it: in two panes, the gap, the rail and the margin. */
  right: number;
}

/**
 * Where Home's column stands in its frame. In one pane, and where the rail has
 * nothing to draw, as it always has: the same margin each side (0 on a
 * compact window, so a phone's page, a 440pt iPhone's included, keeps the
 * width it has always had). Beside a drawn rail, at the pair's left edge.
 */
export function homeColumnPlace(
  column: HomeFeedColumn,
  frameWidth: number,
  panes: HomePanes,
  railDrawn: boolean,
): HomeColumnPlace {
  if (panes.panes === 1 || !railDrawn) return { width: column.width, left: column.inset, right: column.inset };
  return { width: panes.columnWidth, left: panes.left, right: frameWidth - panes.left - panes.columnWidth };
}

/** How much of the window's height a feed picture may take on a wide window. */
export const WIDE_WINDOW_MEDIA_HEIGHT_SHARE = 0.8;

/**
 * The tallest a feed picture is drawn, or `null` for no cap. None on a compact
 * window, which keeps the phone's own clamp. On a wide window, 80% of the
 * window's height, so no picture is taller than the window: a phone held
 * sideways is a wide window 411dp tall, where Home drew pictures 490dp tall.
 * In Home's 430 column it binds only on such short wide windows; a tablet or a
 * foldable never reaches it (see `HOME_FEED_COLUMN_MAX_WIDTH` for what it does
 * to a phone's turn). Given Home's content frame (`lib/use-content-frame.tsx`),
 * as tall as the window beside every form of the navigation, and the window's
 * class, which a width given alone is read as.
 */
export function feedMediaMaxHeight(
  frameWidth: number,
  frameHeight: number,
  windowClass: WindowClass = windowClassFor(frameWidth),
): number | null {
  if (windowClass === 'compact') return null;
  return Math.round(frameHeight * WIDE_WINDOW_MEDIA_HEIGHT_SHARE);
}

export interface MediaFrame {
  width: number;
  height: number;
}

/**
 * Cap and centre: a frame taller than the cap keeps its shape at the cap's
 * height, narrower, and its caller centres it. It is never cropped further than
 * the frame already is, which is how the owner chose the Post Library's capped
 * frame over one that fills its row. A frame within the cap, or no cap, is
 * returned as it is.
 */
export function capMediaFrame(frame: MediaFrame, maxHeight: number | null): MediaFrame {
  if (maxHeight === null || frame.height <= maxHeight) return frame;
  return { width: Math.round(frame.width * (maxHeight / frame.height)), height: maxHeight };
}
