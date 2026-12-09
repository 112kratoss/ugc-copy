import { describe, expect, it } from 'vitest';

import {
  listCellOnScreen,
  orderVideoTilesByPlacement,
  VIDEO_TILE_FULL_VISIBLE,
  VIDEO_TILE_HOLD_VISIBLE,
  videoTilePlacement,
  type VideoTilePlacement,
} from '../lib/showcase-video-placement';

/** A phone's list window less the status bar's scrim and the dock. */
const room = { top: 62, bottom: 780 };

describe('videoTilePlacement', () => {
  it('reads a tile inside the room as whole, and says how far it is from the middle', () => {
    const placement = videoTilePlacement({ top: 300, height: 242 }, room);

    expect(placement?.visible).toBe(1);
    // Its middle is the room's middle: (62 + 780) / 2 = 421.
    expect(placement?.offCentre).toBe(0);
  });

  it('counts only the part of a tile the top edge leaves in view', () => {
    // 340 tall, 136 of it above the room.
    const placement = videoTilePlacement({ top: 62 - 136, height: 340 }, room);

    expect(placement?.visible).toBeCloseTo(0.6);
    expect(placement?.offCentre).toBeGreaterThan(0.4);
  });

  it('counts what the dock covers as out of view', () => {
    const placement = videoTilePlacement({ top: 780 - 100, height: 400 }, room);

    expect(placement?.visible).toBeCloseTo(0.25);
  });

  it('reads a tile out of the room as not in view at all', () => {
    expect(videoTilePlacement({ top: 900, height: 300 }, room)?.visible).toBe(0);
    expect(videoTilePlacement({ top: -400, height: 300 }, room)?.visible).toBe(0);
  });

  it('reads a tile taller than the room as whole once it fills the room', () => {
    expect(videoTilePlacement({ top: 0, height: 1000 }, room)?.visible).toBe(1);
  });

  it('says nothing of a tile or a room with no height', () => {
    expect(videoTilePlacement({ top: 100, height: 0 }, room)).toBeNull();
    expect(videoTilePlacement({ top: 100, height: 200 }, { top: 400, bottom: 400 })).toBeNull();
  });
});

describe('orderVideoTilesByPlacement', () => {
  const places = (table: Record<string, VideoTilePlacement | null>) => (id: string) => table[id] ?? null;
  const whole = (offCentre: number): VideoTilePlacement => ({ visible: 1, offCentre });
  const cut = (visible: number): VideoTilePlacement => ({ visible, offCentre: 0.45 });

  it('keeps the order it was given where no place is known: the playing ones, then the feed', () => {
    expect(orderVideoTilesByPlacement(['a', 'b', 'c'], ['c'], places({}))).toEqual(['c', 'a', 'b']);
  });

  it('puts a clip in full view ahead of a playing one an edge has cut off', () => {
    expect(orderVideoTilesByPlacement(['top', 'middle'], ['top'], places({ top: cut(0.6), middle: whole(0.1) })))
      .toEqual(['middle', 'top']);
  });

  it('keeps a playing clip first while most of it is in view', () => {
    expect(orderVideoTilesByPlacement(['top', 'middle'], ['top'], places({
      top: cut(VIDEO_TILE_HOLD_VISIBLE),
      middle: whole(0),
    }))).toEqual(['top', 'middle']);
  });

  it('keeps a cut-off playing clip ahead of one that is not in full view either', () => {
    expect(orderVideoTilesByPlacement(['top', 'other'], ['top'], places({
      top: cut(0.6),
      other: cut(VIDEO_TILE_FULL_VISIBLE - 0.01),
    }))).toEqual(['top', 'other']);
  });

  it('orders the clips in full view by how near the middle they are, not by the feed', () => {
    expect(orderVideoTilesByPlacement(['a', 'b', 'c'], [], places({ a: whole(0.4), b: whole(0.05), c: whole(0.2) })))
      .toEqual(['b', 'c', 'a']);
  });

  it('keeps the feed order between two clips as near the middle as each other', () => {
    expect(orderVideoTilesByPlacement(['left', 'right'], [], places({ left: whole(0.1), right: whole(0.1) })))
      .toEqual(['left', 'right']);
  });

  it('orders the cut-off clips by how much of each is in view, an unmeasured one last', () => {
    expect(orderVideoTilesByPlacement(['a', 'unmeasured', 'b'], [], places({ a: cut(0.6), b: cut(0.8) })))
      .toEqual(['b', 'a', 'unmeasured']);
  });
});

describe('listCellOnScreen', () => {
  interface Card { item: { id: string } }
  /** A list of 400-point cells under a 300-point header, in an 800-point window. */
  function list(offset: number, overrides: Partial<Parameters<typeof listCellOnScreen<Card>>[0]> = {}) {
    const data: Card[] = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ item: { id } }));
    return {
      props: { data },
      getLayout: (index: number) => (index < data.length ? { y: index * 400, height: 400 } : undefined),
      getFirstItemOffset: () => 300,
      getAbsoluteLastScrollOffset: () => offset,
      getWindowSize: () => ({ height: 800 }),
      ...overrides,
    };
  }
  const card = (id: string) => (entry: Card) => entry.item.id === id;

  it('says a cell is on screen while any part of it is in the window', () => {
    // 'c' spans 1100 to 1500 of the content.
    expect(listCellOnScreen(list(900), card('c'))).toBe(true);
    // Its last point under the window's top, and its first above the window's foot.
    expect(listCellOnScreen(list(1499), card('c'))).toBe(true);
    expect(listCellOnScreen(list(301), card('c'))).toBe(true);
  });

  it('says a cell is off screen once the window is past it, either way', () => {
    expect(listCellOnScreen(list(1500), card('c'))).toBe(false);
    expect(listCellOnScreen(list(300), card('c'))).toBe(false);
    // The list taken to the top from deep in the feed.
    expect(listCellOnScreen(list(0), card('f'))).toBe(false);
  });

  it('counts a cell from the first cell\'s place, under the header', () => {
    // 'a' spans 300 to 700: at the top it is in the window, header and all.
    expect(listCellOnScreen(list(0), card('a'))).toBe(true);
    expect(listCellOnScreen(list(700), card('a'))).toBe(false);
  });

  it('says nothing of what it cannot measure', () => {
    expect(listCellOnScreen(null, card('c'))).toBeNull();
    expect(listCellOnScreen(list(0, { props: { data: null } }), card('c'))).toBeNull();
    // No such card in the list: the screen lets that slot go by itself.
    expect(listCellOnScreen(list(0), card('gone'))).toBeNull();
    expect(listCellOnScreen(list(0, { getLayout: () => ({ y: 800, height: 0 }) }), card('c'))).toBeNull();
    // A FlashList before its first layout has no cell, and throws when asked for its window.
    const notLaidOut = list(0, {
      getLayout: () => undefined,
      getWindowSize: () => { throw new Error('LayoutManager is not initialized'); },
    });
    expect(listCellOnScreen(notLaidOut, card('c'))).toBeNull();
    // A list with no window yet, or one out of layout.
    expect(listCellOnScreen(list(0, { getWindowSize: () => ({ height: 0 }) }), card('c'))).toBeNull();
  });
});
