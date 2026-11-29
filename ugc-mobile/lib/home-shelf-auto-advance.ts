/**
 * Home's "Make this" row cycles: it steps one card every
 * `HOME_SHELF_AUTO_ADVANCE_MS`, and after the last card comes the first again,
 * still moving the same way (owner, 2026-11-28: "after the last one again the
 * first one in the same direction"). The step is a card plus the gap, which is
 * the row's own `snapToInterval`, so each stop is a card's edge exactly as a
 * drag's would be.
 *
 * How the cycle is made. The row draws its cards twice, one set after the
 * other, and simply keeps stepping forward into the copy. Once it has stepped a
 * whole set's width it is taken back by exactly that width, unanimated: the
 * copy is the same cards in the same order, so the offset it lands on draws
 * the same cards at the same places, and nothing is seen to move. Not quite
 * pixel for pixel: the row's leading padding sits before the first set and not
 * before the copy, so a few points of a card's edge appear at the left margin
 * as it folds.
 * That is the whole trick — the row never scrolls backwards, and there is no
 * end to arrive at. `normalisedShelfScrollX` is that fold, applied before each
 * step and again whenever the row comes to rest, so a fling into the copy is
 * folded back too.
 *
 * The loop does not end. A drag holds it only until the row is back at rest,
 * and then it picks up from wherever the person left it (owner, 2026-11-28:
 * "we dont need the loop to stop once its touched").
 *
 * The web shelf keeps its own copy of this rule
 * (`src/lib/home-shelf-auto-advance.ts`) — the policy is the same, the geometry
 * is each platform's own, and both tests name the interval, so one changed
 * alone shows up red.
 */

/** One card every four seconds (owner, 2026-11-28). */
export const HOME_SHELF_AUTO_ADVANCE_MS = 4000;

/**
 * A point of slack: a card width scaled for Dynamic Type is fractional, so a
 * fold lands a hair short of the set's width and folding at exactly the width
 * would leave the row a point inside the copy for ever.
 */
const SLACK = 1;

export interface ShelfCyclePosition {
  /** Where the row rests now (`HomeShelfRowRest.scrollX`). */
  scrollX: number;
  /**
   * One full set of cards: the distance from the first card to its copy, which
   * is the card count times the step. Not the row's whole content width, which
   * also holds the copy and the gutters.
   */
  setWidth: number;
}

/**
 * The same offset, expressed within the first set.
 *
 * Both sets draw the same cards in the same order, so `x` and `x - setWidth`
 * show exactly the same thing: moving between them is invisible, which is what
 * lets the row keep going forward for ever. Whole sets are taken off rather
 * than one, so a fling deep into the copy is folded back in one go.
 */
export function normalisedShelfScrollX({ scrollX, setWidth }: ShelfCyclePosition): number {
  if (setWidth <= SLACK) return scrollX;
  // The slack goes inside the count, so an offset a hair short of a whole set
  // counts as having reached it; without that the row would sit a fraction of
  // a point inside the copy and never fold.
  const laps = Math.floor((scrollX + SLACK) / setWidth);
  if (laps <= 0) return scrollX;
  // That same slack can carry the result a hair below zero, which is no offset
  // at all: the start of the row is as far back as the fold goes.
  return Math.max(0, scrollX - setWidth * laps);
}

export interface ShelfStepMetrics extends ShelfCyclePosition {
  /** One card plus the gap after it: the row's `snapToInterval`. */
  step: number;
}

/**
 * Where the next step lands: one card on from here, counted from the folded
 * offset so the row never runs away into the copy. There is no end to clamp to
 * and no wrap backwards — the fold is what closes the cycle.
 */
export function nextShelfScrollX({ scrollX, setWidth, step }: ShelfStepMetrics): number {
  if (step <= 0) return normalisedShelfScrollX({ scrollX, setWidth });
  return normalisedShelfScrollX({ scrollX, setWidth }) + step;
}

/**
 * Whether the shelf is on screen, as Home measures it when its feed comes to
 * rest. A store rather than a prop: Home reads this on every rest and the whole
 * dashboard must not re-render for it, so only the row subscribes
 * (`useSyncExternalStore`). It starts true — the shelf heads the feed, so that
 * is where a fresh Home stands — and Home's first measure settles it.
 *
 * This is what keeps a timer off a scrolling feed: the rail this shelf replaced
 * turned every 4.6 s even after it had scrolled away, and
 * `__tests__/feed-render-cost.test.ts` is where that is held.
 */
export function createHomeShelfInView() {
  let onScreen = true;
  const listeners = new Set<() => void>();
  return {
    get: () => onScreen,
    set(next: boolean) {
      if (next === onScreen) return;
      onScreen = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type HomeShelfInView = ReturnType<typeof createHomeShelfInView>;

export interface ShelfAutoAdvanceConditions {
  /** The phone asked for less motion (or Settings did): the row never steps itself. */
  reducedMotion: boolean;
  /**
   * A finger is on the row, or it is still coasting from one. The row is the
   * person's for as long as that lasts — a step would yank it from under them,
   * and the offset it stepped from would be stale anyway. It is not a stop:
   * the loop picks up once the row has come to rest again.
   */
  interacting: boolean;
  /** Home has the focus. A row stepping under a pushed screen only moves it unseen. */
  focused: boolean;
  /** The app is in front. Nothing should run on a timer behind the launcher. */
  foreground: boolean;
  /**
   * The shelf is on screen. A feed scrolled past it leaves the row alone: a
   * timer running there is work a scrolling feed does not pay for.
   */
  onScreen: boolean;
  /** The first shelf answer has landed: placeholders never step. */
  ready: boolean;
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
 * Reduce Motion is the one settled "no" — the row will not step at all while it
 * is mounted. Every other gate is a passing condition, and the row picks up
 * again by itself when it lifts.
 */
export function shelfAutoAdvanceRuns({
  reducedMotion,
  interacting,
  focused,
  foreground,
  onScreen,
  ready,
  setCoversRow,
}: ShelfAutoAdvanceConditions): boolean {
  if (reducedMotion) return false;
  return !interacting && focused && foreground && onScreen && ready && setCoversRow;
}
