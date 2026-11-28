import { describe, expect, it } from 'vitest';

import {
  HOME_SHELF_AUTO_ADVANCE_MS,
  nextShelfScrollLeft,
  normalisedShelfScrollLeft,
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

/** A laptop row: 210px cards, a 10px gap, seven of them — six and the tools tile. */
const CARDS = 7;
const STEP = 220;
const SET_WIDTH = CARDS * STEP; // 1540
const TRACK = { setWidth: SET_WIDTH, step: STEP };

describe('home shelf auto-advance: the interval', () => {
  it('steps one card every four seconds', () => {
    expect(HOME_SHELF_AUTO_ADVANCE_MS).toBe(4000);
  });
});

describe('home shelf auto-advance: folding the copy onto the first set', () => {
  it('leaves a position inside the first set alone', () => {
    expect(normalisedShelfScrollLeft({ scrollLeft: 0, setWidth: SET_WIDTH })).toBe(0);
    expect(normalisedShelfScrollLeft({ scrollLeft: 1320, setWidth: SET_WIDTH })).toBe(1320);
  });

  it('folds the start of the copy back onto the start of the row', () => {
    expect(normalisedShelfScrollLeft({ scrollLeft: SET_WIDTH, setWidth: SET_WIDTH })).toBe(0);
  });

  it('folds a hair short of a set, which fractional card widths leave', () => {
    expect(normalisedShelfScrollLeft({ scrollLeft: SET_WIDTH - 0.4, setWidth: SET_WIDTH })).toBe(0);
  });

  it('takes off whole sets, so a fling deep into the copy folds in one go', () => {
    expect(normalisedShelfScrollLeft({ scrollLeft: SET_WIDTH + 300, setWidth: SET_WIDTH })).toBe(300);
    expect(normalisedShelfScrollLeft({ scrollLeft: SET_WIDTH * 2 + 120, setWidth: SET_WIDTH })).toBe(120);
  });

  it('leaves the track alone before it has been measured', () => {
    expect(normalisedShelfScrollLeft({ scrollLeft: 640, setWidth: 0 })).toBe(640);
  });
});

describe('home shelf auto-advance: where the next step lands', () => {
  it('moves one card forward from the start', () => {
    expect(nextShelfScrollLeft({ ...TRACK, scrollLeft: 0 })).toBe(STEP);
  });

  it('steps past the last card into the copy, still going forward', () => {
    // The last card of the set leads at 6 steps; the step after it goes on to
    // the copy's first card rather than rewinding to 0. That forward move is
    // the whole point: the row is never seen to go backwards.
    const lastCard = (CARDS - 1) * STEP;
    expect(nextShelfScrollLeft({ ...TRACK, scrollLeft: lastCard })).toBe(SET_WIDTH);
    expect(nextShelfScrollLeft({ ...TRACK, scrollLeft: lastCard })).toBeGreaterThan(lastCard);
  });

  it('counts from the folded position, so a fling into the copy cannot run away', () => {
    expect(nextShelfScrollLeft({ ...TRACK, scrollLeft: SET_WIDTH + 300 })).toBe(300 + STEP);
  });

  it('stays put when no card has been laid out to measure', () => {
    expect(nextShelfScrollLeft({ ...TRACK, step: 0, scrollLeft: 440 })).toBe(440);
  });

  it('cycles through every card in order, for ever, never moving backwards', () => {
    // Three times round, as the track and its scrollend handler run it: step,
    // then fold where it settles. The folded positions are what a viewer sees.
    let raw = 0;
    const seen: number[] = [normalisedShelfScrollLeft({ scrollLeft: raw, setWidth: SET_WIDTH })];
    for (let i = 0; i < CARDS * 3; i++) {
      const next = nextShelfScrollLeft({ ...TRACK, scrollLeft: raw });
      // Every step moves forward. A rewind would show as a smaller number here.
      expect(next).toBeGreaterThan(raw);
      raw = normalisedShelfScrollLeft({ scrollLeft: next, setWidth: SET_WIDTH });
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

  it('holds still where one set is narrower than the row', () => {
    // Both halves of the same condition: a set that short fits on screen, so
    // there is nothing to step to — and its copy could not cover the row at
    // the fold, so the cycle would show its own seam.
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
