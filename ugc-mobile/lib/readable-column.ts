import { readableColumnMaxWidth, windowClassFor } from './window-class';

/**
 * Where a screen's content sits on a wide window (foldables and tablets plan,
 * `archive/foldables-and-tablets-2026-12-01/` in the parent folder): in one
 * centred column, so a row's label and its chevron, a field and its button,
 * a post's picture and its byline stay together instead of running to the far
 * edges of a tablet. The owner's rule for the web's Post Library, "cap and
 * centre" (2026-11-07: images symmetrical, never cropped to a sliver at tablet
 * widths), is the same rule.
 *
 * The column is made by padding, never by a narrower view. The scroll view
 * keeps the whole window, so a drag in the margin still scrolls it, as a drag
 * beside a readable column does in UIKit (`readableContentGuide`, which React
 * Native does not expose), and a compact window is padded exactly as it always
 * was: every answer here gives a compact window today's numbers, so a phone
 * draws as it always has. Nothing switches views between window classes, so a
 * fold, an unfold or a turn re-lays the same views out and never remounts a
 * field, a list or an open sheet.
 */

/**
 * The readable column's width in this window: the window's own on a compact
 * one, and on a wider one the window's up to `READABLE_COLUMN_MAX_WIDTH`.
 */
export function readableColumnWidth(windowWidth: number): number {
  const max = readableColumnMaxWidth(windowWidth);
  return max === null ? windowWidth : Math.min(windowWidth, max);
}

/**
 * How far in from each side of the window the readable column starts: the
 * padding a screen adds to its own on each side. 0 on a compact window.
 */
export function readableColumnInset(windowWidth: number): number {
  return (windowWidth - readableColumnWidth(windowWidth)) / 2;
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
 * off their post. At 430 a turn between two wide windows changes nothing, and a
 * fold changes no more than it did before.
 */
export const HOME_FEED_COLUMN_MAX_WIDTH = 430;

export interface HomeFeedColumn {
  /** The column's width: the top bar, the shelf, the lanes and the cards share it. */
  width: number;
  /** The space left of the column, and on a wide window right of it too: what centres it. */
  inset: number;
}

/**
 * Home's column in a window this wide. A compact window keeps it where it has
 * always been, against the window's left edge (`inset` 0): a phone is never
 * wider than the column, and the hard rule is that a phone draws as today.
 */
export function homeFeedColumn(windowWidth: number): HomeFeedColumn {
  const width = Math.min(windowWidth, HOME_FEED_COLUMN_MAX_WIDTH);
  if (windowClassFor(windowWidth) === 'compact') return { width, inset: 0 };
  return { width, inset: (windowWidth - width) / 2 };
}

/** How much of the window's height a feed picture may take on a wide window. */
export const WIDE_WINDOW_MEDIA_HEIGHT_SHARE = 0.8;

/**
 * The tallest a feed picture is drawn, or `null` for no cap. None on a compact
 * window, which keeps the phone's own clamp. On a wide window, 80% of the
 * window's height, so no picture is taller than the window: a phone held
 * sideways is a wide window 411dp tall, where Home drew pictures 490dp tall.
 */
export function feedMediaMaxHeight(windowWidth: number, windowHeight: number): number | null {
  if (windowClassFor(windowWidth) === 'compact') return null;
  return Math.round(windowHeight * WIDE_WINDOW_MEDIA_HEIGHT_SHARE);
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
