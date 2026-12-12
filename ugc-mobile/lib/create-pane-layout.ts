import { NO_SIDE_INSETS, sideInsetsFor, type SideInsets } from './app-shell-layout';
import { readableColumnInset } from './readable-column';
import { windowClassFor, windowHoldsTwoPanes } from './window-class';

/**
 * Create beside its result on an expanded window (foldables and tablets plan,
 * Phase 3, 2026-12-02).
 *
 * A phone and a medium window (an unfolded foldable, a tablet held upright)
 * keep the page as it is: the inputs in the readable column, and a run shown
 * over them, full screen, as on a phone. An expanded window that is tall
 * enough (the app's one two-pane rule, `windowHoldsTwoPanes`, which the reel's
 * details panel follows too) has the room for both side by side, as the web's
 * creators do from 1120px (`design-web.md`, the result canvas): the inputs,
 * their Generate bar with them, in a pane on the left, and the run's result in
 * a pane on the right that is always in view.
 *
 * Nothing here changes a one-pane window: `createLayout` answers it with the
 * window's own width and the readable column's margin, the numbers the page
 * was laid out with before there were panes.
 *
 * The window's side insets (W8, `SideInsets` in `lib/app-shell-layout.ts`: a
 * camera cutout turned to one side, the iPhone Duo's 84pt column at the right)
 * take room as they do on every screen: the page is laid out in the window less
 * both, the result pane's ground runs under the right one and its content keeps
 * clear of it. The window alone still decides one pane or two. With both 0
 * every answer is the one given without them.
 */

/** The inputs' share of the window beside the result, between their narrowest and widest. */
export const CREATE_INPUTS_WIDTH_FRACTION = 0.42;
/** A large phone's width: the prompt, the reference rails and the Generate bar were laid out for one. */
export const CREATE_INPUTS_MIN_WIDTH = 400;
/** Past this the inputs stretch further than a field and its buttons read well together. */
export const CREATE_INPUTS_MAX_WIDTH = 520;

export interface CreatePanes {
  /** The inputs' pane, on the left: the page and its Generate bar, the left inset not counted. */
  inputsWidth: number;
  /**
   * The result's pane, on the right: what is left of the window, its ground under the right
   * inset included. Its content keeps clear of that inset.
   */
  resultWidth: number;
}

/**
 * The two panes, or null where the window keeps one (every phone, every medium window, a short
 * wide one). The inputs' share is of the room the side insets leave.
 */
export function createPanes(window: { width: number; height: number }, sides: SideInsets = NO_SIDE_INSETS): CreatePanes | null {
  if (!windowHoldsTwoPanes(window)) return null;
  const { left, right } = sideInsetsFor(sides);
  const room = window.width - left - right;
  const inputsWidth = Math.round(Math.min(
    CREATE_INPUTS_MAX_WIDTH,
    Math.max(CREATE_INPUTS_MIN_WIDTH, room * CREATE_INPUTS_WIDTH_FRACTION),
  ));
  return { inputsWidth, resultWidth: window.width - left - inputsWidth };
}

export interface CreateLayout {
  /** Side by side, or null: one pane, the run drawn over the page as on a phone. */
  panes: CreatePanes | null;
  /** How wide the inputs are laid out: the window's width on one pane, the inputs' pane beside the result. */
  inputsWidth: number;
  /**
   * The readable column's margin, each side: on one pane, of the room the side insets leave (0 on
   * a phone); none beside the result, whose pane is narrower than the column.
   */
  inputsInset: number;
  /**
   * What the page and its Generate bar add to their own side padding at each side of the inputs'
   * pane: the column's margin and the window's inset at that side. Beside the result, the left
   * inset only: the result pane takes the right one.
   */
  inputsSides: SideInsets;
}

export function createLayout(window: { width: number; height: number }, sides: SideInsets = NO_SIDE_INSETS): CreateLayout {
  const { left, right } = sideInsetsFor(sides);
  const panes = createPanes(window, sides);
  if (panes) return { panes, inputsWidth: panes.inputsWidth, inputsInset: 0, inputsSides: { left, right: 0 } };
  const room = window.width - left - right;
  // The window decides the class (#1018's review, finding 4); the room the column's width.
  const inputsInset = readableColumnInset(room, windowClassFor(window.width));
  return { panes: null, inputsWidth: room, inputsInset, inputsSides: { left: left + inputsInset, right: right + inputsInset } };
}

