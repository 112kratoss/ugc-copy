/**
 * Home's "Make this" row is drawn as a ring, so it can go on stepping forward
 * for ever with every card on it a real one.
 *
 * Why a ring. The row cycles (`home-shelf-auto-advance.ts`): after the last
 * card comes the first again, moving the same way. It first did that by
 * drawing its cards twice and, once it had stepped a whole set along, taking
 * itself back by that width unseen (#967). The second set could only be
 * scenery: a card there holding a playing slot would have lost its player at
 * that jump. So a clip coming round again sat on its poster until it reached
 * the first place, where the jump put the real card under it and the clip
 * started from its first frame (owner, 2026-11-29: "the paper boat video wont
 * play before reaching the first spot").
 *
 * The ring draws the lineup twice too, but every card is a full card, and the
 * row never jumps. Once it rests past the middle of its track, the cards that
 * have gone wholly off its left edge are taken off the front and drawn again
 * at the end, and the scroll view keeps everything still in view where it was
 * (`maintainVisibleContentPosition`: on both platforms it finds the first
 * child still partly in view before a commit and moves the offset by however
 * far that child moved, in the same frame). Nothing on screen is touched, so a
 * clip playing in the second place goes on playing into the first, and on
 * round.
 *
 * A card keeps its React key for as long as it stays drawn. That is what lets
 * React Native take off and append only the cards that moved: a card on screen
 * is never removed and inserted again, which on Android would take its video
 * surface away for a frame. A card drawn again at the end is a new card, with
 * a new key.
 *
 * The rule is pure and lives here; the row keeps one number, how many cards it
 * has turned so far.
 */

/**
 * How many times the lineup is drawn once the row cycles. Two leave room on
 * both sides of the middle for a step, a fling and a drag back, and keep the
 * sliver of a card at the left margin real: with the lineup drawn once, a
 * four-card shelf would have to take off the card still showing there.
 */
export const HOME_SHELF_RING_ROUNDS = 2;

/**
 * A point of slack: a card width Dynamic Type made fractional, and an offset
 * Android rounded to its pixels, land a hair either side of a card's edge.
 */
const SLACK = 1;

export interface HomeShelfRingCard {
  /**
   * The card's place in the lineup: an index into the shelf's items, or their
   * count for the Start from scratch tile.
   */
  slot: number;
  /** Which drawing of the lineup it belongs to, from 0. Its playback id carries it. */
  round: number;
  /**
   * How many times this card has been taken off the front and drawn again at
   * the end: part of its key, so each return is a new card.
   */
  laps: number;
}

/**
 * The cards in the order the row draws them, once `turns` cards in all have
 * been taken off the front and drawn again at the end. `slots` is the lineup
 * with its tile, and the ring holds `rounds` of it.
 */
export function homeShelfRing({ slots, rounds, turns }: {
  slots: number;
  rounds: number;
  turns: number;
}): HomeShelfRingCard[] {
  const lineup = Math.max(0, Math.floor(slots));
  const size = lineup * Math.max(0, Math.floor(rounds));
  if (size === 0) return [];
  const turned = Math.max(0, Math.floor(turns));
  return Array.from({ length: size }, (_, place) => {
    // Where this card stood before any turn. The j-th card ever turned is the
    // one that stood at j, counted round the ring, so this one has been round
    // once for every such j below `turned`.
    const origin = (turned + place) % size;
    return {
      slot: origin % lineup,
      round: Math.floor(origin / lineup),
      laps: origin < turned ? Math.floor((turned - 1 - origin) / size) + 1 : 0,
    };
  });
}

export interface HomeShelfRingRest {
  /** Where the row rests. */
  scrollX: number;
  /** How wide the row shows. */
  viewportWidth: number;
  /** How many cards the row draws. */
  cardCount: number;
  cardWidth: number;
  gap: number;
  /** The row's padding before its first card, and after its last. */
  leading: number;
}

export interface HomeShelfRingTurn {
  /** How many cards to take off the front and draw again at the end. */
  cards: number;
  /** Where the row rests once they have: the same picture, that many steps further back. */
  scrollX: number;
}

