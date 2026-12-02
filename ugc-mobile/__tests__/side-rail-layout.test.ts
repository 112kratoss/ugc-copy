import { describe, expect, it } from 'vitest';

import { RAIL_WIDTH, SIDEBAR_WIDTH } from '../lib/app-shell-layout';
import { MIN_HIT_TARGET_PT } from '../lib/hit-target';
import {
  SIDE_RAIL_CREATE_SIZE,
  SIDE_RAIL_EDGE,
  SIDE_RAIL_HEAD_SIZE,
  SIDE_RAIL_ICON_CENTRE,
  SIDE_RAIL_PILL,
  SIDEBAR_LABEL_LEFT,
  SIDEBAR_ROW_WIDTH,
  sideRailPitch,
  sideRailSlots,
  sideRailStackHeight,
} from '../lib/side-rail-layout';

describe('the side rail and the sidebar share one column', () => {
  it('centres every icon in the rail, so folding the sidebar moves no control under a finger', () => {
    expect(SIDE_RAIL_ICON_CENTRE).toBe(RAIL_WIDTH / 2);
    // The rail's pill and the sidebar's rows start at the same margin, and the
    // pill is centred on the icon.
    expect(SIDE_RAIL_EDGE + SIDE_RAIL_PILL.width / 2).toBe(SIDE_RAIL_ICON_CENTRE);
    expect(SIDE_RAIL_EDGE * 2 + SIDEBAR_ROW_WIDTH).toBe(SIDEBAR_WIDTH);
    // The sidebar's label clears the icon (24pt, centred) by Material's 12pt.
    expect(SIDEBAR_LABEL_LEFT).toBe(SIDE_RAIL_ICON_CENTRE - SIDE_RAIL_EDGE + 12 + 12);
  });

  it('keeps every control at least 44pt', () => {
    for (const height of [411, 480, 599, 600, 800, 1280]) {
      const pitch = sideRailPitch(height);
      const slots = sideRailSlots(pitch);
      expect(slots.control).toBeGreaterThanOrEqual(MIN_HIT_TARGET_PT);
      expect(SIDE_RAIL_PILL.width).toBeGreaterThanOrEqual(MIN_HIT_TARGET_PT);
    }
    expect(SIDE_RAIL_HEAD_SIZE).toBeGreaterThanOrEqual(MIN_HIT_TARGET_PT);
    expect(SIDE_RAIL_CREATE_SIZE).toBeGreaterThanOrEqual(MIN_HIT_TARGET_PT);
  });

  it('spaces the places out on a tall window and draws them closer on a short one', () => {
    expect(sideRailPitch(1280)).toBe(64);
    expect(sideRailPitch(800)).toBe(64);
    expect(sideRailPitch(600)).toBe(64);
    expect(sideRailPitch(599)).toBe(56);
    expect(sideRailPitch(411)).toBe(56);
  });

  it('holds the rail pill and its label inside one place, with air before the next', () => {
    for (const pitch of [56, 64]) {
      const slots = sideRailSlots(pitch);
      // The icon sits in the middle of the sidebar's row and of the rail's pill.
      expect(slots.iconCentre).toBe(slots.control / 2);
      expect(slots.pillTop).toBe(slots.iconCentre - SIDE_RAIL_PILL.height / 2);
      // The label under the pill ends inside the place.
      expect(slots.labelBelowTop + slots.labelBelowLine).toBeLessThanOrEqual(pitch);
      expect(slots.labelBelowTop).toBeGreaterThanOrEqual(slots.pillTop + SIDE_RAIL_PILL.height);
    }
  });

  it('fits all five places and the menu on a phone turned sideways (923 × 411)', () => {
    // The Pixel 9a held sideways: a 24pt status bar and the gesture bar's 24.
    const room = 411 - 24 - 24;
    expect(sideRailStackHeight({ holdsSidebar: false, pitch: sideRailPitch(411) })).toBeLessThanOrEqual(room);
  });

  it('fits the sidebar, its head included, on the shortest window that holds it (480)', () => {
    const room = 480 - 24 - 24;
    expect(sideRailStackHeight({ holdsSidebar: true, pitch: sideRailPitch(480) })).toBeLessThanOrEqual(room);
  });

  it('fits a tablet held sideways (1280 × 800) at the roomy spacing', () => {
    const room = 800 - 24 - 48;
    expect(sideRailStackHeight({ holdsSidebar: true, pitch: sideRailPitch(800) })).toBeLessThanOrEqual(room);
  });
});
