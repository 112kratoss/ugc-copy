import { describe, expect, it } from 'vitest';

import { MENU_ANCHOR_GAP, placeAnchoredMenu, placeMenuBeside, type MenuRect } from '../lib/anchored-menu-layout';

// A Pixel 9a in dp (411 x 923), less its status bar (55), its navigation bar
// (24) and the menu's 8dp margin.
const bounds = { left: 8, top: 63, right: 403, bottom: 891 };

function button(x: number, y: number): MenuRect {
  return { x, y, width: 48, height: 48 };
}

describe('where a menu sits beside its button', () => {
  it('opens under a button on the right, sharing its right edge, and grows from the corner nearest it', () => {
    const placement = placeAnchoredMenu({ anchor: button(355, 208), panel: { width: 248, height: 240 }, bounds });

    expect(placement).toEqual({
      left: 155,
      top: 208 + 48 + MENU_ANCHOR_GAP,
      side: 'below',
      // Under the button's centre, on the panel's top edge.
      origin: { x: 224, y: 0 },
    });
  });

  it('shares its left edge with a button on the left half of the screen', () => {
    const placement = placeAnchoredMenu({ anchor: button(8, 208), panel: { width: 248, height: 240 }, bounds });

    expect(placement.left).toBe(8);
    expect(placement.origin).toEqual({ x: 24, y: 0 });
  });

  // Explore's grid on a 384dp phone (a Galaxy S24): each card ends its footer
  // with a ⋮, the left card's just short of the middle of the screen. Measured
  // there on 2026-10-09, when the left card's menu sat under the right card's ⋮.
  describe('beside a button with no room to line up an edge', () => {
    const phone = { left: 8, top: 63, right: 376, bottom: 800 };
    const panel = { width: 248, height: 259 };
    const leftCard: MenuRect = { x: 155, y: 487, width: 37, height: 40 };
    const rightCard: MenuRect = { x: 339, y: 493, width: 37, height: 40 };

    it("keeps a left-hand card's menu on the left, clear of the next card's button", () => {
      const placement = placeAnchoredMenu({ anchor: leftCard, panel, bounds: phone });

      expect(placement.left).toBe(phone.left);
      expect(placement.left + panel.width).toBeLessThan(rightCard.x);
      // Still under its own button, and growing from it.
      expect(placement.top).toBe(leftCard.y + leftCard.height + MENU_ANCHOR_GAP);
      expect(placement.origin).toEqual({ x: 155 + 18.5 - 8, y: 0 });
    });

    it("leaves the right-hand card's menu sharing its button's right edge", () => {
      const placement = placeAnchoredMenu({ anchor: rightCard, panel, bounds: phone });

      expect(placement.left + panel.width).toBe(rightCard.x + rightCard.width);
    });

    it('keeps a menu too wide for a right-hand button against the right', () => {
      const wide = { width: 300, height: 259 };
      const placement = placeAnchoredMenu({ anchor: { x: 200, y: 487, width: 48, height: 48 }, panel: wide, bounds: phone });

      expect(placement.left + wide.width).toBe(phone.right);
    });
  });

  it('opens above a button near the foot of the screen, and grows up from it', () => {
    const placement = placeAnchoredMenu({ anchor: button(355, 800), panel: { width: 248, height: 160 }, bounds });

    expect(placement.side).toBe('above');
    expect(placement.top).toBe(800 - MENU_ANCHOR_GAP - 160);
    expect(placement.origin).toEqual({ x: 224, y: 160 });
  });

  it('slides back over its button when it fits on neither side, and grows from the button itself', () => {
    const anchor = button(355, 500);
    const placement = placeAnchoredMenu({ anchor, panel: { width: 248, height: 700 }, bounds });

    // More room above (433) than below (339), and neither is enough.
    expect(placement.side).toBe('above');
    expect(placement.top).toBe(bounds.top);
    expect(placement.top + 700).toBeLessThanOrEqual(bounds.bottom);
    // The button's centre, inside the panel that now covers it.
    expect(placement.origin).toEqual({ x: 224, y: 500 + 24 - bounds.top });
  });

  it('keeps a panel as large as its area against the top left of it', () => {
    const panel = { width: bounds.right - bounds.left, height: bounds.bottom - bounds.top };
    const placement = placeAnchoredMenu({ anchor: button(355, 500), panel, bounds });

    expect(placement.left).toBe(bounds.left);
    expect(placement.top).toBe(bounds.top);
  });

  it('never leaves the area it was given, wherever the button is', () => {
    const escaped: string[] = [];
    for (const panel of [{ width: 248, height: 120 }, { width: 300, height: 480 }, { width: 395, height: 828 }]) {
      // From off the top left to off the bottom right, in steps of a button.
      for (let x = -48; x <= 411; x += 51) {
        for (let y = -48; y <= 923; y += 49) {
          const { left, top, origin } = placeAnchoredMenu({ anchor: button(x, y), panel, bounds });
          const inside = left >= bounds.left
            && left + panel.width <= bounds.right
            && top >= bounds.top
            && top + panel.height <= bounds.bottom
            && origin.x >= 0 && origin.x <= panel.width
            && origin.y >= 0 && origin.y <= panel.height;
          if (!inside) escaped.push(`${panel.width}x${panel.height} at ${x},${y}`);
        }
      }
    }
    expect(escaped).toEqual([]);
  });

  it("always spans its button's centre, so it never reads as another button's menu", () => {
    const adrift: string[] = [];
    for (const panel of [{ width: 120, height: 120 }, { width: 248, height: 240 }, { width: 300, height: 480 }]) {
      // Every place a 48dp button can stand with its centre inside the area.
      for (let x = bounds.left - 24; x <= bounds.right - 24; x += 7) {
        const centre = x + 24;
        const { left } = placeAnchoredMenu({ anchor: button(x, 300), panel, bounds });
        if (centre < left || centre > left + panel.width) adrift.push(`${panel.width} wide, button at ${x}: ${left}`);
      }
    }
    expect(adrift).toEqual([]);
  });
});

