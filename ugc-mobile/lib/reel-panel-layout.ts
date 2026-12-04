import { sideInsetsFor, type SideInsets } from './app-shell-layout';
import { TWO_PANE_MIN_HEIGHT, windowHoldsTwoPanes } from './window-class';

/**
 * Whether a post's details stand beside its media as a panel, and how wide
 * (foldables and tablets plan, Phase 3, 2026-12-02).
 *
 * A phone and a medium window (an unfolded foldable, a tablet held upright)
 * keep the details as the page a swipe left reaches. An expanded window, 840pt
 * and wider, has the room for both side by side, as the web's post page has its
 * thread beside the picture (`design-web.md`, Post page): the media on the left,
 * the post's details and its comments in a panel on the right, and no swipe.
 *
 * A short window keeps the swipe too, wide as it is: a phone turned sideways
 * (923 × 411) is expanded by its width, but a panel 411pt tall would scroll
 * its facts, its recipe and its thread behind a keyboard. Material calls a
 * window under 480pt tall compact in height.
 *
 * Which windows have the panel is the app's one two-pane rule
 * (`windowHoldsTwoPanes` in `lib/window-class.ts`), which Create's result pane
 * follows too, so the two split at the same windows.
 *
 * The rule reads only the window, so every place that must agree on where the
 * reel's media is — the reel's slides, the window a post grows in out of its
 * tile, a close back into it — asks the same question and gets the same answer.
 */

/** Below this height a wide window keeps the swipe-left page (Material's compact height): the two-pane rule's. */
export const REEL_PANEL_MIN_HEIGHT = TWO_PANE_MIN_HEIGHT;
/** The panel's share of the window, between its narrowest and widest. */
export const REEL_PANEL_WIDTH_FRACTION = 0.32;
/** A phone's width: the details page was laid out for one. */
export const REEL_PANEL_MIN_WIDTH = 360;
/** Past this a line of the details' text grows longer than reads well. */
export const REEL_PANEL_MAX_WIDTH = 440;

export interface ReelPanelLayout {
  /** The panel's width, on the right of the window, its ground under the right inset included. */
  panelWidth: number;
  /** What is left for the reel, on the left: its slides' width. */
  reelWidth: number;
  /**
   * The window's right safe-area inset (W8: the iPhone Duo's 84pt, a camera
   * cutout turned to the right), which the panel's ground runs under and its
   * content keeps clear of (`SideInsets` in `lib/app-shell-layout.ts`). 0
   * without one.
   */
  panelInset: number;
}

/**
 * `rightInset` is the window's right safe-area inset: the panel's content is
 * sized from the room it leaves, as every pane is, and the panel's ground runs
 * under it, so the panel is its content and the inset, and the reel's pane is
 * what is left of the window. Where the content is held at its floor or its
 * cap, the pane gives up the whole inset (an 841pt window with a 49pt inset:
 * a 360 content, a panel of 409, a pane of 432 where it was 481).
 */
export function reelPanelLayout(window: { width: number; height: number }, rightInset = 0): ReelPanelLayout | null {
  if (!windowHoldsTwoPanes(window)) return null;
  const panelInset = Number.isFinite(rightInset) && rightInset > 0 ? rightInset : 0;
  const room = window.width - panelInset;
  const content = Math.round(Math.min(REEL_PANEL_MAX_WIDTH, Math.max(REEL_PANEL_MIN_WIDTH, room * REEL_PANEL_WIDTH_FRACTION)));
  const panelWidth = content + panelInset;
  return { panelWidth, reelWidth: window.width - panelWidth, panelInset };
}

/**
 * The size the reel's media is laid out in: the window, or the window less the
 * panel. The zoom into the reel and the close out of it fly to and from this,
 * so the picture they carry lands where the reel draws it. `rightInset` as
 * `reelPanelLayout` takes it: the zoom must ask with the inset the reel asks with.
 */
export function reelScreenFor(window: { width: number; height: number }, rightInset = 0): { width: number; height: number } {
  const panel = reelPanelLayout(window, rightInset);
  return panel ? { width: panel.reelWidth, height: window.height } : { width: window.width, height: window.height };
}

/**
 * The side insets the reel's pane keeps its chrome clear of (W8): the window's,
 * less the right one where the details panel stands beside the pane, since the
 * panel takes it (`ReelPanelLayout.panelInset`).
 */
export function reelStageSides(sides: SideInsets, besidePanel: boolean): SideInsets {
  return besidePanel ? sideInsetsFor({ left: sides.left, right: 0 }) : sides;
}

/**
 * Whether a tile reaches past the reel's pane into the details panel beside it.
 * A close the reel draws itself shrinks inside its pane and cannot follow a tile
 * there (components/media-zoom.tsx). Asked only where the viewer has a panel up:
 * the pane is then the window less the panel, so a tile past the pane's right
 * edge lies under the panel's side.
 */
export function crossesIntoPanel(tile: { x: number; width: number }, pane: { width: number }) {
  return tile.x + tile.width > pane.width + 0.5;
}
