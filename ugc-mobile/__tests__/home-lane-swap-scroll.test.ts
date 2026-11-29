import { describe, expect, it } from 'vitest';

import {
  homeLaneSwapRestoreOffset,
  homeLaneSwapScrollOffset,
} from '@/lib/home-lane-swap-scroll';

/** The filter row sits this far down Home's content on a phone. */
const CHIPS_TOP = 420;

describe('homeLaneSwapScrollOffset', () => {
  it('keeps the exact view of a reader who had scrolled a little', () => {
    // Scrolled past the top bar but not yet to the filters: the swap must not
    // move anything at all.
    expect(homeLaneSwapScrollOffset({ offset: 160, chipsTop: CHIPS_TOP })).toBe(160);
  });

  it('rests the filter row at the top for a reader who had scrolled far', () => {
    expect(homeLaneSwapScrollOffset({ offset: 5200, chipsTop: CHIPS_TOP })).toBe(CHIPS_TOP);
  });

  it('leaves a reader already at the top at the top', () => {
    expect(homeLaneSwapScrollOffset({ offset: 0, chipsTop: CHIPS_TOP })).toBe(0);
  });

  it('never scrolls the new lane deeper than the filter row', () => {
    for (const offset of [421, 900, 10_000]) {
      expect(homeLaneSwapScrollOffset({ offset, chipsTop: CHIPS_TOP })).toBe(CHIPS_TOP);
    }
  });

  it('has no opinion before the row has been measured', () => {
    expect(homeLaneSwapScrollOffset({ offset: 800, chipsTop: 0 })).toBe(0);
    expect(homeLaneSwapScrollOffset({ offset: 800, chipsTop: Number.NaN })).toBe(0);
    expect(homeLaneSwapScrollOffset({ offset: Number.NaN, chipsTop: CHIPS_TOP })).toBe(0);
  });

  it('never answers with a negative offset', () => {
    expect(homeLaneSwapScrollOffset({ offset: -40, chipsTop: CHIPS_TOP })).toBe(0);
  });
});

describe('homeLaneSwapRestoreOffset', () => {
  const viewportHeight = 874;

  it('waits while the new lane is still a skeleton', () => {
    // A first-load skeleton is shorter than the window: restoring here would
    // land short and spend the swap's one restore.
    expect(homeLaneSwapRestoreOffset({
      target: CHIPS_TOP, contentHeight: 600, viewportHeight, laneSettled: false,
    })).toBeNull();
  });

  it('restores once the content can hold the target', () => {
    expect(homeLaneSwapRestoreOffset({
      target: CHIPS_TOP, contentHeight: 4000, viewportHeight, laneSettled: false,
    })).toBe(CHIPS_TOP);
  });

  it('settles for the end of a lane that finished loading shorter', () => {
    // Three posts: there is no deeper place to stand, so stand at the end.
    expect(homeLaneSwapRestoreOffset({
      target: CHIPS_TOP, contentHeight: 1000, viewportHeight, laneSettled: true,
    })).toBe(126);
  });

  it('honours the target the moment it becomes reachable, within a pixel', () => {
    // contentHeight - viewportHeight === target - 1: fractional heights must
    // not cost the restore.
    expect(homeLaneSwapRestoreOffset({
      target: CHIPS_TOP, contentHeight: viewportHeight + CHIPS_TOP - 1, viewportHeight, laneSettled: false,
    })).toBe(CHIPS_TOP);
  });

  it('does nothing when the swap asked for the top', () => {
    expect(homeLaneSwapRestoreOffset({
      target: 0, contentHeight: 4000, viewportHeight, laneSettled: true,
    })).toBeNull();
    expect(homeLaneSwapRestoreOffset({
      target: null, contentHeight: 4000, viewportHeight, laneSettled: true,
    })).toBeNull();
  });

  it('waits while the window has no size yet', () => {
    expect(homeLaneSwapRestoreOffset({
      target: CHIPS_TOP, contentHeight: 4000, viewportHeight: 0, laneSettled: true,
    })).toBeNull();
  });
});
