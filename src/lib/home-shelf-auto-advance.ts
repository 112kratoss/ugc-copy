/**
 * The "Make this" shelf cycles: it steps one card every
 * `HOME_SHELF_AUTO_ADVANCE_MS`, and after the last card comes the first again,
 * still moving the same way (owner, 2026-11-28: "after the last one again the
 * first one in the same direction"). The row still snaps, and the step is a
 * card wide, so each stop is a card's edge exactly as a drag's would be.
 *
 * How the cycle is made. The row is drawn as a ring (`home-shelf-ring.ts`):
 * the lineup twice, and whenever the row settles past the middle of its track,
 * the cards gone off its left edge are drawn again at its end while its offset
 * goes back by as many steps, before the browser paints. So the row only ever
 * steps forward, there is always a card after the one it rests on, and nothing
 * on screen is ever swapped for a copy: a clip coming round again plays as soon
 * as it is the first clip card in view.
 *
 * The loop does not end. Moving the row by hand yields it only while the viewer
 * is in it, and it picks up again when they leave (owner, 2026-11-28: "we dont
 * need the loop to stop once its touched").
 *
 * Policy and geometry only, kept out of the component so both are tested
 * without a DOM. The mobile row keeps its own copy of this rule
 * (`ugc-mobile/lib/home-shelf-auto-advance.ts`) — the policy is the same, the
 * geometry is each platform's own, and both tests name the interval, so one
 * changed alone shows up red.
 */

/** One card every four seconds (owner, 2026-11-28). */
export const HOME_SHELF_AUTO_ADVANCE_MS = 4000;

/**
 * A pixel of slack: fractional card widths leave a rest a hair short of a
 * card's edge.
 */
const SLACK = 1;

export interface ShelfStepMetrics {
  /** Where the track is scrolled to now. */
  scrollLeft: number;
  /** One card plus the gap after it: how far one step moves. */
  step: number;
}

/**
 * Where the next step lands: the next card's edge after wherever the row
 * rests. From a card's edge that is one step on; from a rest between two edges
 * (the end of the track, a scroll by hand) it is the next edge, so one step
 * puts the row back on its grid. The ring has always turned before the row
 * could step past its end, so there is no end to clamp to and no wrap
 * backwards.
 */
export function nextShelfScrollLeft({ scrollLeft, step }: ShelfStepMetrics): number {
  if (!(step > 0)) return scrollLeft;
  return (Math.floor((scrollLeft + SLACK) / step) + 1) * step;
}

export interface ShelfAutoAdvanceConditions {
  /** The viewer asked for less motion: the row never steps itself. */
  reducedMotion: boolean;
  /** The shelf is on screen. Stepping a row nobody can see only moves it under them. */
  onScreen: boolean;
  /** The tab is in front. A background tab's timers are throttled anyway. */
  pageVisible: boolean;
  /** A pointer is over the row, or the focus is inside it: someone is reading it. */
  pointerWithin: boolean;
  /**
   * One drawing of the lineup is at least as wide as the row shows.
   *
   * This is what makes the cycle safe as well as worth running: the ring draws
   * the lineup a second time only then (`home-shelf-ring.ts`), since a lineup
   * narrower than the row would show both drawings side by side. Such a lineup
   * fits on screen entire, so there is nothing to step to anyway.
   */
  setCoversRow: boolean;
}

/**
 * Whether the row should be stepping itself right now.
 *
 * Reduce Motion is the one settled "no" — the row will not step at all this
 * visit. Every other gate is a passing condition, and the row picks up again by
 * itself when it lifts.
 */
export function shelfAutoAdvanceRuns({
  reducedMotion,
  onScreen,
  pageVisible,
  pointerWithin,
  setCoversRow,
}: ShelfAutoAdvanceConditions): boolean {
  if (reducedMotion) return false;
  return onScreen && pageVisible && !pointerWithin && setCoversRow;
}