/**
 * What the result's pane keeps besides the result itself: its heading's row (48), its padding
 * above and below (18 each), the gap under the result (18) and the first action there (48), so
 * the result and Post to feed are seen together without scrolling.
 */
export const CREATE_RESULT_PANE_CHROME = 150;
/** The shortest a result is drawn in the pane, on the shortest window that has one (480pt). */
export const CREATE_RESULT_MIN_MEDIA_HEIGHT = 240;
/**
 * The row of Previous, "1 of 3" and Next under a run that made several outputs (a button's 48
 * and the gap above it), which stands between the result and Post to feed.
 */
export const CREATE_RESULT_PAGER_ROOM = 66;

/**
 * How tall the result is drawn in its pane: the pane's height inside the safe area, less its
 * heading and the first action, and less the pager when the run made several. The full-screen
 * view over a phone's page draws it 480pt tall; the pane draws it as tall as it can show it whole,
 * on black bands, as that view does.
 */
export function createResultMediaHeight(paneHeight: number, withPager = false): number {
  const chrome = CREATE_RESULT_PANE_CHROME + (withPager ? CREATE_RESULT_PAGER_ROOM : 0);
  return Math.round(Math.max(CREATE_RESULT_MIN_MEDIA_HEIGHT, paneHeight - chrome));
}

/**
 * The publish card beside a finished result (W5 of the large-screen plan; owner, 2026-12-03:
 * "Yes, option (b)"). On a two-pane window a finished run offers its post in the result's pane, as
 * the web's creators do, instead of sending the person to the composer; every one-pane window
 * keeps Post to feed and the composer, because its run is drawn in a system `Modal`, where
 * Android's keyboard cannot be followed under a text field (`.claude/rules/mobile-runtime.md`).
 */
export type CreatePublishPlacement =
  /** One pane: Post to feed opens the composer, as on a phone. */
  | 'composer'
  /** Two panes: the card under the result. */
  | 'under'
  /** Two panes: the card beside the result. */
  | 'beside';

/** The pane's side padding, both sides (18 each). */
const CREATE_RESULT_PANE_PADDING = 36;
/** The gap between the picture and the card side by side. */
const CREATE_PUBLISH_COLUMN_GAP = 18;
/** The narrowest picture drawn beside the card: the web's 192px, rounded up for touch. */
export const CREATE_PUBLISH_MEDIA_MIN_WIDTH = 220;
/** The narrowest card: the web's 336px form, rounded up for touch. */
export const CREATE_PUBLISH_CARD_MIN_WIDTH = 342;
/** Past this a title field and its switches stretch further than they read well. */
export const CREATE_PUBLISH_CARD_MAX_WIDTH = 400;
/** The narrowest result pane that holds a picture and the card side by side (616). */
export const CREATE_PUBLISH_BESIDE_MIN_PANE = CREATE_PUBLISH_MEDIA_MIN_WIDTH
  + CREATE_PUBLISH_COLUMN_GAP
  + CREATE_PUBLISH_CARD_MIN_WIDTH
  + CREATE_RESULT_PANE_PADDING;
/** A result wider than this, width over height, is "wide": the web's line. */
export const CREATE_PUBLISH_WIDE_RESULT = 1.05;

/**
 * Where a finished run offers its post. `resultAspect` is the result's width over its height, or
 * null while it is not known, which is laid out as a wide one: the larger picture, the card below.
 * `sides` as `createLayout` takes them: the pane holds what it holds clear of the right inset.
 */
export function createPublishPlacement(
  window: { width: number; height: number },
  resultAspect: number | null,
  sides: SideInsets = NO_SIDE_INSETS,
): CreatePublishPlacement {
  const panes = createPanes(window, sides);
  if (!panes) return 'composer';
  if (panes.resultWidth - sideInsetsFor(sides).right < CREATE_PUBLISH_BESIDE_MIN_PANE) return 'under';
  const known = typeof resultAspect === 'number' && Number.isFinite(resultAspect) && resultAspect > 0;
  return known && resultAspect <= CREATE_PUBLISH_WIDE_RESULT ? 'beside' : 'under';
}

