import { describe, expect, it } from 'vitest';

import {
  HOME_SHELF_AUTO_ADVANCE_MS,
  nextShelfScrollLeft,
  shelfAutoAdvanceRuns,
  type ShelfAutoAdvanceConditions,
} from '@/lib/home-shelf-auto-advance';

/**
 * The web "Make this" shelf's cycle (`src/lib/home-shelf-auto-advance.ts`,
 * owner 2026-11-28: "Step every 4s", then "after the last one again the first
 * one in the same direction"). The mobile row keeps its own copy of the same
 * rule; `ugc-mobile/__tests__/home-shelf-auto-advance.test.ts` names the same
 * interval, so one changed without the other shows up red.
 */

/** A laptop row: 210px cards and a 10px gap. */
const STEP = 220;

describe('home shelf auto-advance: the interval', () => {
  it('steps one card every four seconds', () => {
    expect(HOME_SHELF_AUTO_ADVANCE_MS).toBe(4000);
  });
});

describe('home shelf auto-advance: where the next step lands', () => {
  it('moves one card forward from a card edge', () => {
    expect(nextShelfScrollLeft({ scrollLeft: 0, step: STEP })).toBe(STEP);
    expect(nextShelfScrollLeft({ scrollLeft: 3 * STEP, step: STEP })).toBe(4 * STEP);
  });

  it('counts a rest a hair either side of an edge as that edge', () => {
    expect(nextShelfScrollLeft({ scrollLeft: 3 * STEP - 0.4, step: STEP })).toBe(4 * STEP);
    expect(nextShelfScrollLeft({ scrollLeft: 3 * STEP + 0.4, step: STEP })).toBe(4 * STEP);
  });

  it('goes on to the next edge from a rest between two, such as the end of the track', () => {
    expect(nextShelfScrollLeft({ scrollLeft: 3 * STEP + 117, step: STEP })).toBe(4 * STEP);
  });

  it('only ever moves forward', () => {
    for (let scrollLeft = 0; scrollLeft < 6 * STEP; scrollLeft += 7) {
      expect(nextShelfScrollLeft({ scrollLeft, step: STEP })).toBeGreaterThan(scrollLeft);
    }
  });

  it('stays put when no card has been laid out to measure', () => {
    expect(nextShelfScrollLeft({ scrollLeft: 440, step: 0 })).toBe(440);
  });
});

/** Everything allowing the row to step; each test turns one gate off. */
const RUNNING: ShelfAutoAdvanceConditions = {
  reducedMotion: false,
  onScreen: true,
  pageVisible: true,
  pointerWithin: false,
  setCoversRow: true,
};

describe('home shelf auto-advance: when the row steps', () => {
  it('steps once it is on screen with nobody touching it', () => {
    expect(shelfAutoAdvanceRuns(RUNNING)).toBe(true);
  });

  it('never steps under Reduce Motion', () => {
    expect(shelfAutoAdvanceRuns({ ...RUNNING, reducedMotion: true })).toBe(false);
  });

  it('pauses while the shelf is off screen', () => {
    expect(shelfAutoAdvanceRuns({ ...RUNNING, onScreen: false })).toBe(false);
  });

  it('pauses while the tab is in the background', () => {
    expect(shelfAutoAdvanceRuns({ ...RUNNING, pageVisible: false })).toBe(false);
  });

  it('pauses while a pointer or the focus is inside the row', () => {
    expect(shelfAutoAdvanceRuns({ ...RUNNING, pointerWithin: true })).toBe(false);
  });

  it('picks up again once the pointer leaves: the loop never ends', () => {
    // Owner, 2026-11-28: "we dont need the loop to stop once its touched".
    // Every gate but Reduce Motion is a passing condition, so a row somebody
    // has hovered, scrolled or clicked is stepping again a moment later.
    expect(shelfAutoAdvanceRuns({ ...RUNNING, pointerWithin: true })).toBe(false);
    expect(shelfAutoAdvanceRuns({ ...RUNNING, pointerWithin: false })).toBe(true);
  });

  it('holds still where one drawing of the lineup is narrower than the row', () => {
    // Both halves of the same condition: a lineup that short fits on screen,
    // so there is nothing to step to — and the ring draws it a second time
    // only when it is wider, since two drawings would show side by side.
    expect(shelfAutoAdvanceRuns({ ...RUNNING, setCoversRow: false })).toBe(false);
  });

  it('is cancelled only by Reduce Motion', () => {
    const gates = ['onScreen', 'pageVisible', 'setCoversRow'] as const;
    for (const gate of gates) {
      expect(shelfAutoAdvanceRuns({ ...RUNNING, [gate]: false })).toBe(false);
      expect(shelfAutoAdvanceRuns({ ...RUNNING, [gate]: true })).toBe(true);
    }
    expect(shelfAutoAdvanceRuns({ ...RUNNING, reducedMotion: true })).toBe(false);
  });
});
