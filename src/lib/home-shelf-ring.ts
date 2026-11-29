/**
 * The "Make this" shelf is drawn as a ring, so it can go on stepping forward
 * for ever with every card on it a real one (owner, 2026-11-29: "do the same
 * fix on the web shelf", after the app's #972).
 *
 * Why a ring. The row cycles (`home-shelf-auto-advance.ts`): after the last
 * card comes the first again, moving the same way. It first did that by
 * drawing its cards twice and, once it had stepped a whole set along, taking
 * itself back by that width unseen (#967). The second set could only be
 * scenery: a card there carried no clip, since the fold would have taken a
 * playing one away. So a clip coming round again sat on its poster until the
 * fold put the real card under it, and then started from its first frame.
 *
 * The ring draws the lineup twice too, but every card is a full card, and the
 * row never jumps. Once it settles past the middle of its track, the cards that
 * have gone wholly off its left edge are taken off the front and drawn again at
 * the end, and the row's offset goes back by as many steps in the same task,
 * before the browser paints: nothing on screen moves, and a clip playing on
 * screen goes on playing. React keeps every card's element for as long as its
 * key stays, so only the cards that moved are removed and added.
 *
 * The app keeps its own copy of this rule (`ugc-mobile/lib/home-shelf-ring.ts`)
 * — the ring is the same, the geometry is each platform's own.
 */

/**
 * How many times the lineup is drawn once the row cycles. Three on the web, two
 * in the app: an arrow press moves the row nine tenths of its width, three cards
 * on a laptop, and from the middle stop of a twice-drawn lineup that reached the
 * end of the track, which is no card's edge (see `homeShelfRingTurn`). Three
 * leave room for a press either way from the middle.
 */
export const HOME_SHELF_RING_ROUNDS = 3;

/** A pixel of slack, for fractional card widths and a rest a hair off an edge. */
const SLACK = 1;

export interface HomeShelfRingCard {
  /** The card's place in the lineup: an index into its items, or their count for the tools tile. */
  slot: number;
  /** Which drawing of the lineup it belongs to, from 0. */
  round: number;
  /**
   * How many times round the ring it has been taken, forward past the end or
   * back past the start: part of its key, so each move is a new card.
   */
  laps: number;
}

/**
 * The cards in the order the row draws them, once `turns` cards in all have
 * been taken off the front and drawn again at the end — or, below zero, taken
 * off the end and drawn again at the front (the back arrow at the start of the
 * row). Card `place` is the ring's card number `turns + place`, counted for
 * ever in both directions: its place in one round of the ring is that number
 * round the ring, and how many times round it has gone is the number of whole
 * rings in it.
 */
export function homeShelfRing({ slots, rounds, turns }: {
  slots: number;
  rounds: number;
  turns: number;
}): HomeShelfRingCard[] {
  const lineup = Math.max(0, Math.floor(slots));
  const size = lineup * Math.max(0, Math.floor(rounds));
  if (size === 0) return [];
  const turned = Math.floor(turns);
  return Array.from({ length: size }, (_, place) => {
    const number = turned + place;
    const origin = ((number % size) + size) % size;
    return {
      slot: origin % lineup,
      round: Math.floor(origin / lineup),
      laps: Math.floor(number / size),
    };
  });
}

export interface HomeShelfRingGeometry {
  /** How wide the row shows. */
  clientWidth: number;
  /** How many cards the row draws. */
  cardCount: number;
  cardWidth: number;
  /** One card plus the gap after it. */
  step: number;
  /** Where the first card starts in the row's scrolled content: its leading padding. */
  leading: number;
}

