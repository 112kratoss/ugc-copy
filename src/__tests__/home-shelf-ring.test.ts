import { describe, expect, it } from 'vitest';

import { nextShelfScrollLeft } from '@/lib/home-shelf-auto-advance';
import {
  HOME_SHELF_RING_ROUNDS,
  homeShelfRing,
  homeShelfRingReadable,
  homeShelfRingTurn,
  homeShelfRingTurnBack,
  type HomeShelfRingCard,
} from '@/lib/home-shelf-ring';

/**
 * The web "Make this" row drawn as a ring (`src/lib/home-shelf-ring.ts`):
 * owner, 2026-11-29, "do the same fix on the web shelf", after the app's
 * #972. The row's copies carried no clip; the ring has no copies, and a card
 * on screen is never swapped or moved.
 */

/** A phone: 10rem cards, a 0.625rem gap, the track bleeding to the screen with 1rem of padding. */
const PHONE = { clientWidth: 390, cardWidth: 160, step: 170, leading: 16 };
/** A laptop: three cards and a sliver across a 720px column, 0.25rem of padding. */
const LAPTOP = { clientWidth: 720, cardWidth: 210, step: 220, leading: 4 };
/** Three creations and the tools tile. */
const SLOTS = 4;
const CARDS = SLOTS * HOME_SHELF_RING_ROUNDS;

const keyOf = (card: HomeShelfRingCard) => `${card.slot}:${card.round}:${card.laps}`;
const ring = (turns: number) => homeShelfRing({ slots: SLOTS, rounds: HOME_SHELF_RING_ROUNDS, turns });
const endOf = (g: typeof PHONE) => g.leading * 2 + CARDS * g.cardWidth + (CARDS - 1) * (g.step - g.cardWidth) - g.clientWidth;
const turnAt = (g: typeof PHONE, scrollLeft: number) => homeShelfRingTurn({ ...g, cardCount: CARDS, scrollLeft });
/** The first card wholly in view: the one the row is snapped to. */
const firstPlace = (g: typeof PHONE, scrollLeft: number) => Math.ceil((scrollLeft - g.leading) / g.step);

describe('web shelf ring: the cards as drawn', () => {
  it('draws the lineup three times, in order, before anything has turned', () => {
    expect(ring(0).map(keyOf)).toEqual([
      '0:0:0', '1:0:0', '2:0:0', '3:0:0', '0:1:0', '1:1:0', '2:1:0', '3:1:0', '0:2:0', '1:2:0', '2:2:0', '3:2:0',
    ]);
  });

  it('turns the other way too: the last card drawn again at the front, as a new card', () => {
    expect(ring(-1).slice(1)).toEqual(ring(0).slice(0, CARDS - 1));
    expect(keyOf(ring(-1)[0])).toBe('3:2:-1');
  });

  it('takes a turned card off the front and draws it again at the end, as a new card', () => {
    expect(ring(1).slice(0, CARDS - 1)).toEqual(ring(0).slice(1));
    expect(keyOf(ring(1)[CARDS - 1])).toBe('0:0:1');
  });

  it('leaves every card that stays drawn exactly as it was, however many turn at once', () => {
    for (let turns = 0; turns < CARDS * 3; turns++) {
      for (let cards = 1; cards <= 3; cards++) {
        expect(ring(turns + cards).slice(0, CARDS - cards)).toEqual(ring(turns).slice(cards));
      }
    }
  });

  it('never draws two cards under one key, turned either way', () => {
    for (let turns = -CARDS * 3; turns < CARDS * 3; turns++) expect(new Set(ring(turns).map(keyOf)).size).toBe(CARDS);
  });

  it('leaves every card that stays drawn exactly as it was when turned back', () => {
    for (let turns = -CARDS * 2; turns < CARDS * 2; turns++) {
      for (let cards = 1; cards <= 3; cards++) {
        expect(ring(turns - cards).slice(cards)).toEqual(ring(turns).slice(0, CARDS - cards));
      }
    }
  });
});

