import { readableColumnInset } from './readable-column';
import { windowHoldsTwoPanes } from './window-class';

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
 */

/** The inputs' share of the window beside the result, between their narrowest and widest. */
export const CREATE_INPUTS_WIDTH_FRACTION = 0.42;
/** A large phone's width: the prompt, the reference rails and the Generate bar were laid out for one. */
export const CREATE_INPUTS_MIN_WIDTH = 400;
/** Past this the inputs stretch further than a field and its buttons read well together. */
export const CREATE_INPUTS_MAX_WIDTH = 520;

export interface CreatePanes {
  /** The inputs' pane, on the left: the page and its Generate bar. */
  inputsWidth: number;
  /** The result's pane, on the right: what is left of the window. */
  resultWidth: number;
}

/** The two panes, or null where the window keeps one (every phone, every medium window, a short wide one). */
export function createPanes(window: { width: number; height: number }): CreatePanes | null {
  if (!windowHoldsTwoPanes(window)) return null;
  const inputsWidth = Math.round(Math.min(
    CREATE_INPUTS_MAX_WIDTH,
    Math.max(CREATE_INPUTS_MIN_WIDTH, window.width * CREATE_INPUTS_WIDTH_FRACTION),
  ));
  return { inputsWidth, resultWidth: window.width - inputsWidth };
}

export interface CreateLayout {
  /** Side by side, or null: one pane, the run drawn over the page as on a phone. */
  panes: CreatePanes | null;
  /** How wide the inputs are laid out: the window's width on one pane, the inputs' pane beside the result. */
  inputsWidth: number;
  /**
   * What the page and its Generate bar add to their own side padding, each side: the readable
   * column's margin on one pane (0 on a phone), and none beside the result, whose pane is
   * narrower than the column.
   */
  inputsInset: number;
}

export function createLayout(window: { width: number; height: number }): CreateLayout {
  const panes = createPanes(window);
  if (panes) return { panes, inputsWidth: panes.inputsWidth, inputsInset: 0 };
  return { panes: null, inputsWidth: window.width, inputsInset: readableColumnInset(window.width) };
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
