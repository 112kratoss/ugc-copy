/**
 * Home's "Make this" row cycles: it steps one card every
 * `HOME_SHELF_AUTO_ADVANCE_MS`, and after the last card comes the first again,
 * still moving the same way (owner, 2026-11-28: "after the last one again the
 * first one in the same direction"). The step is a card plus the gap, which is
 * the row's own `snapToInterval`, so each stop is a card's edge exactly as a
 * drag's would be.
 *
 * How the cycle is made. The row is drawn as a ring (`home-shelf-ring.ts`):
 * the lineup twice, and whenever the row comes to rest past the middle of its
 * track, the cards gone off its left edge are drawn again at its end while the
 * scroll view keeps what is on screen still. So the row only ever steps
 * forward, there is always a card after the one it rests on, and nothing on
 * screen is ever swapped for a copy — a clip coming round again plays as soon
 * as it is in view.
 *
 * The loop does not end. A drag holds it only until the row is back at rest,
 * and then it picks up from wherever the person left it (owner, 2026-11-28:
 * "we dont need the loop to stop once its touched").
 *
 * The web shelf keeps its own copy of this rule
 * (`src/lib/home-shelf-auto-advance.ts`) — the policy is the same, the way the
 * cycle is drawn is each platform's own (the web still folds a drawn copy back
 * onto the first set), and both tests name the interval, so one changed alone
 * shows up red.
 */

/** One card every four seconds (owner, 2026-11-28). */
export const HOME_SHELF_AUTO_ADVANCE_MS = 4000;

/**
 * A point of slack: a card width scaled for Dynamic Type is fractional, and
 * Android rounds an offset to its pixels, so a rest on a card's edge can read a
 * hair short of it.
 */
const SLACK = 1;

export interface ShelfStepMetrics {
  /** Where the row rests now (`HomeShelfRowRest.scrollX`). */
  scrollX: number;
  /** One card plus the gap after it: the row's `snapToInterval`. */
  step: number;
}

/**
 * Where the next step lands: the next card's edge after wherever the row
 * rests. From a card's edge that is one step on. From a rest between two edges
 * (the end of the track, which is no card's edge, or a scroll with no finger in
 * it) it is the next edge, so one step puts the row back on its grid. The ring
 * has always turned before the row could step past its end
 * (`home-shelf-ring.ts`), so there is no end to clamp to and no wrap backwards.
 */
export function nextShelfScrollX({ scrollX, step }: ShelfStepMetrics): number {
  if (!(step > 0)) return scrollX;
  return (Math.floor((scrollX + SLACK) / step) + 1) * step;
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
   * VoiceOver or TalkBack is running. A card moving away from under a
   * reader's focus every four seconds is content the person did not move and
   * cannot stop, so the row holds still, drawing the lineup once
   * (`components/home-shelf.tsx`). It steps again once the reader is off.
   */
  screenReader: boolean;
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
  screenReader,
  setCoversRow,
}: ShelfAutoAdvanceConditions): boolean {
  if (reducedMotion) return false;
  return !interacting && focused && foreground && onScreen && ready && !screenReader && setCoversRow;
}
