import { describe, expect, it, vi } from 'vitest';

// FlashList's list manager and masonry layout, run as the phone runs them
// (`__tests__/support/masonry-list-device.ts`).
vi.mock('react-native', () => ({
  PixelRatio: {
    get: () => 3,
    getPixelSizeForLayoutSize: (size: number) => Math.round(size * 3),
    roundToNearestPixel: (size: number) => Math.round(size * 3) / 3,
  },
  Platform: { OS: 'android', select: (options: Record<string, unknown>) => options.android ?? options.default },
  View: 'View',
}));

import { readResizePlaceAnchor, resizePlaceOffset } from '@/lib/masonry-resize-place';

import { createMasonryListDevice, deviceTiles, DEVICE_WINDOW } from './support/masonry-list-device';

const UNFOLDED = { width: 701, height: 841 };

/** Where the post's tile starts on screen, from the top of the list's window. */
function onScreenTop(device: ReturnType<typeof createMasonryListDevice>, id: string) {
  return device.layoutOf(id).y - device.offset();
}

describe('keeping the reader on their post when the window changes width', () => {
  it('brings the post at the top of the screen back to where it was after an unfold', () => {
    const device = createMasonryListDevice(deviceTiles(160));
    device.scrollTo(2400);
    const anchor = readResizePlaceAnchor(device.list(), device.tiles());
    expect(anchor).not.toBeNull();
    expect(onScreenTop(device, anchor!.id)).toBeCloseTo(anchor!.top, 3);

    device.resize(UNFOLDED, 3);
    // Left at the same offset, three columns put that post far above the screen.
    expect(Math.abs(onScreenTop(device, anchor!.id) - anchor!.top)).toBeGreaterThan(400);

    const offset = resizePlaceOffset(anchor!, device.list(), device.tiles());
    expect(offset).not.toBeNull();
    device.scrollTo(offset!);
    expect(onScreenTop(device, anchor!.id)).toBeCloseTo(anchor!.top, 3);
  });

  it('and again when it folds back to two columns', () => {
    const device = createMasonryListDevice(deviceTiles(160));
    device.resize(UNFOLDED, 3);
    device.scrollTo(1800);
    const anchor = readResizePlaceAnchor(device.list(), device.tiles())!;

    device.resize(DEVICE_WINDOW, 2);
    device.scrollTo(resizePlaceOffset(anchor, device.list(), device.tiles())!);
    expect(onScreenTop(device, anchor.id)).toBeCloseTo(anchor.top, 3);
  });

  it('keeps nothing at the top of the list, which stays at the top by itself', () => {
    const device = createMasonryListDevice(deviceTiles(40));
    expect(readResizePlaceAnchor(device.list(), device.tiles())).toBeNull();
  });

  it('lets the place go when its post has left the grid', () => {
    const device = createMasonryListDevice(deviceTiles(160));
    device.scrollTo(2400);
    const anchor = readResizePlaceAnchor(device.list(), device.tiles())!;
    const others = device.tiles().filter((tile) => tile.id !== anchor.id);
    expect(resizePlaceOffset(anchor, device.list(), others)).toBeNull();
  });
});
