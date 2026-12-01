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
    steps.forEach(([window, columns]) => {
      const layoutsBefore = device.layouts();
      const offsetBefore = device.offset();
      device.resize(window, columns);
      const kept = keptPost(device, layoutsBefore, offsetBefore, height);
      expect(device.holesAt(device.offset())).toBe(0);
      device.scrollTo(device.layoutOf(kept.id).y - kept.top);
      expect(onScreen(device, kept.id)).toBeCloseTo(kept.top, 3);
      height = window.height;
    });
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
