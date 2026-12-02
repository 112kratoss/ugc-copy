import { RAIL_WIDTH, SIDEBAR_WIDTH } from './app-shell-layout';

/**
 * Where the icon rail and the labelled sidebar put their controls (foldables
 * and tablets plan, W1; `components/magic-side-rail.tsx` draws them).
 *
 * The two are one column drawn at two widths. Every icon is centred in the
 * rail's 80pt in both, and every control keeps its place from top to bottom,
 * so folding the sidebar moves its edge and its labels and nothing a finger is
 * on: the fold button stays under the finger that pressed it, as the web's
 * does. The places stack as the dock lists them, under the Create disc, which
 * heads the column as Material puts a rail's main action; the side menu's
 * button stands at the foot.
 *
 * Positions here are measured from the navigation's inner edge, right of the
 * window's left safe-area inset, which the navigation's surface runs under.
 */

/** The x of every icon's centre: the middle of the rail. */
export const SIDE_RAIL_ICON_CENTRE = RAIL_WIDTH / 2;
/** Where the rail's pill and the sidebar's rows start. */
export const SIDE_RAIL_EDGE = 12;
/** The rail's selection pill around an icon, Material's navigation rail's. */
export const SIDE_RAIL_PILL = { width: 56, height: 32 } as const;
/** A sidebar row: the sidebar less its margins. */
export const SIDEBAR_ROW_WIDTH = SIDEBAR_WIDTH - 2 * SIDE_RAIL_EDGE;
/** Where a sidebar row's label starts, from the row's left: the 24pt icon and Material's 12pt after it. */
export const SIDEBAR_LABEL_LEFT = SIDE_RAIL_ICON_CENTRE - SIDE_RAIL_EDGE + 12 + 12;
/** The Create disc. The running ring stands 6pt outside it (`GenerationRing`). */
export const SIDE_RAIL_CREATE_SIZE = 52;
/** The Create slot: the disc and its ring. */
export const SIDE_RAIL_CREATE_SLOT = 64;
/** The fold button at the head of a window that holds the sidebar. */
export const SIDE_RAIL_HEAD_SIZE = 48;
/** The head's slot: the button and the space under it. */
export const SIDE_RAIL_HEAD_SLOT = 56;
/** Space above the column's first control and below its last, inside the safe area. */
export const SIDE_RAIL_END_SPACE = 8;
/** The space between one place's control and the next. */
export const SIDE_RAIL_GAP = 8;
/** From this window height the places are spaced at the roomy pitch. */
export const SIDE_RAIL_ROOMY_MIN_HEIGHT = 600;
/** Places in the column: the four destinations and the side menu's button. */
const SIDE_RAIL_PLACE_SLOTS = 5;

/**
 * The space from one place's top to the next one's. A tall window gets the
 * roomy pitch; a short one (a phone held sideways, 411pt) the close pitch,
 * where all five places and the menu still fit without scrolling.
 */
export function sideRailPitch(windowHeight: number): number {
  return windowHeight >= SIDE_RAIL_ROOMY_MIN_HEIGHT ? 64 : 56;
}

export interface SideRailSlots {
  /** A place's pressable height: the sidebar's row, the rail's hit region. */
  control: number;
  /** The icon's centre, from the place's top, in both forms. */
  iconCentre: number;
  /** The rail's pill, from the place's top: centred on the icon. */
  pillTop: number;
  /** The rail's label under the pill, from the place's top. */
  labelBelowTop: number;
  /** The rail's label line (11pt type). */
  labelBelowLine: number;
}

/** Where a place's parts stand at a pitch. */
export function sideRailSlots(pitch: number): SideRailSlots {
  const control = pitch - SIDE_RAIL_GAP;
  const iconCentre = control / 2;
  const pillTop = iconCentre - SIDE_RAIL_PILL.height / 2;
  return {
    control,
    iconCentre,
    pillTop,
    labelBelowTop: pillTop + SIDE_RAIL_PILL.height + 2,
    labelBelowLine: 14,
  };
}

/** The column's height from its first control to its last, the safe-area insets aside. */
export function sideRailStackHeight({ holdsSidebar, pitch }: { holdsSidebar: boolean; pitch: number }): number {
  return (
    SIDE_RAIL_END_SPACE
    + (holdsSidebar ? SIDE_RAIL_HEAD_SLOT : 0)
    + SIDE_RAIL_CREATE_SLOT
    + SIDE_RAIL_PLACE_SLOTS * pitch
    + SIDE_RAIL_END_SPACE
  );
}
