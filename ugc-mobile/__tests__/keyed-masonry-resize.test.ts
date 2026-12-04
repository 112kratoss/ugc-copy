import { afterEach, describe, expect, it, vi } from 'vitest';

// FlashList's list manager and masonry layout, run as the phone runs them
// (`__tests__/support/masonry-list-device.ts`), with the keyed layouts of
// lib/keyed-masonry-layouts.ts installed as the app installs them.
vi.mock('react-native', () => ({
  PixelRatio: {
    get: () => 3,
    getPixelSizeForLayoutSize: (size: number) => Math.round(size * 3),
    roundToNearestPixel: (size: number) => Math.round(size * 3) / 3,
  },
  Platform: { OS: 'android', select: (options: Record<string, unknown>) => options.android ?? options.default },
  View: 'View',
}));

import {
  installKeyedMasonryLayouts,
  keyedMasonryData,
  takeKeyedMasonryResize,
} from '@/lib/keyed-masonry-layouts';

import {
  createMasonryListDevice,
  DEVICE_WINDOW,
  shapedDeviceTiles,
  type DeviceTile,
} from './support/masonry-list-device';

const asFeed = (scope: string) => (data: readonly DeviceTile[]) => keyedMasonryData(data, scope);

/** The Pixel_9a resized on 2026-12-01: an unfolded foldable, and a tablet upright and sideways. */
const UNFOLDED = { width: 701, height: 841 };
const TABLET_UPRIGHT = { width: 800, height: 1280 };
const TABLET_SIDEWAYS = { width: 1280, height: 800 };

type Device = ReturnType<typeof createMasonryListDevice>;

/** The post at the top of the screen: the highest tile not wholly above it, and where it starts on screen. */
function topOfScreen(device: Device) {
  let top: { id: string; y: number } | null = null;
  device.layouts().forEach((layout, id) => {
    if (layout.y + layout.height <= device.offset()) return;
    if (!top || layout.y < top.y) top = { id, y: layout.y };
  });
  const found = top as { id: string; y: number } | null;
  if (!found) throw new Error('nothing on screen');
  return { id: found.id, onScreen: found.y - device.offset() };
}

function onScreen(device: Device, id: string) {
  return device.layoutOf(id).y - device.offset();
}

/**
 * Takes the resize's record and checks the post it kept: a tile that started on
 * the screen before the resize, `anchorTop` below its top. Returns that post.
 */
function keptPost(device: Device, before: Map<string, { y: number }>, offsetBefore: number, windowHeight: number) {
  const resize = takeKeyedMasonryResize(device.tiles());
  expect(resize).not.toBeNull();
  const id = device.tiles()[resize!.anchorIndex].id;
  const was = before.get(id)!.y - offsetBefore;
  expect(was).toBeCloseTo(resize!.anchorTop, 3);
  expect(was).toBeGreaterThanOrEqual(0);
  expect(was).toBeLessThan(windowHeight);
  return { id, top: resize!.anchorTop };
}

type Size = { width: number; height: number };

/**
 * The post rule 4 picks when it has none of its own: the highest tile that
 * starts on the screen, the lowest index on a tie. Where it starts on screen.
 */
function highestStartingOnScreen(device: Device, windowHeight: number) {
  let found: { id: string; y: number } | null = null;
  device.layouts().forEach((layout, id) => {
    const at = layout.y - device.offset();
    if (at < 0 || at >= windowHeight) return;
    if (!found || layout.y < found.y) found = { id, y: layout.y };
  });
  const post = found as { id: string; y: number } | null;
  if (!post) throw new Error('no tile starts on the screen');
  return { id: post.id, onScreen: post.y - device.offset() };
}

/**
 * What the app's hook does after a change of width (`useKeyedMasonryPlace`):
 * brings the native list to where the kept post's tile starts `top` below the
 * top of the screen, and again at each size the content reports, as the tiles
 * that scroll draws are measured and move the post.
 */
function followPost(device: Device, id: string, top: number) {
  for (let pass = 0; pass < 5; pass += 1) {
    const target = device.layoutOf(id).y - top;
    if (Math.abs(device.offset() - target) < 0.5) return;
    device.scrollTo(target);
  }
  // Self-checking, so a caller that reads only the post kept still fails on a
  // follow that never lands (#1019's review, note 3, W6).
  const left = device.layoutOf(id).y - top - device.offset();
  if (Math.abs(left) >= 0.5) throw new Error(`${id} still ${left.toFixed(1)} px from its place after 5 passes`);
}

/**
 * A change of width as the app makes it: FlashList takes the new width and
 * moves the list's offset (rule 4), then the hook follows the post kept. The
 * post kept and where on screen, or null when nothing was kept (a list at its
 * top stays there).
 */
