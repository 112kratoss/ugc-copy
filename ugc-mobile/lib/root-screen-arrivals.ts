/**
 * The root Stack screens that have appeared on screen, by route key: the root
 * Stack tells it from each screen's `transitionEnd` (app/_layout.tsx), which
 * react-native-screens emits from the native side once the screen is shown
 * (`onAppear`), not when JS has asked for it.
 *
 * That difference is what a menu leaving over a pushed screen waits on
 * (`lib/menu-handoff.ts`). The route in the navigation state changes in JS a
 * render after the push; the native screen is drawn later still. Leaving at
 * the route change, the ☰ menu slid away over Home and Home stood bare for two
 * frames before Settings was drawn, about 115 ms in all (Pixel 9a emulator,
 * 2026-11-29).
 *
 * Only the last few keys are kept: a hand-off asks about the screen it pushed
 * a moment ago, and a route key is never reused.
 */
const ARRIVALS_KEPT = 16;

const arrived: string[] = [];
const listeners = new Set<() => void>();

export function noteRootScreenArrived(routeKey: string): void {
  if (arrived.includes(routeKey)) return;
  arrived.push(routeKey);
  if (arrived.length > ARRIVALS_KEPT) arrived.shift();
  for (const listener of [...listeners]) listener();
}

export function rootScreenHasArrived(routeKey: string | undefined): boolean {
  return routeKey !== undefined && arrived.includes(routeKey);
}

export function subscribeRootScreenArrivals(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** For tests: forgets every arrival. */
export function resetRootScreenArrivals(): void {
  arrived.length = 0;
}
