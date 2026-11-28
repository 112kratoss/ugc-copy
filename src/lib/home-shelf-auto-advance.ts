/**
 * The "Make this" shelf cycles: it steps one card every
 * `HOME_SHELF_AUTO_ADVANCE_MS`, and after the last card comes the first again,
 * still moving the same way (owner, 2026-11-28: "after the last one again the
 * first one in the same direction"). The row still snaps, and the step is a
 * card wide, so each stop is a card's edge exactly as a drag's would be.
 *
 * How the cycle is made. The row draws its cards twice, one set after the
 * other, and simply keeps stepping forward into the copy. Once it has stepped a
 * whole set's width it is taken back by exactly that width, without animation:
 * the copy is the same cards in the same order, so the position it lands on
 * draws the same cards at the same places, and nothing is seen to move. Not
 * quite pixel for pixel: the row's leading padding sits before the first set
 * and not before the copy, so a few pixels of a card's edge appear at the left
 * margin as it folds. That is the whole trick — the row never scrolls
 * backwards, and there is
 * no end to arrive at. `normalisedShelfScrollLeft` is that fold, and it is
 * applied before each step and again whenever the row settles, so a viewer's
 * own scroll into the copy is folded back too.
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
 * A pixel of slack: fractional card widths leave a fold a hair short of the
 * set's width, and folding at exactly the width would leave the row a pixel
 * into the copy for ever.
 */
const SLACK = 1;

export interface ShelfCyclePosition {
  /** Where the track is scrolled to now. */
  scrollLeft: number;
  /**
   * One full set of cards: the distance from the first card to its copy. Not
   * the track's whole width, which also holds the copy and the gutters.
   */
  setWidth: number;
}

/**
 * The same position, expressed within the first set.
 *
 * Both sets draw the same cards in the same order, so `x` and `x - setWidth`
 * show exactly the same thing: moving between them is invisible, which is what
 * lets the row keep going forward for ever. Whole sets are taken off rather
 * than one, so a viewer who flung the row deep into the copy is folded back in
 * one go.
 */
export function normalisedShelfScrollLeft({ scrollLeft, setWidth }: ShelfCyclePosition): number {
  if (setWidth <= SLACK) return scrollLeft;
  // The slack goes inside the count, so a position a hair short of a whole
  // set counts as having reached it; without that the row would sit a
  // fraction of a pixel inside the copy and never fold.
  const laps = Math.floor((scrollLeft + SLACK) / setWidth);
  if (laps <= 0) return scrollLeft;
  // That same slack can carry the result a hair below zero, which is no
  // position at all: the start of the row is as far back as the fold goes.
  return Math.max(0, scrollLeft - setWidth * laps);
}

export interface ShelfStepMetrics extends ShelfCyclePosition {
  /** One card plus the gap after it: how far one step moves. */
  step: number;
}

/**
 * Where the next step lands: one card on from here, counted from the folded
 * position so the row never runs away into the copy. There is no end to clamp
 * to and no wrap backwards — the fold is what closes the cycle.
 */
export function nextShelfScrollLeft({ scrollLeft, setWidth, step }: ShelfStepMetrics): number {
  if (step <= 0) return normalisedShelfScrollLeft({ scrollLeft, setWidth });
  return normalisedShelfScrollLeft({ scrollLeft, setWidth }) + step;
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
   * One set of cards is at least as wide as the row shows.
   *
   * This is what makes the cycle safe as well as worth running: at the moment
   * the row is folded back it is a whole set along, so everything on screen is
   * being drawn by the copy — which only reaches across the row if one set is
   * that wide. A set narrower than the row fits on screen entire, so there is
   * nothing to step to anyway.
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