/** The picture's and the card's widths side by side in a pane this wide: halves, the card kept between its least and most. */
export function createPublishColumns(paneWidth: number): { mediaWidth: number; cardWidth: number } {
  const room = paneWidth - CREATE_RESULT_PANE_PADDING - CREATE_PUBLISH_COLUMN_GAP;
  const cardWidth = Math.round(Math.min(CREATE_PUBLISH_CARD_MAX_WIDTH, Math.max(CREATE_PUBLISH_CARD_MIN_WIDTH, room / 2)));
  return { mediaWidth: Math.max(CREATE_PUBLISH_MEDIA_MIN_WIDTH, room - cardWidth), cardWidth };
}

/**
 * What the pane keeps besides a result with the card under it: its heading's row (48), its padding
 * above (18), the gap under the result (18), and the card's heading, title field and its hint
 * (150), with Publish pinned at the pane's foot (86), so the result, the title and Publish are
 * seen together without scrolling.
 */
export const CREATE_RESULT_OVER_CARD_CHROME = 320;
/** The shortest a result is drawn over the card; the pane scrolls on a window too short for both. */
export const CREATE_RESULT_OVER_CARD_MIN_MEDIA_HEIGHT = 200;

/** How tall the result is drawn with the card under it. */
export function createResultMediaHeightOverCard(paneHeight: number, withPager = false): number {
  const chrome = CREATE_RESULT_OVER_CARD_CHROME + (withPager ? CREATE_RESULT_PAGER_ROOM : 0);
  return Math.round(Math.max(CREATE_RESULT_OVER_CARD_MIN_MEDIA_HEIGHT, paneHeight - chrome));
}

/** The scroll's padding above the result and the gap above the card, with the card under it (18 each). */
export const CREATE_RESULT_OVER_CARD_SCROLL_ROOM = 36;
/** The gap between the rows of the pane's scroll with the card under the result: the result, the pager, the card. */
export const CREATE_RESULT_OVER_CARD_GAP = 18;
/** Kept under the title's last line, the card's own gap, so the title does not end on Publish's edge. */
export const CREATE_RESULT_OVER_CARD_TITLE_CLEARANCE = 12;

/** What the pane with the card under its result measured of itself; null until laid out. */
export interface CreateResultOverCardMeasures {
  /** The pane under its heading: the scroll view and the pinned Publish together. The keyboard does not change it. */
  area: number | null;
  /**
   * The same area's width, inside the pane's border and the safe area beside it: the result's
   * frame is fitted to it less the scroll's padding, so a wide result is never squeezed by the
   * frame's `maxWidth` while its height keeps a width it was not given.
   */
  areaWidth?: number | null;
  /** The pinned Publish: its line, its button and its padding, the safe area under it included. */
  footer: number | null;
  /** From the card's top edge to the end of its title's lines (the field, its hint, "Posting as"). */
  titleBlockBottom: number | null;
  /** The pager's row, where the run made several; until measured, `CREATE_RESULT_PAGER_ROOM` stands in. */
  pager?: number | null;
}

/** The pinned footer and the card's title block, as they were when the title took the focus. */
export type CreateResultOverCardHeld = Pick<CreateResultOverCardMeasures, 'footer' | 'titleBlockBottom'>;

/**
 * How tall the result is drawn with the card under it, from the pane as laid out: the room above
 * the pinned Publish (`area` less `footer`), less the scroll's padding and gap, the pager's row
 * and the gap over it where the run made several, and the card down to its title's last line with
 * the card's gap under it. So the result, the title and Publish are seen together at any text size.
 *
 * The heights `createResultMediaHeightOverCard` adds up were read at text size 1.0, with no line
 * over Publish. In a 960×700 window at 1.3, the pinned Publish covered the bottom of the title
 * field (W6's check, 2026-12-11; owner, 2026-12-12: "Fix both"). That sum stands in until the
 * area, the footer and the title block are measured.
 */
export function createResultMediaHeightOverMeasuredCard(
  paneHeight: number,
  measures: CreateResultOverCardMeasures,
  withPager = false,
): number {
  const { area, footer, titleBlockBottom, pager } = measures;
  if (area === null || footer === null || titleBlockBottom === null) return createResultMediaHeightOverCard(paneHeight, withPager);
  const pagerRoom = !withPager ? 0 : typeof pager === 'number' ? pager + CREATE_RESULT_OVER_CARD_GAP : CREATE_RESULT_PAGER_ROOM;
  const room = area - footer
    - CREATE_RESULT_OVER_CARD_SCROLL_ROOM
    - pagerRoom
    - titleBlockBottom
    - CREATE_RESULT_OVER_CARD_TITLE_CLEARANCE;
  return Math.round(Math.max(CREATE_RESULT_OVER_CARD_MIN_MEDIA_HEIGHT, room));
}

