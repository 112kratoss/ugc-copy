import { describe, expect, it } from 'vitest';

import { RAIL_WIDTH, SIDEBAR_WIDTH } from '../lib/app-shell-layout';
import { MIN_HIT_TARGET_PT } from '../lib/hit-target';
import {
  SIDE_RAIL_CREATE_SIZE,
  SIDE_RAIL_EDGE,
  SIDE_RAIL_FORMS,
  SIDE_RAIL_HEAD_SIZE,
  SIDE_RAIL_ICON_CENTRE,
  SIDE_RAIL_PILL,
  SIDEBAR_LABEL_LEFT,
  SIDEBAR_ROW_WIDTH,
  sideRailColumn,
  sideRailSlots,
  sideRailStackHeight,
} from '../lib/side-rail-layout';

/**
 * Insets as the rail draws with them: the resolved top (`resolvedTopInset`)
 * and the system's bar at the foot as reported (`reportedBottomInset`).
 * Phones held sideways are the Pixel 9a emulator's, measured 2026-12-03
 * (`dumpsys window`, gesture navigation): a 52dp status bar, as tall as the
 * camera cutout at the left, and the gesture bar's 24. The S24 is its
 * 1080 × 2340 at 480dpi, turned, on the same emulator (`wm size`), which
 * reported the same 52 and 24.
 */
const WINDOWS = [
  { name: 'a Galaxy S24 held sideways', height: 360, holdsSidebar: false, topInset: 52, bottomInset: 24, form: 'tight' },
  { name: 'a Pixel 9a held sideways', height: 411, holdsSidebar: false, topInset: 52, bottomInset: 24, form: 'icons' },
  { name: 'the shortest window that holds the sidebar, with a phone\'s insets', height: 480, holdsSidebar: true, topInset: 52, bottomInset: 24, form: 'icons' },
  { name: 'an unfolded foldable (701 × 841)', height: 841, holdsSidebar: false, topInset: 24, bottomInset: 24, form: 'roomy' },
  { name: 'a tablet held sideways (1280 × 800), its taskbar below', height: 800, holdsSidebar: true, topInset: 24, bottomInset: 48, form: 'roomy' },
  { name: 'a tablet held upright (800 × 1280)', height: 1280, holdsSidebar: true, topInset: 24, bottomInset: 48, form: 'roomy' },
] as const;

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

  it('keeps every control at least 44pt in every form', () => {
    for (const form of SIDE_RAIL_FORMS) {
      const slots = sideRailSlots(form.pitch);
      expect(slots.control, form.name).toBeGreaterThanOrEqual(MIN_HIT_TARGET_PT);
      // A control never runs into the next place.
      expect(slots.control, form.name).toBeLessThanOrEqual(form.pitch);
    }
    expect(SIDE_RAIL_PILL.width).toBeGreaterThanOrEqual(MIN_HIT_TARGET_PT);
    expect(SIDE_RAIL_HEAD_SIZE).toBeGreaterThanOrEqual(MIN_HIT_TARGET_PT);
    expect(SIDE_RAIL_CREATE_SIZE).toBeGreaterThanOrEqual(MIN_HIT_TARGET_PT);
  });

  it('holds the rail pill inside its control, and a label under it inside the place where the form draws one', () => {
    for (const form of SIDE_RAIL_FORMS) {
      const slots = sideRailSlots(form.pitch);
      // The icon sits in the middle of the sidebar's row and of the rail's pill.
      expect(slots.iconCentre).toBe(slots.control / 2);
      expect(slots.pillTop).toBe(slots.iconCentre - SIDE_RAIL_PILL.height / 2);
      expect(slots.pillTop, form.name).toBeGreaterThanOrEqual(0);
      expect(slots.pillTop + SIDE_RAIL_PILL.height, form.name).toBeLessThanOrEqual(slots.control);
      if (form.labelsBelow) {
        expect(slots.labelBelowTop).toBeGreaterThanOrEqual(slots.pillTop + SIDE_RAIL_PILL.height);
        expect(slots.labelBelowTop + slots.labelBelowLine, form.name).toBeLessThanOrEqual(form.pitch);
      } else {
        // Where no label is drawn, it would not have fitted.
        expect(slots.labelBelowTop + slots.labelBelowLine, form.name).toBeGreaterThan(form.pitch);
      }
    }
  });

  it('lists its spacings roomiest first, giving up the labels under the icons before the space at each end', () => {
    const heights = SIDE_RAIL_FORMS.map((form) => sideRailStackHeight(form, { holdsSidebar: false }));
    expect(heights).toEqual([...heights].sort((a, b) => b - a));
    expect(SIDE_RAIL_FORMS.map((form) => [form.name, form.pitch, form.endSpace, form.labelsBelow])).toEqual([
      ['roomy', 64, 8, true],
      ['close', 56, 8, true],
      ['icons', 48, 8, false],
      ['tight', 44, 0, false],
    ]);
  });

  for (const window of WINDOWS) {
    it(`fits the whole column with no scroll on ${window.name}, in the ${window.form} spacing`, () => {
      const column = sideRailColumn({
        windowHeight: window.height,
        holdsSidebar: window.holdsSidebar,
        topInset: window.topInset,
        bottomInset: window.bottomInset,
      });
      expect(column.name).toBe(window.form);
      expect(column.fits).toBe(true);
      expect(window.topInset + sideRailStackHeight(column, window) + window.bottomInset).toBeLessThanOrEqual(window.height);
    });
  }

  it('would not fit a phone held sideways with the dock\'s Android floor of 48 at the foot', () => {
    // Why the rail's foot clears the reported bar alone (PR #1021's review, finding 2).
    const floored = sideRailColumn({ windowHeight: 360, holdsSidebar: false, topInset: 52, bottomInset: 48 });
    expect(floored.fits).toBe(false);
  });

  it('draws the roomiest spacing that fits at every height, and scrolls in the tightest only where none does', () => {
    for (const holdsSidebar of [false, true]) {
      for (const [topInset, bottomInset] of [[24, 24], [52, 24], [24, 48], [0, 0], [64, 80]]) {
        for (let height = 240; height <= 1400; height += 1) {
          const room = height - topInset - bottomInset;
          const column = sideRailColumn({ windowHeight: height, holdsSidebar, topInset, bottomInset });
          const index = SIDE_RAIL_FORMS.findIndex((form) => form.name === column.name);
          const label = `${height} tall, insets ${topInset}/${bottomInset}, ${holdsSidebar ? 'sidebar' : 'rail'}`;
          if (column.fits) {
            expect(sideRailStackHeight(column, { holdsSidebar }), label).toBeLessThanOrEqual(room);
          } else {
            expect(column.name, label).toBe('tight');
          }
          // No roomier spacing would have fitted.
          for (const roomier of SIDE_RAIL_FORMS.slice(0, index)) {
            expect(sideRailStackHeight(roomier, { holdsSidebar }), label).toBeGreaterThan(room);
          }
        }
      }
    }
  });
});