/**
 * What to turn, now that the row has settled at `scrollLeft`.
 *
 * Nothing while it rests at or before the middle stop of its track. Past it,
 * as many cards as it is stops past, which puts it back on the middle stop with
 * as much track ahead as behind. Only cards wholly past the left edge, with a
 * pixel to spare, are ever turned, so nothing on screen is taken away.
 *
 * From the end of the track the same picture is not on a card's edge (the end
 * is wherever the last card meets the right side), and a scroll-snapping row
 * set there snaps to the nearest edge: the row would jump. The component
 * suspends snapping for that turn and then settles the row forward onto the
 * next edge.
 */
export function homeShelfRingTurn({ scrollLeft, clientWidth, cardCount, cardWidth, step, leading }:
  HomeShelfRingGeometry & { scrollLeft: number }): { cards: number; scrollLeft: number } {
  const unturned = { cards: 0, scrollLeft };
  if (!(cardWidth > 0) || !(step > 0) || !(clientWidth > 0) || !(cardCount > 0)) return unturned;
  const gap = step - cardWidth;
  const contentWidth = leading * 2 + cardCount * cardWidth + (cardCount - 1) * gap;
  const end = Math.max(0, contentWidth - clientWidth);
  const at = Math.min(Math.max(scrollLeft, 0), end);
  const middle = Math.ceil(Math.floor((end + SLACK) / step) / 2);
  const stop = Math.floor((at + SLACK) / step);
  if (stop <= middle) return unturned;
  // The cards whose right edge is behind the left edge of the view.
  const goneLeft = Math.floor((at - SLACK - leading - cardWidth) / step) + 1;
  const cards = Math.max(0, Math.min(stop - middle, goneLeft));
  return cards === 0 ? unturned : { cards, scrollLeft: at - cards * step };
}

/**
 * What to turn the other way when the back arrow is pressed at the start of
 * the row, where there is less than `room` (the press's distance) behind it:
 * cards off the end drawn again at the front, and the offset forward by as many
 * steps, so the picture is the same and the press has somewhere to go. Only
 * cards wholly past the right edge, with a pixel to spare, are ever turned.
 */
export function homeShelfRingTurnBack({ scrollLeft, clientWidth, cardCount, cardWidth, step, leading, room }:
  HomeShelfRingGeometry & { scrollLeft: number; room: number }): { cards: number; scrollLeft: number } {
  const unturned = { cards: 0, scrollLeft };
  if (!(cardWidth > 0) || !(step > 0) || !(clientWidth > 0) || !(cardCount > 0)) return unturned;
  if (scrollLeft >= room) return unturned;
  const wanted = Math.ceil((room - scrollLeft) / step);
  // The first card whose left edge is past the right edge of the view.
  const firstGone = Math.ceil((scrollLeft + clientWidth + SLACK - leading) / step);
  const goneRight = Math.max(0, cardCount - firstGone);
  const cards = Math.max(0, Math.min(wanted, goneRight));
  return cards === 0 ? unturned : { cards, scrollLeft: scrollLeft + cards * step };
}

/**
 * Which of the ring's cards assistive technology and the keyboard reach: of
 * each card of the lineup, the one drawn nearest the middle of the view, so
 * every card on screen is reachable and each card is read once. Worked out
 * from where the row rests, never from the drawing a card belongs to: after a
 * lap of turns the cards on screen are often all the second drawing's.
 */
export function homeShelfRingReadable({ cards, scrollLeft, clientWidth, cardWidth, step, leading }: {
  cards: readonly Pick<HomeShelfRingCard, 'slot'>[];
  scrollLeft: number;
  clientWidth: number;
  cardWidth: number;
  step: number;
  leading: number;
}): boolean[] {
  const middle = scrollLeft + Math.max(0, clientWidth) / 2;
  const nearest = new Map<number, { index: number; distance: number }>();
  cards.forEach(({ slot }, index) => {
    const distance = Math.abs(leading + index * step + cardWidth / 2 - middle);
    const best = nearest.get(slot);
    if (!best || distance < best.distance) nearest.set(slot, { index, distance });
  });
  return cards.map(({ slot }, index) => nearest.get(slot)?.index === index);
}
