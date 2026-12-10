import { describe, expect, it } from 'vitest';

import { nextShelfScrollX } from '@/lib/home-shelf-auto-advance';
import {
  HOME_SHELF_RING_ROUNDS,
  homeShelfRing,
  homeShelfRingReadable,
  homeShelfRingRepaint,
  homeShelfRingTurn,
  type HomeShelfRingCard,
} from '@/lib/home-shelf-ring';

/**
 * The "Make this" row drawn as a ring (`ugc-mobile/lib/home-shelf-ring.ts`):
 * owner, 2026-11-29, "the paper boat video wont play before reaching the first
 * spot". The row's copies drew posters only; the ring has no copies, and a
 * card on screen is never swapped or moved.
 */

/** A 390pt phone: 149pt cards, a 12pt gap, 18pt of padding at either end. */
const GEOMETRY = { viewportWidth: 390, cardWidth: 149, gap: 12, leading: 18 };
const STEP = GEOMETRY.cardWidth + GEOMETRY.gap;
/** The signed-out shelf: three creations and the tools tile. */
const SLOTS = 4;
const CARDS = SLOTS * HOME_SHELF_RING_ROUNDS;
/** 36 + 8 × 149 + 7 × 12 = 1312 wide, in a 390pt view. */
const END = GEOMETRY.leading * 2 + CARDS * GEOMETRY.cardWidth + (CARDS - 1) * GEOMETRY.gap - GEOMETRY.viewportWidth;

const keyOf = (card: HomeShelfRingCard) => `${card.slot}:${card.round}:${card.laps}`;
const ring = (turns: number) => homeShelfRing({ slots: SLOTS, rounds: HOME_SHELF_RING_ROUNDS, turns });
const turnAt = (scrollX: number, cardCount = CARDS) => homeShelfRingTurn({ ...GEOMETRY, cardCount, scrollX });
/** The first card wholly in view at `scrollX`: the one in the first place. */
const firstPlace = (scrollX: number) => Math.ceil((scrollX - GEOMETRY.leading - 1) / STEP);

describe('home shelf ring: the cards as drawn', () => {
  it('draws the lineup twice, in order, before anything has turned', () => {
    expect(ring(0)).toEqual([
      ...[0, 1, 2, 3].map((slot) => ({ slot, round: 0, laps: 0 })),
      ...[0, 1, 2, 3].map((slot) => ({ slot, round: 1, laps: 0 })),
    ]);
  });

  it('takes a turned card off the front and draws it again at the end, as a new card', () => {
    const before = ring(0);
    const after = ring(1);
    expect(after.slice(0, CARDS - 1)).toEqual(before.slice(1));
    expect(after[CARDS - 1]).toEqual({ slot: 0, round: 0, laps: 1 });
    expect(keyOf(after[CARDS - 1])).not.toBe(keyOf(before[0]));
  });

  it('leaves every card that stays drawn exactly as it was, however many turn at once', () => {
    for (let turns = 0; turns < CARDS * 3; turns++) {
      for (let cards = 1; cards <= 3; cards++) {
        expect(ring(turns + cards).slice(0, CARDS - cards)).toEqual(ring(turns).slice(cards));
      }
    }
  });

  it('comes round to the lineup in order again after a whole lap, every card on its next lap', () => {
    expect(ring(CARDS).map(({ slot, round }) => ({ slot, round }))).toEqual(
      ring(0).map(({ slot, round }) => ({ slot, round })),
    );
    expect(ring(CARDS).every((card) => card.laps === 1)).toBe(true);
  });

  it('never draws two cards under one key, and always holds each card of the lineup once per drawing', () => {
    for (let turns = 0; turns < CARDS * 3; turns++) {
      const cards = ring(turns);
      expect(new Set(cards.map(keyOf)).size).toBe(CARDS);
      for (let round = 0; round < HOME_SHELF_RING_ROUNDS; round++) {
        expect(cards.filter((card) => card.round === round).map((card) => card.slot).sort()).toEqual([0, 1, 2, 3]);
      }
    }
  });

  it('draws nothing for nothing', () => {
    expect(homeShelfRing({ slots: 0, rounds: 2, turns: 3 })).toEqual([]);
    expect(homeShelfRing({ slots: 4, rounds: 0, turns: 0 })).toEqual([]);
  });
});