// The create menu beside the rail and the sidebar (foldables and tablets plan,
// W3): the Create control stands at the head of the navigation, and its menu
// opens beside the navigation, not over it, level with the control.
describe('where a menu opened from the side navigation sits', () => {
  // A 701 × 841 window beside the 80pt rail, less a 24pt status bar and an 8pt
  // margin; the Create control as the rail draws it, its disc's height.
  const rail = { left: 80 + MENU_ANCHOR_GAP * 2, top: 32, right: 693, bottom: 833 };
  const railCreate: MenuRect = { x: 12, y: 40, width: 56, height: 56 };
  // 1280 × 800 beside the 216pt sidebar, whose Create control is a whole row.
  const sidebar = { left: 216 + MENU_ANCHOR_GAP * 2, top: 32, right: 1272, bottom: 792 };
  const sidebarCreate: MenuRect = { x: 12, y: 96, width: 192, height: 56 };
  const panel = { width: 360, height: 276 };

  it('opens beside the rail, its top level with the control, growing from the control', () => {
    expect(placeMenuBeside({ anchor: railCreate, panel, bounds: rail })).toEqual({
      left: rail.left,
      top: railCreate.y,
      // On the panel's leading edge, level with the control's centre.
      origin: { x: 0, y: 28 },
    });
  });

  it('opens beside the sidebar, never over the row that opened it', () => {
    const placement = placeMenuBeside({ anchor: sidebarCreate, panel, bounds: sidebar });

    expect(placement.left).toBe(sidebar.left);
    expect(placement.left).toBeGreaterThan(sidebarCreate.x + sidebarCreate.width);
    expect(placement.top).toBe(sidebarCreate.y);
    expect(placement.origin).toEqual({ x: 0, y: 28 });
  });

  it('slides up to stay on a short window, and still spans the control', () => {
    // A phone held sideways: 923 × 411, the control lower in its column.
    const short = { left: 88, top: 32, right: 915, bottom: 403 };
    const anchor: MenuRect = { x: 12, y: 200, width: 56, height: 56 };
    const placement = placeMenuBeside({ anchor, panel, bounds: short });

    expect(placement.top).toBe(short.bottom - panel.height);
    expect(placement.top).toBeLessThanOrEqual(anchor.y + anchor.height / 2);
    expect(placement.origin).toEqual({ x: 0, y: anchor.y + 28 - placement.top });
  });

  it('never leaves its area, never covers its control, and always spans its centre', () => {
    const faults: string[] = [];
    for (const size of [{ width: 280, height: 200 }, panel, { width: 360, height: 371 }]) {
      for (const [bounds, width] of [[rail, 56], [sidebar, 192]] as const) {
        for (let y = bounds.top - 28; y <= bounds.bottom - 28; y += 13) {
          const anchor: MenuRect = { x: 12, y, width, height: 56 };
          const { left, top, origin } = placeMenuBeside({ anchor, panel: size, bounds });
          const centre = y + 28;
          const fault = left < bounds.left || left + size.width > bounds.right
            || top < bounds.top || top + size.height > bounds.bottom
            || left < anchor.x + anchor.width
            || centre < top || centre > top + size.height
            || origin.x !== 0 || origin.y !== centre - top;
          if (fault) faults.push(`${size.width}x${size.height}, control at ${y}: ${left},${top}`);
        }
      }
    }
    expect(faults).toEqual([]);
  });
});