function changeWidth(device: Device, window: Size, columns: number, header = 0) {
  device.resize(window, columns, header);
  const resize = takeKeyedMasonryResize(device.tiles());
  if (!resize) return null;
  const id = device.tiles()[resize.anchorIndex].id;
  followPost(device, id, resize.anchorTop);
  return { id, top: resize.anchorTop };
}

afterEach(() => {
  installKeyedMasonryLayouts();
});

describe('a named feed through a change of the window’s width', () => {
  it('lands on the post that was at the top of the screen, with its tiles drawn in the same pass', () => {
    const device = createMasonryListDevice(shapedDeviceTiles(200), asFeed('explore'));
    device.scrollTo(2400);
    const layoutsBefore = device.layouts();
    const offsetBefore = device.offset();

    device.resize(UNFOLDED, 3);
    const kept = keptPost(device, layoutsBefore, offsetBefore, DEVICE_WINDOW.height);

    // Where the list now is, every tile on screen was drawn in the pass that took
    // the new width: a native scroll there shows no blank tile.
    expect(device.holesAt(device.offset())).toBe(0);
    // The tiles above it were measured at their new width after the list moved;
    // scaled with it, they put the post within a few points of its place.
    expect(Math.abs(onScreen(device, kept.id) - kept.top)).toBeLessThan(UNFOLDED.height / 20);
    // What the app's hook does next, following the post: it ends exactly there.
    device.scrollTo(device.layoutOf(kept.id).y - kept.top);
    expect(onScreen(device, kept.id)).toBeCloseTo(kept.top, 3);
    expect(device.undrawn()).toBe(0);
  });

  it('left to FlashList alone, stays at its offset, far from the post, over tiles not drawn there', () => {
    installKeyedMasonryLayouts()?.();
    const device = createMasonryListDevice(shapedDeviceTiles(200), asFeed('explore'));
    device.scrollTo(2400);
    const before = topOfScreen(device);
    const offset = device.offset();

    device.resize(UNFOLDED, 3);
    expect(takeKeyedMasonryResize(device.tiles())).toBeNull();
    expect(device.offset()).toBe(offset);
    expect(Math.abs(onScreen(device, before.id) - before.onScreen)).toBeGreaterThan(400);
    // A scroll made afterwards to the post lands on tiles drawn nowhere near it.
    expect(device.holesAt(device.layoutOf(before.id).y - before.onScreen)).toBeGreaterThan(0);
  });

  it('keeps the post through a fold back to two columns, and a tablet turned both ways', () => {
    const steps: Array<[{ width: number; height: number }, number]> = [
      [UNFOLDED, 3],
      [DEVICE_WINDOW, 2],
      [TABLET_UPRIGHT, 4],
      [TABLET_SIDEWAYS, 6],
      [TABLET_UPRIGHT, 4],
    ];
    const device = createMasonryListDevice(shapedDeviceTiles(240), asFeed('explore'));
    device.scrollTo(3000);
    let height = DEVICE_WINDOW.height;
    const keptIds = new Set<string>();
    steps.forEach(([window, columns]) => {
      const layoutsBefore = device.layouts();
      const offsetBefore = device.offset();
      device.resize(window, columns);
      const kept = keptPost(device, layoutsBefore, offsetBefore, height);
      keptIds.add(kept.id);
      expect(device.holesAt(device.offset())).toBe(0);
      followPost(device, kept.id, kept.top);
      expect(onScreen(device, kept.id)).toBeCloseTo(kept.top, 3);
      height = window.height;
    });
    // The reader never scrolled: every change kept the one post.
    expect([...keptIds]).toHaveLength(1);
    expect(device.undrawn()).toBe(0);
  });

  it('keeps the post when only the width changes, the columns staying (a phone in split screen)', () => {
    const device = createMasonryListDevice(shapedDeviceTiles(160), asFeed('explore'));
    device.scrollTo(2400);
    const layoutsBefore = device.layouts();
    const offsetBefore = device.offset();
    device.resize({ width: 500, height: 780 }, 2);
    const kept = keptPost(device, layoutsBefore, offsetBefore, DEVICE_WINDOW.height);
    expect(device.holesAt(device.offset())).toBe(0);
    device.scrollTo(device.layoutOf(kept.id).y - kept.top);
    expect(onScreen(device, kept.id)).toBeCloseTo(kept.top, 3);
  });

  it('leaves a list at its top there, against a header taller at the new width', () => {
    const device = createMasonryListDevice(shapedDeviceTiles(60), asFeed('explore'));
    device.resize(UNFOLDED, 3, 48);
    // The list's offset is counted from the first tile: -48 is the very top, header and all.
    expect(device.offset()).toBe(-48);
    expect(takeKeyedMasonryResize(device.tiles())).toBeNull();
  });

  it('does nothing for a list that is not a named feed', () => {
    const device = createMasonryListDevice(shapedDeviceTiles(120));
    device.scrollTo(2000);
    device.resize(UNFOLDED, 3);
    expect(device.offset()).toBe(2000);
    expect(takeKeyedMasonryResize(device.tiles())).toBeNull();
  });

  it('brings a post back at the grid’s width now when an Undo follows a fold', () => {
    const tiles = shapedDeviceTiles(160);
    const device = createMasonryListDevice(tiles, asFeed('explore'));
    device.resize(UNFOLDED, 3);
    device.scrollTo(2400);
    const hidden = tiles[12];
    device.setData(tiles.filter((tile) => tile !== hidden));

    device.resize(DEVICE_WINDOW, 2);
    device.setData(tiles);
    // Its stored layout was 3 columns wide: it comes back at a column of two.
    const index = device.tiles().findIndex((tile) => tile.id === hidden.id);
    expect(device.manager.getLayout(index).width).toBeCloseTo(DEVICE_WINDOW.width / 2, 3);
  });
});