/**
 * What to turn, now that the row rests where it does.
 *
 * Nothing while it rests at or before the middle stop of its track. Past it,
 * as many cards as it is stops past, which puts it back on the middle stop
 * with as much track ahead as behind: room for the next step and a fling
 * forward, and cards behind it for a drag back. Only cards wholly past the
 * left edge, with a point to spare, are ever turned. The last card's sliver at
 * the left margin stays drawn, so that margin never empties, and it is the
 * child the scroll view holds still (the first one partly in view), so the
 * hold is never on a card being taken away.
 */
export function homeShelfRingTurn(rest: HomeShelfRingRest): HomeShelfRingTurn {
  const { viewportWidth, cardCount, cardWidth, gap, leading } = rest;
  const step = cardWidth + gap;
  const unturned = { cards: 0, scrollX: rest.scrollX };
  if (!(cardWidth > 0) || !(step > 0) || !(viewportWidth > 0) || !(cardCount > 0)) return unturned;

  const contentWidth = leading * 2 + cardCount * cardWidth + (cardCount - 1) * gap;
  const end = Math.max(0, contentWidth - viewportWidth);
  // A rest the row can no longer have is its end: the scroll view pulled it back.
  const scrollX = Math.min(Math.max(rest.scrollX, 0), end);
  const middle = Math.ceil(Math.floor((end + SLACK) / step) / 2);
  const stop = Math.floor((scrollX + SLACK) / step);
  if (stop <= middle) return unturned;

  // The cards whose right edge is behind the left edge of the view.
  const goneLeft = Math.floor((scrollX - SLACK - leading - cardWidth) / step) + 1;
  const cards = Math.max(0, Math.min(stop - middle, goneLeft));
  return cards === 0 ? unturned : { cards, scrollX: scrollX - cards * step };
}

/**
 * A colour nobody sees, different after every turn: the background the row's
 * scroll view is given, so that Android draws the turn in one frame.
 *
 * Android keeps a scroll view's offset in the scroll view's own drawing, and a
 * scroll view without scroll bars redraws itself for a new offset one frame
 * after the offset changed (`View.scrollTo` posts the redraw to the next frame
 * when `awakenScrollBars` has nothing to show). The cards it holds move in the
 * frame they are laid out in. So the frame a turn lands in showed the cards at
 * their new places through the old offset: the whole row one card along, for
 * one frame, at every turn (filmed on the Pixel 9a emulator, 2026-11-29). A
 * change to the scroll view's own background redraws it in that same frame,
 * after the offset has been moved. Fully transparent, so nothing is ever drawn
 * with it; the blue channel only makes each turn's value a new one.
 */
export function homeShelfRingRepaint(turns: number): string {
  return `rgba(0, 0, ${Math.max(0, Math.floor(turns)) % 256}, 0)`;
}

/**
 * Which of the ring's cards assistive technology reads: of each card of the
 * lineup, the one drawn nearest the middle of the view, so every card on
 * screen is readable and each card is read once. Which drawing that is changes
 * as the ring turns, so it is worked out from where the row rests, never from
 * the drawing a card belongs to: after a lap of turns the cards on screen are
 * often all the second drawing's.
 *
 * VoiceOver and TalkBack never meet the ring: while one runs the row draws the
 * lineup once and holds still (`components/home-shelf.tsx`). This is for the
 * rest of it (Voice Control, Switch Control, a keyboard), which find a control
 * by its accessibility element.
 */
export function homeShelfRingReadable({ cards, scrollX, viewportWidth, cardWidth, gap, leading }: {
  cards: readonly Pick<HomeShelfRingCard, 'slot'>[];
  scrollX: number;
  viewportWidth: number;
  cardWidth: number;
  gap: number;
  leading: number;
}): boolean[] {
  const step = cardWidth + gap;
  const middle = scrollX + Math.max(0, viewportWidth) / 2;
  const nearest = new Map<number, { index: number; distance: number }>();
  cards.forEach(({ slot }, index) => {
    const distance = Math.abs(leading + index * step + cardWidth / 2 - middle);
    const best = nearest.get(slot);
    if (!best || distance < best.distance) nearest.set(slot, { index, distance });
  });
  return cards.map(({ slot }, index) => nearest.get(slot)?.index === index);
}
