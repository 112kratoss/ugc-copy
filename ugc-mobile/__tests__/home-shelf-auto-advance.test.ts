import { describe, expect, it, vi } from 'vitest';

import {
  createHomeShelfInView,
  HOME_SHELF_AUTO_ADVANCE_MS,
  nextShelfScrollX,
  normalisedShelfScrollX,
  shelfAutoAdvanceRuns,
  type ShelfAutoAdvanceConditions,
} from '@/lib/home-shelf-auto-advance';

/**
 * The app row's cycle (`ugc-mobile/lib/home-shelf-auto-advance.ts`, owner
 * 2026-11-28: "Step every 4s", then "after the last one again the first one in
 * the same direction"). The web shelf keeps its own copy of the same rule;
 * `src/__tests__/home-shelf-auto-advance.test.ts` names the same interval, so
 * one changed without the other shows up red.
 */

/** A 390pt phone: 150pt cards, a 12pt gap, seven of them — six and the tools tile. */
const CARDS = 7;
const STEP = 162;
const SET_WIDTH = CARDS * STEP; // 1134
const ROW = { setWidth: SET_WIDTH, step: STEP };

describe('home shelf auto-advance: the interval', () => {
  it('steps one card every four seconds', () => {
    expect(HOME_SHELF_AUTO_ADVANCE_MS).toBe(4000);
  });
});

describe('home shelf auto-advance: folding the copy onto the first set', () => {
  it('leaves an offset inside the first set alone', () => {
    expect(normalisedShelfScrollX({ scrollX: 0, setWidth: SET_WIDTH })).toBe(0);
    expect(normalisedShelfScrollX({ scrollX: 972, setWidth: SET_WIDTH })).toBe(972);
  });

  it('folds the start of the copy back onto the start of the row', () => {
    expect(normalisedShelfScrollX({ scrollX: SET_WIDTH, setWidth: SET_WIDTH })).toBe(0);
  });

  it('folds a hair short of a set, which a Dynamic Type card width leaves', () => {
    expect(normalisedShelfScrollX({ scrollX: SET_WIDTH - 0.4, setWidth: SET_WIDTH })).toBe(0);
  });

  it('takes off whole sets, so a fling deep into the copy folds in one go', () => {
    expect(normalisedShelfScrollX({ scrollX: SET_WIDTH + 300, setWidth: SET_WIDTH })).toBe(300);
    expect(normalisedShelfScrollX({ scrollX: SET_WIDTH * 2 + 132, setWidth: SET_WIDTH })).toBe(132);
  });

  it('leaves the row alone before it has been measured', () => {
    expect(normalisedShelfScrollX({ scrollX: 480, setWidth: 0 })).toBe(480);
  });
});

describe('home shelf auto-advance: where the next step lands', () => {
  it('moves one card forward from the start', () => {
    expect(nextShelfScrollX({ ...ROW, scrollX: 0 })).toBe(STEP);
  });

  it('steps past the last card into the copy, still going forward', () => {
    // The last card of the set leads at 6 steps; the step after it goes on to
    // the copy's first card rather than rewinding to 0. That forward move is
    // the whole point: the row is never seen to go backwards.
    const lastCard = (CARDS - 1) * STEP;
    expect(nextShelfScrollX({ ...ROW, scrollX: lastCard })).toBe(SET_WIDTH);
    expect(nextShelfScrollX({ ...ROW, scrollX: lastCard })).toBeGreaterThan(lastCard);
  });

  it('counts from the folded offset, so a fling into the copy cannot run away', () => {
    expect(nextShelfScrollX({ ...ROW, scrollX: SET_WIDTH + 300 })).toBe(300 + STEP);
  });

  it('stays put when no card has been laid out to measure', () => {
    expect(nextShelfScrollX({ ...ROW, step: 0, scrollX: 324 })).toBe(324);
  });

  it('cycles through every card in order, for ever, never moving backwards', () => {
    // Three times round, as the row and its rest handler run it: step, then
    // fold where the row settles. The folded offsets are what a person sees.
    let raw = 0;
    const seen: number[] = [normalisedShelfScrollX({ scrollX: raw, setWidth: SET_WIDTH })];
    for (let i = 0; i < CARDS * 3; i++) {
      const next = nextShelfScrollX({ ...ROW, scrollX: raw });
      // Every step moves forward. A rewind would show as a smaller number here.
      expect(next).toBeGreaterThan(raw);
      raw = normalisedShelfScrollX({ scrollX: next, setWidth: SET_WIDTH });
      seen.push(raw);
    }
    const oneLap = Array.from({ length: CARDS }, (_, i) => i * STEP);
    expect(seen.slice(0, CARDS)).toEqual(oneLap);
    // And the lap repeats exactly, which is what "cycle" means.
    expect(seen.slice(CARDS, CARDS * 2)).toEqual(oneLap);
    expect(seen.slice(CARDS * 2, CARDS * 3)).toEqual(oneLap);
  });
});

