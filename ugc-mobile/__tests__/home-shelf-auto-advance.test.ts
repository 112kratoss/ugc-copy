import { describe, expect, it, vi } from 'vitest';

import {
  createHomeShelfInView,
  HOME_SHELF_AUTO_ADVANCE_MS,
  nextShelfScrollX,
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

/** A 390pt phone: 150pt cards and a 12pt gap. */
const STEP = 162;

describe('home shelf auto-advance: the interval', () => {
  it('steps one card every four seconds', () => {
    expect(HOME_SHELF_AUTO_ADVANCE_MS).toBe(4000);
  });
});

describe('home shelf auto-advance: where the next step lands', () => {
  it('moves one card forward from a card edge', () => {
    expect(nextShelfScrollX({ scrollX: 0, step: STEP })).toBe(STEP);
    expect(nextShelfScrollX({ scrollX: 3 * STEP, step: STEP })).toBe(4 * STEP);
  });

  it('counts a rest a hair short of an edge as that edge, which Dynamic Type and Android rounding leave', () => {
    expect(nextShelfScrollX({ scrollX: 3 * STEP - 0.4, step: STEP })).toBe(4 * STEP);
    expect(nextShelfScrollX({ scrollX: 3 * STEP + 0.4, step: STEP })).toBe(4 * STEP);
  });

  it('goes on to the next edge from a rest between two, such as the end of the track', () => {
    // The end of the track is no card's edge (the row flung there, then turned
    // back by whole steps: `home-shelf-ring.ts`). One step puts it on the grid.
    expect(nextShelfScrollX({ scrollX: 3 * STEP + 117, step: STEP })).toBe(4 * STEP);
  });

  it('only ever moves forward', () => {
    for (let scrollX = 0; scrollX < 6 * STEP; scrollX += 7) {
      expect(nextShelfScrollX({ scrollX, step: STEP })).toBeGreaterThan(scrollX);
    }
  });

  it('stays put when no card has been laid out to measure', () => {
    expect(nextShelfScrollX({ scrollX: 324, step: 0 })).toBe(324);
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
  screenReader: false,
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

  it('holds still while VoiceOver or TalkBack runs, and steps again once it is off', () => {
    // A card moving out from under the reader's focus every four seconds is
    // motion the person did not start and cannot stop.
    expect(shelfAutoAdvanceRuns({ ...RUNNING, screenReader: true })).toBe(false);
    expect(shelfAutoAdvanceRuns({ ...RUNNING, screenReader: false })).toBe(true);
  });

  it('holds the placeholders still until the first answer lands', () => {
    expect(shelfAutoAdvanceRuns({ ...RUNNING, ready: false })).toBe(false);
  });

  it('holds still where one drawing of the lineup is narrower than the row', () => {
    // Both halves of the same condition: a lineup that short fits on screen,
    // so there is nothing to step to — and the ring draws it a second time
    // only when it is wider, since two drawings would show side by side.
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
