import { RAIL_WIDTH, SIDEBAR_WIDTH } from './app-shell-layout';
import { MIN_HIT_TARGET_PT } from './hit-target';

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
/** Space above the column's first control and below its last, inside the safe area, where the window has room for it. */
export const SIDE_RAIL_END_SPACE = 8;
/** The space a place leaves between its control and the next one, where the window has room for it: never at a 44pt control's cost. */
export const SIDE_RAIL_GAP = 8;
/** Places in the column: the four destinations and the side menu's button. */
const SIDE_RAIL_PLACE_SLOTS = 5;

/** How the column is spaced. */
export interface SideRailForm {
  name: 'roomy' | 'close' | 'icons' | 'tight';
  /** The space from one place's top to the next one's. */
  pitch: number;
  /** Above the first control and below the last, inside the safe area. */
  endSpace: number;
  /**
   * Whether the rail names each place under its icon. Without them, a place
   * is its icon in a 44pt control, named to a screen reader by its label as
   * always, and the sidebar's labels beside the icons are unchanged.
   */
  labelsBelow: boolean;
}

/**
 * The column's spacings, roomiest first: the column is drawn in the first one
 * that fits between the window's insets (`sideRailColumn`). A tablet gets the
 * roomy one; a phone held sideways closes the places up to 44pt controls, the
 * labels under the icons given up first, then the space at each end
 * (PR #1021's review, finding 2: at 780 × 360, a Galaxy S24 turned, the menu
 * at the foot was off screen).
 */
export const SIDE_RAIL_FORMS: readonly SideRailForm[] = [
  { name: 'roomy', pitch: 64, endSpace: SIDE_RAIL_END_SPACE, labelsBelow: true },
  { name: 'close', pitch: 56, endSpace: SIDE_RAIL_END_SPACE, labelsBelow: true },
  { name: 'icons', pitch: 48, endSpace: SIDE_RAIL_END_SPACE, labelsBelow: false },
  { name: 'tight', pitch: MIN_HIT_TARGET_PT, endSpace: 0, labelsBelow: false },
];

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

/** Where a place's parts stand at a pitch: the gap after the control closes before the control goes under 44pt. */
export function sideRailSlots(pitch: number): SideRailSlots {
  const control = Math.max(MIN_HIT_TARGET_PT, pitch - SIDE_RAIL_GAP);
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

/** The column's height in a form, its space at each end included and the safe-area insets aside. */
export function sideRailStackHeight(form: SideRailForm, { holdsSidebar }: { holdsSidebar: boolean }): number {
  return (
    form.endSpace
    + (holdsSidebar ? SIDE_RAIL_HEAD_SLOT : 0)
    + SIDE_RAIL_CREATE_SLOT
    + SIDE_RAIL_PLACE_SLOTS * form.pitch
    + form.endSpace
  );
}

export interface SideRailColumn extends SideRailForm {
  slots: SideRailSlots;
  /** Whether the column fits between the insets. Where not even the tight form does, it scrolls to the menu at its foot. */
  fits: boolean;
}

/**
 * The column for a window: the roomiest form that fits between its top and
 * bottom insets, so every control, the side menu's button at the foot
 * included, is on screen with no scroll. The insets are the ones the column is
 * drawn with: `topInset` the resolved top the screens beside it start under
 * (`resolvedTopInset`), `bottomInset` the system's own bar as reported
 * (`reportedBottomInset`), since nothing floats over the rail's foot.
 */
export function sideRailColumn({
  windowHeight,
  holdsSidebar,
  topInset,
  bottomInset,
}: {
  windowHeight: number;
  holdsSidebar: boolean;
  topInset: number;
  bottomInset: number;
}): SideRailColumn {
  const room = windowHeight - topInset - bottomInset;
  const fitting = SIDE_RAIL_FORMS.find((form) => sideRailStackHeight(form, { holdsSidebar }) <= room);
  const form = fitting ?? SIDE_RAIL_FORMS[SIDE_RAIL_FORMS.length - 1];
  return { ...form, slots: sideRailSlots(form.pitch), fits: fitting !== undefined };
}