/**
 * The measures the result over the card is sized from: as laid out, except while the title is
 * being typed (`held` is not null), when the pinned footer and the title block keep the heights
 * they had as the field took the focus. Lines there come and go with the typing: the suggestion's
 * hint shows only while the title is the suggested one, and the title's problem over Publish only
 * while it has one. Each would resize the picture over the caret and move the field under the
 * finger (the review of this change, 2026-12-12). The area is never held: the window can change
 * while the field has the focus. Once it loses the focus, the pane takes its measures as they are.
 */
export function createResultOverCardMeasuresWhileTyping(
  latest: CreateResultOverCardMeasures,
  held: CreateResultOverCardHeld | null,
): CreateResultOverCardMeasures {
  if (!held) return latest;
  return {
    ...latest,
    footer: held.footer ?? latest.footer,
    titleBlockBottom: held.titleBlockBottom ?? latest.titleBlockBottom,
  };
}

/**
 * The result's frame with the card under it, fitted to the result's own shape: a tall or square
 * one as tall as `mediaHeight` and only as wide as that makes it, a wide one as wide as the pane's
 * content and only as tall as that makes it. No black band is left beside it, or above and below
 * it. In a 960×700 window a portrait was drawn small in a frame the pane's whole width, between
 * two wide bands (W6's check, 2026-12-11; owner, 2026-12-12: "Fix both"). A result whose own
 * shape is not known keeps the pane-wide frame and its bands: pass only a shape the creation
 * states (`createResultOwnAspect`), never one guessed from what the run asked for.
 */
export function createResultFrameOverCard(
  contentWidth: number,
  mediaHeight: number,
  resultAspect: number | null,
): { width: number; height: number } {
  const known = typeof resultAspect === 'number' && Number.isFinite(resultAspect) && resultAspect > 0;
  if (!known) return { width: contentWidth, height: mediaHeight };
  const ownWidth = mediaHeight * resultAspect;
  if (ownWidth <= contentWidth) return { width: Math.min(contentWidth, Math.round(ownWidth)), height: mediaHeight };
  return { width: contentWidth, height: Math.round(contentWidth / resultAspect) };
}

/** What the pane keeps around a result with the card beside it: its heading's row (48) and its padding above and below (36). */
export const CREATE_RESULT_BESIDE_CARD_CHROME = 84;

/**
 * How tall the result is drawn with the card beside it: its own height at the column's width, so
 * no band is left above or below it, and no taller than the pane shows whole.
 */
export function createResultMediaHeightBesideCard(
  paneHeight: number,
  mediaWidth: number,
  resultAspect: number,
  withPager = false,
): number {
  const most = paneHeight - CREATE_RESULT_BESIDE_CARD_CHROME - (withPager ? CREATE_RESULT_PAGER_ROOM : 0);
  const own = resultAspect > 0 ? mediaWidth / resultAspect : most;
  return Math.round(Math.max(CREATE_RESULT_OVER_CARD_MIN_MEDIA_HEIGHT, Math.min(most, own)));
}

/** The shape a run's settings line names ("Nano Banana · 9:16 · 2K"), width over height, or null where it names none. */
export function resultAspectFromSettingsLine(line: string): number | null {
  for (const part of line.split('·')) {
    const match = /^\s*(\d{1,2}):(\d{1,2})\s*$/.exec(part);
    if (!match) continue;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (width > 0 && height > 0) return width / height;
  }
  return null;
}

/** A finished result's own shape, width over height, where the creation states its size; null where it does not. */
export function createResultOwnAspect(
  size: { width: number | null; height: number | null } | null | undefined,
): number | null {
  if (size && typeof size.width === 'number' && typeof size.height === 'number' && size.width > 0 && size.height > 0) {
    return size.width / size.height;
  }
  return null;
}

/** A finished result's shape: its own size where the creation says it, else the shape its run asked for. */
export function createResultAspect(
  size: { width: number | null; height: number | null } | null | undefined,
  settingsLine: string,
): number | null {
  return createResultOwnAspect(size) ?? resultAspectFromSettingsLine(settingsLine);
}