describe('home shelf ring: when it turns', () => {
  it('leaves the row alone at or before the middle of its track', () => {
    // 922 of track: stops 0 to 5, and the middle is the third.
    expect(END).toBe(922);
    for (const stop of [0, 1, 2, 3]) expect(turnAt(stop * STEP)).toEqual({ cards: 0, scrollX: stop * STEP });
  });

  it('turns as many cards as the row rests stops past the middle, back to the same picture there', () => {
    expect(turnAt(4 * STEP)).toEqual({ cards: 1, scrollX: 3 * STEP });
    expect(turnAt(5 * STEP)).toEqual({ cards: 2, scrollX: 3 * STEP });
  });

  it('turns from the end of the track, which is no card edge, and keeps the offset off the grid', () => {
    // A fling to the end rests 117pt past the fifth stop.
    expect(turnAt(END)).toEqual({ cards: 2, scrollX: END - 2 * STEP });
    // And the next step lands on a card's edge again.
    expect(nextShelfScrollX({ scrollX: END - 2 * STEP, step: STEP })).toBe(4 * STEP);
  });

  it('reads a rest a hair short of a stop, which Android leaves, as that stop', () => {
    expect(turnAt(4 * STEP - 0.4)).toEqual({ cards: 1, scrollX: 4 * STEP - 0.4 - STEP });
  });

  it('reads a rest the row can no longer have as its end', () => {
    expect(turnAt(5000)).toEqual({ cards: 2, scrollX: END - 2 * STEP });
  });

  it('never turns a card still partly on screen, so the sliver at the left margin stays drawn', () => {
    // Every rest the row can have, a point apart. The scroll view holds the
    // first card still partly in view where it is; a turned card is always
    // wholly behind the left edge, so that card is never one taken away.
    for (let scrollX = 0; scrollX <= END; scrollX += 1) {
      const turn = turnAt(scrollX);
      for (let index = 0; index < turn.cards; index++) {
        const rightEdge = GEOMETRY.leading + index * STEP + GEOMETRY.cardWidth;
        expect(rightEdge, `card ${index} at ${scrollX}`).toBeLessThanOrEqual(scrollX - 1);
      }
      // And the row's leading padding never comes back into view by a turn.
      if (turn.cards > 0) expect(turn.scrollX).toBeGreaterThanOrEqual(STEP);
    }
  });

  it('cannot turn a four-card lineup drawn once, which is why the ring draws it twice', () => {
    // Drawn once, the row's only stops are 0 and 1, and at its end the first
    // card is still the sliver at the left margin.
    const end = GEOMETRY.leading * 2 + SLOTS * GEOMETRY.cardWidth + (SLOTS - 1) * GEOMETRY.gap - GEOMETRY.viewportWidth;
    expect(turnAt(end, SLOTS).cards).toBe(0);
  });

  it('stays put before the row has been measured', () => {
    expect(homeShelfRingTurn({ ...GEOMETRY, viewportWidth: 0, cardCount: CARDS, scrollX: 4 * STEP }).cards).toBe(0);
    expect(homeShelfRingTurn({ ...GEOMETRY, cardWidth: 0, cardCount: CARDS, scrollX: 4 * STEP }).cards).toBe(0);
  });
});

describe('home shelf ring: the cycle it makes', () => {
  it('steps forward for ever, through the lineup in order, and the card in the second place goes on into the first', () => {
    let turns = 0;
    let scrollX = 0;
    const firstPlaces: number[] = [];
    for (let i = 0; i < SLOTS * 6; i++) {
      const before = ring(turns);
      firstPlaces.push(before[firstPlace(scrollX)].slot);
      const second = keyOf(before[firstPlace(scrollX) + 1]);

      // The auto-advance's step: one card on, never past the end of the track.
      const next = nextShelfScrollX({ scrollX, step: STEP });
      expect(next - scrollX).toBe(STEP);
      expect(next).toBeLessThanOrEqual(END);

      // The row rests there, and the ring turns if it is past the middle.
      const turn = turnAt(next);
      turns += turn.cards;
      scrollX = turn.scrollX;

      // The same card — the same key, so the same mounted card and the same
      // player — is now in the first place.
      expect(keyOf(ring(turns)[firstPlace(scrollX)])).toBe(second);
    }
    expect(firstPlaces).toEqual(Array.from({ length: SLOTS * 6 }, (_, i) => i % SLOTS));
  });
});

describe('home shelf ring: the repaint that lands a turn in one frame (Android)', () => {
  const alphaOf = (colour: string) => Number(/rgba\(\d+, \d+, \d+, ([\d.]+)\)/.exec(colour)?.[1]);

  it('is fully transparent, whatever the turn', () => {
    for (let turns = 0; turns < 600; turns++) expect(alphaOf(homeShelfRingRepaint(turns))).toBe(0);
  });

  it('is a new value after every turn, however many cards turned at once', () => {
    // A rest can turn several cards at once (a fling to the end of the
    // track), never as many as the ring holds; any change of value redraws the
    // scroll view in the frame the turn lands in.
    for (let turns = 0; turns < 600; turns++) {
      for (let cards = 1; cards <= CARDS; cards++) {
        expect(homeShelfRingRepaint(turns + cards)).not.toBe(homeShelfRingRepaint(turns));
      }
    }
  });

  it('is plain transparent before any turn, so the row draws no background until it needs one', () => {
    expect(homeShelfRingRepaint(0)).toBe('rgba(0, 0, 0, 0)');
  });
});

