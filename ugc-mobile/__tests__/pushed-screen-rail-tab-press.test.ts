import { describe, expect, it } from 'vitest';

import { rootStackRouter, type StackRouterAction, type StackState } from './mocks/expo-stack-router';

// A tab pressed on the rail beside a pushed screen (W7; review of #1035,
// finding 1), through the router the app's root `Stack` runs on: React
// Navigation's StackRouter with Expo Router's override over it.
//
// `expo-router/testing-library` is not used here: it is built for Jest and a
// real native tree, and this suite runs under Vitest with React Native stood
// in. So the press is held in two halves:
// - here, the action the press dispatches;
// - in `pushed-screen-shell.test.tsx`, that the press sends that action alone
//   (`router.dismissTo`, never a `navigate` after it).
//
// `router.dismissTo('/(tabs)/profile')` from a pushed screen dispatches this at
// the root stack: Expo Router's `getNavigateAction` finds the root stack as the
// navigator where the href and the state part ways, and names the tab as the
// tabs' nested screen.
const popToProfile = {
  type: 'POP_TO',
  payload: { name: '(tabs)', params: { screen: 'profile', params: {} } },
} as unknown as StackRouterAction;

const ROUTE_NAMES = ['(tabs)', 'creators/[username]', 'settings', 'search', 'edit-profile', 'payout-request', 'viewer'];

function rootStack(...names: string[]): StackState {
  return {
    stale: false,
    type: 'stack',
    key: 'root-stack',
    index: names.length - 1,
    routeNames: ROUTE_NAMES,
    routes: names.map((name, at) => ({ key: `${name}-${at}`, name })),
    preloadedRoutes: [],
  } as StackState;
}

describe("a tab pressed on the rail beside a pushed screen, through the root stack's router", () => {
  const { router } = rootStackRouter();
  const apply = (state: StackState, action: StackRouterAction) =>
    router.getStateForAction(state, action, { routeNames: state.routeNames, routeParamList: {}, routeGetIdList: {} }) as StackState | null;

  it('pops to the tabs already in the stack, keeps that one navigator, and names the tab pressed as its screen', () => {
    for (const pushed of [['creators/[username]'], ['settings'], ['creators/[username]', 'search']]) {
      const next = apply(rootStack('(tabs)', ...pushed), popToProfile)!;
      expect(next.routes.map((route) => route.name), pushed.join(' > ')).toEqual(['(tabs)']);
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
    const navigate = { type: 'NAVIGATE', payload: { name: '(tabs)', params: { screen: 'profile', params: {} } } } as unknown as StackRouterAction;
    expect(apply(guarded, navigate)!.routes.map((route) => route.name)).toEqual(['(tabs)', 'edit-profile', '(tabs)']);
    // The pop the guard lets through on Discard: one tabs navigator, the form gone.
    expect(apply(guarded, popToProfile)!.routes.map((route) => route.name)).toEqual(['(tabs)']);
  });
});