describe('web shelf ring: when it turns', () => {
  for (const [name, g] of [['a phone', PHONE], ['a laptop', LAPTOP]] as const) {
    it(`never turns a card still partly on screen, on ${name}, at any rest`, () => {
      for (let scrollLeft = 0; scrollLeft <= endOf(g); scrollLeft += 1) {
        const turn = turnAt(g, scrollLeft);
        for (let index = 0; index < turn.cards; index++) {
          expect(g.leading + index * g.step + g.cardWidth, `card ${index} at ${scrollLeft}`).toBeLessThanOrEqual(scrollLeft - 1);
        }
      }
    });

    it(`turns back to the middle of the track from past it, on ${name}`, () => {
      const lastStop = Math.floor((endOf(g) + 1) / g.step);
      const middle = Math.ceil(lastStop / 2);
      expect(turnAt(g, middle * g.step).cards).toBe(0);
      expect(turnAt(g, (middle + 1) * g.step)).toEqual({ cards: 1, scrollLeft: middle * g.step });
    });
  }

  for (const [name, g] of [['a phone', PHONE], ['a laptop', LAPTOP]] as const) {
    it(`turns back at the start only cards wholly past the right edge, and leaves a press room, on ${name}`, () => {
      const room = g.clientWidth * 0.9;
      for (let scrollLeft = 0; scrollLeft < room; scrollLeft += 1) {
        const back = homeShelfRingTurnBack({ ...g, cardCount: CARDS, scrollLeft, room });
        for (let index = CARDS - back.cards; index < CARDS; index++) {
          expect(g.leading + index * g.step, `card ${index} at ${scrollLeft}`).toBeGreaterThanOrEqual(scrollLeft + g.clientWidth + 1);
        }
        expect(back.scrollLeft).toBeGreaterThanOrEqual(room);
        expect(back.scrollLeft - scrollLeft).toBe(back.cards * g.step);
      }
      expect(homeShelfRingTurnBack({ ...g, cardCount: CARDS, scrollLeft: room, room }).cards).toBe(0);
    });
  }

  it('reads a rest the row can no longer have as its end', () => {
    expect(turnAt(PHONE, 99_999)).toEqual(turnAt(PHONE, endOf(PHONE)));
  });

  it('stays put before the row has been measured', () => {
    expect(homeShelfRingTurn({ ...PHONE, clientWidth: 0, cardCount: CARDS, scrollLeft: 680 }).cards).toBe(0);
  });
});

describe('web shelf ring: the cycle it makes', () => {
  for (const [name, g] of [['a phone', PHONE], ['a laptop', LAPTOP]] as const) {
    it(`steps forward for ever on ${name}, and the card in the second place goes on into the first`, () => {
      let turns = 0;
      let scrollLeft = 0;
      const firstPlaces: number[] = [];
      for (let i = 0; i < SLOTS * 6; i++) {
        const before = ring(turns);
        firstPlaces.push(before[firstPlace(g, scrollLeft)].slot);
        const second = keyOf(before[firstPlace(g, scrollLeft) + 1]);
        const next = nextShelfScrollLeft({ scrollLeft, step: g.step });
        expect(next - scrollLeft).toBe(g.step);
        expect(next).toBeLessThanOrEqual(endOf(g));
        const turn = turnAt(g, next);
        turns += turn.cards;
        scrollLeft = turn.scrollLeft;
        expect(keyOf(ring(turns)[firstPlace(g, scrollLeft)])).toBe(second);
      }
      expect(firstPlaces).toEqual(Array.from({ length: SLOTS * 6 }, (_, i) => i % SLOTS));
    });
  }
});

describe('web shelf ring: which copy the keyboard and assistive technology reach', () => {
  it('reaches every card of the lineup once, and every card mostly on screen, at every rest of the cycle', () => {
    let turns = 0;
    let scrollLeft = 0;
    for (let i = 0; i < SLOTS * 6; i++) {
      const cards = ring(turns);
      const flags = homeShelfRingReadable({ ...PHONE, cards, scrollLeft });
      for (let slot = 0; slot < SLOTS; slot++) {
        expect(cards.filter((card, index) => card.slot === slot && flags[index])).toHaveLength(1);
      }
      cards.forEach((_, index) => {
        const left = PHONE.leading + index * PHONE.step - scrollLeft;
        const shown = Math.min(left + PHONE.cardWidth, PHONE.clientWidth) - Math.max(left, 0);
        if (shown >= PHONE.cardWidth / 2) expect(flags[index], `card ${index} at ${scrollLeft}`).toBe(true);
      });
      const turn = turnAt(PHONE, nextShelfScrollLeft({ scrollLeft, step: PHONE.step }));
      turns += turn.cards;
      scrollLeft = turn.scrollLeft;
    }
  });
});
