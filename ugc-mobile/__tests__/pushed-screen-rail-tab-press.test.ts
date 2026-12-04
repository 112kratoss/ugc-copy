import { describe, expect, it } from 'vitest';

import { tabRouteHref } from '@/lib/app-shell-layout';

import {
  afterHref,
  focusedTab,
  launchState,
  removedRouteKeys,
  rootStackIn,
  stackNames,
  tabsIn,
  type TreeState,
} from './fixtures/app-route-tree';
import { rootStackAfter, type RootStackState } from './fixtures/root-stack-router';

// A tab pressed on the rail beside a pushed screen (W7; review of #1035,
// finding 1), through Expo Router 58's own navigation over this app's routes
// (`fixtures/app-route-tree.ts`). The press calls
// `router.dismissTo(tabRouteHref(tab))` (`goToTab` in
// `components/pushed-screen-shell.tsx`; that it sends that call alone is
// `pushed-screen-shell.test.tsx`'s); the router resolves the href into the
// action it dispatches, and the app's root stack and tabs reduce it.
//
// Nothing here writes the action. Router 55 named the tab as `params.screen`;
// Router 58 carries the tabs' next state in `payload.state` and reads no
// `screen`, and the test that wrote the old form passed against a router that
// ignores it (REVIEW-1039, finding 9).

/** Home, Explore opened, then a screen pushed over the tabs. */
function pushedOverExplore(...hrefs: string[]): TreeState {
  let state = afterHref(launchState(), tabRouteHref('showcase'), 'NAVIGATE').state;
  for (const href of hrefs) state = afterHref(state, href, 'PUSH').state;
  return state;
}

describe('a tab pressed on the rail beside a pushed screen, through Expo Router 58', () => {
  const tabs = tabsIn(launchState()).routeNames;

  it('knows the six tabs the rail shows', () => {
    expect([...tabs].sort()).toEqual(['creator', 'index', 'pricing', 'profile', 'showcase', 'studio']);
  });

  it.each(tabs)('takes the pushed screen away and opens %s in the tabs already under it', (tab) => {
    const before = pushedOverExplore('/settings');
    expect(stackNames(before)).toEqual(['(tabs)', 'settings']);
    const explore = tabsIn(before).routes.find((route) => route.name === 'showcase')!;

    const { action, state } = afterHref(before, tabRouteHref(tab), 'POP_TO');

    // The one tabs navigator, the same route: every tab keeps its state and scroll.
    expect(stackNames(state)).toEqual(['(tabs)']);
    expect(rootStackIn(state).routes[0].key).toBe(rootStackIn(before).routes[0].key);
    expect(focusedTab(state)).toBe(tab);
    expect(tabsIn(state).routes.find((route) => route.name === 'showcase')?.key).toBe(explore.key);
    // The form Router 58 sends: the tab in the tabs' next state, nothing in `params`.
    expect(action.type).toBe('POP_TO');
    expect(action.payload.name).toBe('(tabs)');
    expect(action.payload.params).not.toHaveProperty('screen');
    expect(action.payload.state?.routes[action.payload.state.index].name).toBe(tab);
  });

  it('takes away every screen pushed over the tabs', () => {
    const before = pushedOverExplore('/creators/someone', '/search');
    expect(stackNames(before)).toEqual(['(tabs)', 'creators/[username]', 'search']);
    const { state } = afterHref(before, tabRouteHref('profile'), 'POP_TO');
    expect(stackNames(state)).toEqual(['(tabs)']);
    expect(focusedTab(state)).toBe('profile');
  });

  it('would leave the tabs where they were with the Router 55 action the old test wrote', () => {
    const before = pushedOverExplore('/settings');
    const router55 = { type: 'POP_TO', payload: { name: '(tabs)', params: { screen: 'profile', params: {} } } };
    const stack = rootStackAfter(rootStackIn(before) as unknown as RootStackState, router55)!;
    expect(stack.routes.slice(0, stack.index + 1).map((route) => route.name)).toEqual(['(tabs)']);
    const tabsAfter = stack.routes[0].state as unknown as TreeState;
    expect(tabsAfter.routes[tabsAfter.index].name).toBe('showcase');
  });

  // A leave guard (`usePreventRemove`: edit profile's unsaved changes, a payout
  // request being sent) stops an action that would take its route away, and
  // the state stays as it was. The press used to navigate after its pop: on
  // that unchanged state the navigate pushed a second tabs navigator over the
  // guarded screen. The press now sends the pop alone, and the guard's own
  // Discard dispatches it again.
  it('pushed a second tabs navigator for the navigate that followed a pop a leave guard stopped', () => {
    const guarded = afterHref(launchState(), '/edit-profile', 'PUSH').state;
    const form = rootStackIn(guarded).routes[1];
    expect(form.name).toBe('edit-profile');

    const popped = afterHref(guarded, tabRouteHref('profile'), 'POP_TO').state;
    expect(removedRouteKeys(guarded, popped)).toContain(form.key);
    expect(stackNames(popped)).toEqual(['(tabs)']);
    expect(focusedTab(popped)).toBe('profile');

    const navigated = afterHref(guarded, tabRouteHref('profile'), 'NAVIGATE').state;
    expect(removedRouteKeys(guarded, navigated)).toEqual([]);
    expect(stackNames(navigated)).toEqual(['(tabs)', 'edit-profile', '(tabs)']);
  });
});
