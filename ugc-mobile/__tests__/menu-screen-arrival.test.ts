import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MENU_ARRIVAL_PARAM,
  MENU_SCREENS_ARRIVING_IN_PLACE,
  arrivingFromMenu,
  menuArrivalAnimation,
  menuRowHref,
  noteRootScreenShown,
  settledMenuParams,
} from '../lib/menu-screen-arrival';
import { resetRootScreenArrivals, rootScreenHasArrived } from '../lib/root-screen-arrivals';

const appDir = join(__dirname, '..', 'app');
const rootLayout = readFileSync(join(appDir, '_layout.tsx'), 'utf8');

/** The root Stack's `<Stack.Screen name="…" … />` element for a route, or null. */
function rootStackScreen(name: string): string | null {
  const start = rootLayout.indexOf(`<Stack.Screen name="${name}"`);
  if (start === -1) return null;
  return rootLayout.slice(start, rootLayout.indexOf('/>', start) + 2);
}

/**
 * The owner's recording (iPhone 17 Pro simulator, 2026-11-29): ☰ → Settings and
 * ☰ → Recipe Sales showed Home between the menu leaving and the screen sliding
 * in, and Android's default push fades the screen in over Home the same way.
 */
describe('menu screens arrive in place', () => {
  it('pushes a Stack screen with the arrival param', () => {
    expect(menuRowHref('/settings')).toBe('/settings?openedFrom=menu');
    expect(menuRowHref('/seller-dashboard')).toBe('/seller-dashboard?openedFrom=menu');
  });

  it('pushes tabs and Sign in as they are', () => {
    // Tabs keep their params, and the menu already leaves over a tab in the
    // render it arrives in; Sign in is a full-screen modal with its own fade.
    expect(menuRowHref('/profile')).toBe('/profile');
    expect(menuRowHref('/pricing')).toBe('/pricing');
    expect(menuRowHref('/auth')).toBe('/auth');
  });

  it('opens a menu push with no animation and every other push with the Stack\'s own', () => {
    expect(menuArrivalAnimation({ [MENU_ARRIVAL_PARAM]: 'menu' }, 'default')).toBe('none');
    expect(menuArrivalAnimation({}, 'default')).toBe('default');
    expect(menuArrivalAnimation(undefined, 'default')).toBe('default');
    expect(menuArrivalAnimation({ [MENU_ARRIVAL_PARAM]: 'notification' }, 'default')).toBe('default');
  });

  it('takes the param off once the screen has arrived, so its Back animates', () => {
    expect(settledMenuParams({ [MENU_ARRIVAL_PARAM]: 'menu', tab: 'chat' })).toEqual({ [MENU_ARRIVAL_PARAM]: undefined });
    expect(arrivingFromMenu({ [MENU_ARRIVAL_PARAM]: undefined, tab: 'chat' })).toBe(false);
    expect(settledMenuParams({ tab: 'chat' })).toBeNull();
    expect(settledMenuParams(undefined)).toBeNull();
  });

  it('lists only root Stack screens, none with an animation of its own', () => {
    for (const path of MENU_SCREENS_ARRIVING_IN_PLACE) {
      const name = path.slice(1);
      expect(existsSync(join(appDir, `${name}.tsx`)), `${path} is a root route`).toBe(true);
      expect(existsSync(join(appDir, '(tabs)', `${name}.tsx`)), `${path} is not a tab`).toBe(false);
      const screen = rootStackScreen(name);
      expect(screen, `${path} is declared on the root Stack`).not.toBeNull();
      // A screen's own `animation` outranks screenOptions and would push it as before.
      expect(screen, `${path} takes the Stack's animation`).not.toMatch(/animation\s*:/);
    }
  });

  it('is read by the root Stack\'s options and listeners, after the media zoom\'s note', () => {
    expect(rootLayout).toMatch(/screenOptions=\{\(\{ route \}\) => \(\{[\s\S]*?menuArrivalAnimation\(route\.params, 'default'\)/);
    // The media zoom hears every transition end, closing ones included, before
    // this one; then the rail beside pushed screens, which waits for the tabs (W7).
    expect(rootLayout).toMatch(/transitionEnd: \(event\) => \{\s*noteRootScreenTransitionEnd\(event\);\s*noteRootScreenShown\(event, route, navigation\);\s*noteRootScreenSettled\(event, route\.name\);\s*\}/);
  });
});

describe('the root Stack\'s transition end', () => {
  beforeEach(() => {
    resetRootScreenArrivals();
  });

  const menuRoute = { key: 'settings-key', params: { [MENU_ARRIVAL_PARAM]: 'menu' } };

  it('reports a screen that has appeared, and takes a menu row\'s param off', () => {
    const navigation = { setParams: vi.fn() };

    noteRootScreenShown({ data: { closing: false } }, menuRoute, navigation);

    expect(rootScreenHasArrived('settings-key')).toBe(true);
    expect(navigation.setParams).toHaveBeenCalledWith({ [MENU_ARRIVAL_PARAM]: undefined });
  });

  it('reports any screen shown, and leaves the params of one the menu did not open', () => {
    const navigation = { setParams: vi.fn() };

    noteRootScreenShown({ data: { closing: false } }, { key: 'post-key', params: { id: 'p1' } }, navigation);

    expect(rootScreenHasArrived('post-key')).toBe(true);
    expect(navigation.setParams).not.toHaveBeenCalled();
  });

  it('leaves a screen that is going away alone', () => {
    const navigation = { setParams: vi.fn() };

    noteRootScreenShown({ data: { closing: true } }, menuRoute, navigation);
    noteRootScreenShown({}, menuRoute, navigation);

    expect(rootScreenHasArrived('settings-key')).toBe(false);
    expect(navigation.setParams).not.toHaveBeenCalled();
  });
});
