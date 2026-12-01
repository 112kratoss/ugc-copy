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

afterEach(() => {
  installKeyedMasonryLayouts();
});

describe('a named feed through a change of the window’s width', () => {
  it('lands on the post that was at the top of the screen, with its tiles drawn in the same pass', () => {
    const device = createMasonryListDevice(shapedDeviceTiles(200), asFeed('explore'));
    device.scrollTo(2400);
    const before = topOfScreen(device);

    device.resize(UNFOLDED, 3);
    const resize = takeKeyedMasonryResize(device.tiles());
    expect(resize).not.toBeNull();
    expect(device.tiles()[resize!.anchorIndex].id).toBe(before.id);
    expect(resize!.anchorTop).toBeCloseTo(before.onScreen, 3);

    // Where the list now is, every tile on screen was drawn in the pass that took
    // the new width: a native scroll there shows no blank tile.
    expect(device.holesAt(device.offset())).toBe(0);
    // The tiles above it were measured at their new width after the list moved;
    // scaled with it, they put the post within a few points of its place.
    expect(Math.abs(onScreen(device, before.id) - before.onScreen)).toBeLessThan(UNFOLDED.height / 20);
    // What the app's hook does next, following the post: it ends exactly there.
    device.scrollTo(device.layoutOf(before.id).y - resize!.anchorTop);
    expect(onScreen(device, before.id)).toBeCloseTo(before.onScreen, 3);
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
    steps.forEach(([window, columns]) => {
      const before = topOfScreen(device);
      device.resize(window, columns);
      const resize = takeKeyedMasonryResize(device.tiles())!;
      expect(device.tiles()[resize.anchorIndex].id).toBe(before.id);
      expect(device.holesAt(device.offset())).toBe(0);
      device.scrollTo(device.layoutOf(before.id).y - resize.anchorTop);
      expect(onScreen(device, before.id)).toBeCloseTo(before.onScreen, 3);
    });
    expect(device.undrawn()).toBe(0);
  });

  it('leaves a list at its top there', () => {
    const device = createMasonryListDevice(shapedDeviceTiles(60), asFeed('explore'));
    device.resize(UNFOLDED, 3);
    expect(device.offset()).toBe(0);
    expect(takeKeyedMasonryResize(device.tiles())?.shift ?? 0).toBe(0);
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