/** Everything allowing the row to step; each test turns one gate off. */
const RUNNING: ShelfAutoAdvanceConditions = {
  reducedMotion: false,
  interacting: false,
  focused: true,
  foreground: true,
  onScreen: true,
  ready: true,
  setCoversRow: true,
};

describe('home shelf auto-advance: when the row steps', () => {
  it('steps on Home with the app in front', () => {
    expect(shelfAutoAdvanceRuns(RUNNING)).toBe(true);
  });

  it('never steps under Reduce Motion', () => {
    expect(shelfAutoAdvanceRuns({ ...RUNNING, reducedMotion: true })).toBe(false);
  });

  it('holds while a finger is on the row or it is still coasting', () => {
    expect(shelfAutoAdvanceRuns({ ...RUNNING, interacting: true })).toBe(false);
  });

  it('picks up again once the row is back at rest: the loop never ends', () => {
    // Owner, 2026-11-28: "we dont need the loop to stop once its touched". A
    // drag holds the loop only until the rest is reported, and then the row
    // steps on from wherever the person left it.
    expect(shelfAutoAdvanceRuns({ ...RUNNING, interacting: true })).toBe(false);
    expect(shelfAutoAdvanceRuns({ ...RUNNING, interacting: false })).toBe(true);
  });

  it('pauses while another screen is in front of Home', () => {
    expect(shelfAutoAdvanceRuns({ ...RUNNING, focused: false })).toBe(false);
  });

  it('pauses while the app is in the background', () => {
    expect(shelfAutoAdvanceRuns({ ...RUNNING, foreground: false })).toBe(false);
  });

  it('pauses once the feed has scrolled past the shelf', () => {
    // The rail this shelf replaced turned every 4.6 s even after it had
    // scrolled away; `feed-render-cost.test.ts` holds the wiring, this holds
    // the rule.
    expect(shelfAutoAdvanceRuns({ ...RUNNING, onScreen: false })).toBe(false);
  });

  it('holds the placeholders still until the first answer lands', () => {
    expect(shelfAutoAdvanceRuns({ ...RUNNING, ready: false })).toBe(false);
  });

  it('holds still where one set is narrower than the row', () => {
    // Both halves of the same condition: a set that short fits on screen, so
    // there is nothing to step to — and its copy could not cover the row at
    // the fold, so the cycle would show its own seam.
    expect(shelfAutoAdvanceRuns({ ...RUNNING, setCoversRow: false })).toBe(false);
  });

  it('is cancelled only by Reduce Motion', () => {
    const gates = ['focused', 'foreground', 'onScreen', 'ready', 'setCoversRow'] as const;
    for (const gate of gates) {
      expect(shelfAutoAdvanceRuns({ ...RUNNING, [gate]: false })).toBe(false);
      expect(shelfAutoAdvanceRuns({ ...RUNNING, [gate]: true })).toBe(true);
    }
    expect(shelfAutoAdvanceRuns({ ...RUNNING, reducedMotion: true })).toBe(false);
  });
});

describe('home shelf auto-advance: the in-view store', () => {
  it('starts on screen, where a fresh Home stands', () => {
    expect(createHomeShelfInView().get()).toBe(true);
  });

  it('tells its listeners when the shelf comes and goes', () => {
    const store = createHomeShelfInView();
    const seen: boolean[] = [];
    store.subscribe(() => seen.push(store.get()));
    store.set(false);
    store.set(true);
    expect(seen).toEqual([false, true]);
  });

  it('says nothing when the answer has not changed', () => {
    // Home measures on every rest of its feed; only a crossing may re-render
    // the row.
    const store = createHomeShelfInView();
    const listener = vi.fn();
    store.subscribe(listener);
    store.set(true);
    store.set(true);
    expect(listener).not.toHaveBeenCalled();
  });

  it('stops telling a listener that has unsubscribed', () => {
    const store = createHomeShelfInView();
    const listener = vi.fn();
    store.subscribe(listener)();
    store.set(false);
    expect(listener).not.toHaveBeenCalled();
  });
});