describe('home shelf ring: which copy of a card assistive technology reads', () => {
  const readableAt = (turns: number, scrollX: number) => homeShelfRingReadable({ ...GEOMETRY, cards: ring(turns), scrollX });

  it('reads the first drawing before the row has been measured', () => {
    const flags = homeShelfRingReadable({ ...GEOMETRY, viewportWidth: 0, cards: ring(0), scrollX: 0 });
    expect(flags).toEqual([true, true, true, true, false, false, false, false]);
  });

  it('reads every card of the lineup exactly once, and every card mostly on screen, at every rest of the cycle', () => {
    let turns = 0;
    let scrollX = 0;
    for (let i = 0; i < SLOTS * 6; i++) {
      const cards = ring(turns);
      const flags = readableAt(turns, scrollX);
      for (let slot = 0; slot < SLOTS; slot++) {
        expect(cards.filter((card, index) => card.slot === slot && flags[index])).toHaveLength(1);
      }
      cards.forEach((_, index) => {
        const left = GEOMETRY.leading + index * STEP - scrollX;
        const shown = Math.min(left + GEOMETRY.cardWidth, GEOMETRY.viewportWidth) - Math.max(left, 0);
        if (shown >= GEOMETRY.cardWidth / 2) expect(flags[index], `card ${index} at ${scrollX}`).toBe(true);
      });
      const turn = turnAt(nextShelfScrollX({ scrollX, step: STEP }));
      turns += turn.cards;
      scrollX = turn.scrollX;
    }
  });
});

describe('home shelf ring: a wide window, where the gutter holds the row in (`keepsToColumn`)', () => {
  // Home's 430pt column less its two 18pt gutters: cards of 166, a step of
  // 178, and no padding inside the row, which starts on the title's edge.
  const WIDE = { viewportWidth: 394, cardWidth: 166, gap: 12, leading: 0 };
  const WIDE_STEP = WIDE.cardWidth + WIDE.gap;
  /** 8 × 166 + 7 × 12 = 1412 wide, in a 394pt view. */
  const WIDE_END = CARDS * WIDE.cardWidth + (CARDS - 1) * WIDE.gap - WIDE.viewportWidth;
  const wideTurnAt = (scrollX: number) => homeShelfRingTurn({ ...WIDE, cardCount: CARDS, scrollX });

  it('turns past the middle of its track, as a phone\'s row does', () => {
    expect(WIDE_END).toBe(1018);
    for (const stop of [0, 1, 2, 3]) expect(wideTurnAt(stop * WIDE_STEP)).toEqual({ cards: 0, scrollX: stop * WIDE_STEP });
    expect(wideTurnAt(4 * WIDE_STEP)).toEqual({ cards: 1, scrollX: 3 * WIDE_STEP });
    expect(wideTurnAt(5 * WIDE_STEP)).toEqual({ cards: 2, scrollX: 3 * WIDE_STEP });
  });

  it("never turns a card still partly on screen, counted from the row's own edge", () => {
    for (let scrollX = 0; scrollX <= WIDE_END; scrollX += 1) {
      const turn = wideTurnAt(scrollX);
      for (let index = 0; index < turn.cards; index++) {
        const rightEdge = index * WIDE_STEP + WIDE.cardWidth;
        expect(rightEdge, `card ${index} at ${scrollX}`).toBeLessThanOrEqual(scrollX - 1);
      }
      if (turn.cards > 0) expect(turn.scrollX).toBeGreaterThanOrEqual(WIDE_STEP);
    }
  });

  it('reads every card of the lineup once, and every card mostly on screen, at every rest of the cycle', () => {
    let turns = 0;
    let scrollX = 0;
    for (let i = 0; i < SLOTS * 6; i++) {
      const cards = ring(turns);
      const flags = homeShelfRingReadable({ ...WIDE, cards, scrollX });
      for (let slot = 0; slot < SLOTS; slot++) {
        expect(cards.filter((card, index) => card.slot === slot && flags[index])).toHaveLength(1);
      }
      cards.forEach((_, index) => {
        const left = index * WIDE_STEP - scrollX;
        const shown = Math.min(left + WIDE.cardWidth, WIDE.viewportWidth) - Math.max(left, 0);
        if (shown >= WIDE.cardWidth / 2) expect(flags[index], `card ${index} at ${scrollX}`).toBe(true);
      });
      const turn = wideTurnAt(nextShelfScrollX({ scrollX, step: WIDE_STEP }));
      turns += turn.cards;
      scrollX = turn.scrollX;
    }
  });
});
