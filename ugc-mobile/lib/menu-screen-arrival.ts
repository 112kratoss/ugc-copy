/**
 * A screen the ☰ menu opens arrives in place, under the menu, and the menu
 * then slides away over it: you go from the menu straight to the screen.
 *
 * The menu is a Modal over the tabs, not a screen of the root Stack, so the
 * screen a row opens is pushed onto the tabs: onto Home. A push animates in
 * over the screen it covers, so with the platform's default push Home was
 * uncovered between the menu leaving and the screen arriving: on iOS the
 * screen slides in from the right with Home beside it for about 200 ms
 * (iPhone 17 Pro simulator, 2026-11-29), and on Android 13+ it starts fully
 * transparent and fades in from 50 to 130 ms over Home (react-native-screens'
 * `rns_default_enter_in`). So the screen arrives with no animation, and the
 * menu's hand-off (`lib/menu-handoff.ts`) keeps the menu up until the native
 * side reports the screen shown (`lib/root-screen-arrivals.ts`): leaving at
 * the route change, a render before the screen was drawn, the menu still slid
 * off over Home first (Pixel 9a emulator, 2026-11-29).
 *
 * Only the push goes without an animation. The root Stack takes the param off
 * once the screen has arrived (`settledMenuParams`), so Back, the iOS edge
 * swipe included, animates as every other Back does: you are then going back
 * to Home, and the menu is closed.
 */

import { noteRootScreenArrived } from './root-screen-arrivals';

/** The query parameter a menu row's push carries. */
export const MENU_ARRIVAL_PARAM = 'openedFrom';
const MENU_ARRIVAL_VALUE = 'menu';

/**
 * The menu's destinations that are root Stack screens. Profile and Credits are
 * tabs, which the menu leaves over in the same render as they arrive, and
 * Sign in is a full-screen modal with a fade of its own.
 */
export const MENU_SCREENS_ARRIVING_IN_PLACE = [
  '/invite',
  '/seller-dashboard',
  '/unlocks',
  '/settings',
  '/support',
] as const;

/** Whether a menu row's destination is a Stack screen that arrives in place. */
export function menuRowArrivesInPlace(path: string): boolean {
  return (MENU_SCREENS_ARRIVING_IN_PLACE as readonly string[]).includes(path);
}

/** The href a menu row pushes: a Stack screen carries the param, anything else goes as it is. */
export function menuRowHref(path: string): string {
  return menuRowArrivesInPlace(path) ? `${path}?${MENU_ARRIVAL_PARAM}=${MENU_ARRIVAL_VALUE}` : path;
}

/** Whether a route was pushed by a menu row and has not yet arrived. */
export function arrivingFromMenu(params: object | undefined): boolean {
  return (params as Record<string, unknown> | undefined)?.[MENU_ARRIVAL_PARAM] === MENU_ARRIVAL_VALUE;
}

/** The root Stack's animation for a route: none for a menu row's push, the Stack's own otherwise. */
export function menuArrivalAnimation<Animation extends string>(
  params: object | undefined,
  animation: Animation,
): Animation | 'none' {
  return arrivingFromMenu(params) ? 'none' : animation;
}

/**
 * The params to set once a route has arrived, taking the menu's off so its
 * Back animates; null when there is nothing to take off.
 */
export function settledMenuParams(params: object | undefined): Record<string, undefined> | null {
  return arrivingFromMenu(params) ? { [MENU_ARRIVAL_PARAM]: undefined } : null;
}

/**
 * The root Stack's `transitionEnd` for one of its screens (app/_layout.tsx),
 * after the media zoom's own note. A screen that has appeared (`closing` false:
 * react-native-screens' native `onAppear`) is reported shown, which is what a
 * menu leaving over it waits for, and a menu row's screen has its param taken
 * off, so its Back animates. A screen going away is left alone.
 */
export function noteRootScreenShown(
  event: { data?: { closing?: boolean } },
  route: { key: string; params?: object },
  navigation: { setParams(params: Record<string, undefined>): void },
): void {
  if (event.data?.closing !== false) return;
  noteRootScreenArrived(route.key);
  const settled = settledMenuParams(route.params);
  if (settled) navigation.setParams(settled);
}