describe('the reader’s post through a change of width and back', () => {
  it('comes back to its place after an unfold and a fold, though it shared a row with two posts unfolded (Pixel 9a, 2026-12-02)', () => {
    // Explore on the emulator: one drag in, the first two posts partly above
    // the screen and the third the highest tile starting on it.
    const header = 120;
    const device = createMasonryListDevice(shapedDeviceTiles(120), asFeed('explore'));
    device.resize(DEVICE_WINDOW, 2, header);
    const third = device.tiles()[2].id;
    device.scrollTo(device.layoutOf(third).y - 100);
    expect(highestStartingOnScreen(device, DEVICE_WINDOW.height)).toEqual({ id: third, onScreen: 100 });
    const offsetBefore = device.offset();

    expect(changeWidth(device, UNFOLDED, 3, header)).toEqual({ id: third, top: 100 });
    // Three columns: the first three posts start on one row, level on screen.
    expect(device.layoutOf(device.tiles()[0].id).y).toBe(device.layoutOf(third).y);

    // Folded back with the list untouched, it is the reader's post that is kept,
    // not the first post of that row (which put it 824 px lower on the emulator).
    expect(changeWidth(device, DEVICE_WINDOW, 2, header)).toEqual({ id: third, top: 100 });
    expect(onScreen(device, third)).toBeCloseTo(100, 3);
    expect(device.offset()).toBeCloseTo(offsetBefore, 3);
  });

  it('comes back to its place after an unfold and a fold, wherever in the grid the reader is', () => {
    const device = createMasonryListDevice(shapedDeviceTiles(240), asFeed('explore'));
    const lost: string[] = [];
    for (let at = 2400; at <= 3600; at += 60) {
      // The reader's own scroll: the next change of width picks the post afresh.
      device.scrollTo(at);
      const reader = highestStartingOnScreen(device, DEVICE_WINDOW.height);
      const unfolded = changeWidth(device, UNFOLDED, 3);
      const folded = changeWidth(device, DEVICE_WINDOW, 2);
      const now = onScreen(device, reader.id);
      if (unfolded?.id !== reader.id || folded?.id !== reader.id || Math.abs(now - reader.onScreen) > 0.5) {
        lost.push(`at ${at}: ${reader.id} at ${reader.onScreen}, kept ${unfolded?.id} then ${folded?.id}, back at ${Math.round(now)}`);
      }
    }
    expect(lost).toEqual([]);
  });

  it('comes back to its place after a tablet is turned sideways and upright again', () => {
    const device = createMasonryListDevice(shapedDeviceTiles(360), asFeed('explore'));
    device.scrollTo(1200);
    changeWidth(device, TABLET_UPRIGHT, 4);
    const lost: string[] = [];
    for (let at = 3000; at <= 4200; at += 60) {
      device.scrollTo(at);
      const reader = highestStartingOnScreen(device, TABLET_UPRIGHT.height);
      const sideways = changeWidth(device, TABLET_SIDEWAYS, 6);
      const upright = changeWidth(device, TABLET_UPRIGHT, 4);
      const now = onScreen(device, reader.id);
      if (sideways?.id !== reader.id || upright?.id !== reader.id || Math.abs(now - reader.onScreen) > 0.5) {
        lost.push(`at ${at}: ${reader.id} at ${reader.onScreen}, kept ${sideways?.id} then ${upright?.id}, back at ${Math.round(now)}`);
      }
    }
    expect(lost).toEqual([]);
  });

  it('is picked afresh, as before, once the reader has scrolled since the last change of width', () => {
    const device = createMasonryListDevice(shapedDeviceTiles(240), asFeed('explore'));
    device.scrollTo(3000);
    const unfolded = changeWidth(device, UNFOLDED, 3)!;
    device.scrollTo(device.offset() - 300);
    const fresh = highestStartingOnScreen(device, UNFOLDED.height);
    expect(fresh.id).not.toBe(unfolded.id);
    expect(changeWidth(device, DEVICE_WINDOW, 2)).toEqual({ id: fresh.id, top: fresh.onScreen });
  });

  /**
   * A post held from the last change of width is held only while its tile is
   * where it was put, so a change of the feed's data in between lets it go and
   * the next change picks the post at the top of the screen afresh, never a
   * post the change moved off it (#1019's review, note 2, W6; the review's
   * probe, P6). `freshPick` holds each pick to the highest tile that starts on
   * the screen; the post kept after Undo is held to have started on it and to
   * land at its top.
   */
  it('lets the post go when the feed changes between two changes of width, and picks one on the screen', () => {
    const tiles = shapedDeviceTiles(240);
    const freshPick = (device: Device, window: Size, columns: number, what: string) => {
      const reader = highestStartingOnScreen(device, window.height);
      expect(changeWidth(device, window, columns), what).toEqual({ id: reader.id, top: reader.onScreen });
    };

    // The post kept is hidden, then brought back by Undo.
    const hidden = createMasonryListDevice(tiles, asFeed('explore'));
    hidden.scrollTo(3000);
    const kept = changeWidth(hidden, UNFOLDED, 3)!;
    hidden.setData(tiles.filter((tile) => tile.id !== kept.id));
    freshPick(hidden, DEVICE_WINDOW, 2, 'hidden');
    hidden.setData(tiles);
    const undoLayouts = hidden.layouts(), undoOffset = hidden.offset();
    const afterUndo = changeWidth(hidden, UNFOLDED, 3)!;
    expect(onScreen(hidden, afterUndo.id)).toBeCloseTo(afterUndo.top, 3);
    const undoWas = undoLayouts.get(afterUndo.id)!.y - undoOffset;
    expect([undoWas >= 0, undoWas < DEVICE_WINDOW.height], 'after Undo: started on the screen').toEqual([true, true]);

    // A refresh puts thirty new posts in front: the post kept is now far below.
    const refreshed = createMasonryListDevice(tiles, asFeed('explore'));
    refreshed.scrollTo(3000);
    const before = changeWidth(refreshed, UNFOLDED, 3)!;
    refreshed.setData([...shapedDeviceTiles(30, 'new'), ...tiles]);
    expect(onScreen(refreshed, before.id)).toBeGreaterThan(UNFOLDED.height);
    freshPick(refreshed, DEVICE_WINDOW, 2, 'refreshed');

    // Another lane (Explore's filters are lanes, `laneScope`), even one that
    // draws the same posts in the same places: nothing of the old lane is held.
    let scope = 'explore';
    const lane = createMasonryListDevice(tiles, (data) => keyedMasonryData(data, scope));
    lane.scrollTo(3000);
    changeWidth(lane, UNFOLDED, 3);
    scope = 'explore:free';
    lane.setData(tiles.slice());
    freshPick(lane, DEVICE_WINDOW, 2, 'another lane');

    // Emptied, then filled again: no post to keep while empty, and a fresh pick after.
    const emptied = createMasonryListDevice(tiles, asFeed('explore'));
    emptied.scrollTo(3000);
    changeWidth(emptied, UNFOLDED, 3);
    emptied.setData([]);
    emptied.resize(DEVICE_WINDOW, 2);
    expect(takeKeyedMasonryResize(emptied.tiles())).toBeNull();
    emptied.setData(tiles);
    freshPick(emptied, UNFOLDED, 3, 'refilled');
  });

  it('changes nothing on a phone that never changes width', () => {
    const device = createMasonryListDevice(shapedDeviceTiles(160), asFeed('explore'));
    device.scrollTo(2400);
    const layoutsBefore = device.layouts();
    // FlashList takes the window again at its layout passes; the width and the columns stay.
    device.resize(DEVICE_WINDOW, 2);
    device.resize(DEVICE_WINDOW, 2);
    expect(device.offset()).toBe(2400);
    expect(takeKeyedMasonryResize(device.tiles())).toBeNull();
    expect(device.layouts()).toEqual(layoutsBefore);
    // The first change of width it does see picks the post as before.
    const reader = highestStartingOnScreen(device, DEVICE_WINDOW.height);
    expect(changeWidth(device, UNFOLDED, 3)).toEqual({ id: reader.id, top: reader.onScreen });
  });
});
