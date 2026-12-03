import { describe, expect, it } from 'vitest';

import { anchoredMenuTop } from '@/components/useAnchoredMenu';

/**
 * Where a menu portaled to the body opens: under its trigger, unless it would run
 * off the bottom of the window. It is fixed and closes at any scroll, so a choice
 * below the fold could not be reached at all: the visibility menu's third choice
 * on a card low in a 720px window (2026-12-02).
 */
describe('anchoredMenuTop', () => {
  const GAP = 8;
  const window720 = 720;

  it('opens under its trigger where it fits', () => {
    expect(anchoredMenuTop({ triggerTop: 100, triggerBottom: 136, menuHeight: 200, viewportHeight: window720 }))
      .toBe(136 + GAP);
  });

  it('opens above its trigger where it would run off the bottom', () => {
    // The Post Library's card in the E2E run: trigger at 592 to 628, a menu of three choices.
    expect(anchoredMenuTop({ triggerTop: 592, triggerBottom: 628, menuHeight: 230, viewportHeight: window720 }))
      .toBe(592 - GAP - 230);
  });

  it('keeps its last choice in the window where it fits on neither side', () => {
    const top = anchoredMenuTop({ triggerTop: 300, triggerBottom: 336, menuHeight: 400, viewportHeight: window720 });
    expect(top).toBe(window720 - GAP - 400);
    expect(top + 400).toBeLessThanOrEqual(window720 - GAP);
  });

  it('never starts above the window, in one too short for it', () => {
    expect(anchoredMenuTop({ triggerTop: 200, triggerBottom: 236, menuHeight: 500, viewportHeight: 400 })).toBe(GAP);
  });

  it('stays under its trigger while its height is not known yet', () => {
    expect(anchoredMenuTop({ triggerTop: 592, triggerBottom: 628, menuHeight: 0, viewportHeight: window720 }))
      .toBe(628 + GAP);
  });
});
