import { describe, expect, it } from 'vitest';

import { rootStackAfter, rootStackOf, type RootStackState } from './fixtures/root-stack-router';

// A tab pressed on the rail beside a pushed screen (W7; review of #1035,
// finding 1), through the router the app's root `Stack` runs on since Expo
// Router 58: React Navigation's StackRouter extended with Expo Router's own
// (`expo-router/build/layouts/stack-router.js`, `fixtures/root-stack-router.ts`).
//
// `expo-router/testing-library` is not used here: it is built for Jest and a
// real native tree, and this suite runs under Vitest with React Native stood
// in. So the press is held in two halves:
// - here, the action the press dispatches;
// - in `pushed-screen-shell.test.tsx`, that the press sends that action alone
//   (`router.dismissTo`, never a `navigate` after it).
//
// `router.dismissTo('/(tabs)/profile')` from a pushed screen dispatches this at
// the root stack (`dismissToImpl` in `expo-router/build/global-state/router.js`
// sends the link as `POP_TO`): Expo Router finds the root stack as the
// navigator where the href and the state part ways, and names the tab as the
// tabs' nested screen.
const popToProfile = {
  type: 'POP_TO',
  payload: { name: '(tabs)', params: { screen: 'profile', params: {} } },
};

const ROUTE_NAMES = ['(tabs)', 'creators/[username]', 'settings', 'search', 'edit-profile', 'payout-request', 'viewer'];

function rootStack(...names: string[]): RootStackState {
  return rootStackOf('root-stack', ROUTE_NAMES, names.map((name, at) => ({ key: `${name}-${at}`, name })));
}

describe("a tab pressed on the rail beside a pushed screen, through the root stack's router", () => {
  it('pops to the tabs already in the stack, keeps that one navigator, and names the tab pressed as its screen', () => {
    for (const pushed of [['creators/[username]'], ['settings'], ['creators/[username]', 'search']]) {
      const next = rootStackAfter(rootStack('(tabs)', ...pushed), popToProfile)!;
      expect(next.routes.slice(0, next.index + 1).map((route) => route.name), pushed.join(' > ')).toEqual(['(tabs)']);
      // The same route, so the tabs keep every tab's state and scroll; React
      // Navigation hands `screen` to the tabs' own navigator, which selects it.
      expect(next.routes[0].key).toBe('(tabs)-0');
      expect(next.routes[0].params).toEqual({ screen: 'profile', params: {} });
    }
  });

  // A leave guard (`usePreventRemove`: edit profile's unsaved changes, a payout
  // request being sent) stops the pop whole, and the state stays as it was.
  // The press used to navigate after it: on that unchanged state the navigate
  // pushed a second tabs navigator over the guarded screen. The press now sends
  // the pop alone, and the guard's own Discard dispatches it again.
  it('pushed a second tabs navigator for the navigate that followed a pop a leave guard stopped', () => {
    const guarded = rootStack('(tabs)', 'edit-profile');
    const navigate = { type: 'NAVIGATE', payload: { name: '(tabs)', params: { screen: 'profile', params: {} } } };
    const navigated = rootStackAfter(guarded, navigate)!;
    expect(navigated.routes.slice(0, navigated.index + 1).map((route) => route.name)).toEqual(['(tabs)', 'edit-profile', '(tabs)']);
    // The pop the guard lets through on Discard: one tabs navigator, the form gone.
    const popped = rootStackAfter(guarded, popToProfile)!;
    expect(popped.routes.slice(0, popped.index + 1).map((route) => route.name)).toEqual(['(tabs)']);
  });
});
