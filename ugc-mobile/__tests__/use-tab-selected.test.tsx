(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import { routerCore } from './fixtures/router-core';

// The hook reads Expo Router 58's React Navigation core, whose contexts its
// navigators provide: here the installed router's own core and routers, loaded
// in Node (`fixtures/router-core.ts`).
vi.mock('@/lib/navigation-hooks', async () => {
  const { routerCore: core } = await import('./fixtures/router-core');
  return { useRoute: core().useRoute };
});
vi.mock('expo-router/react-navigation', async () => {
  const { routerCore: core } = await import('./fixtures/router-core');
  return { useNavigationState: core().useNavigationState };
});

import { useTabSelected } from '../lib/use-tab-selected';

const {
  BaseNavigationContainer,
  createNavigationContainerRef,
  createNavigatorFactory,
  RemovalPreventionProvider,
  RoutingQueueProvider,
  StackRouter,
  TabRouter,
  useIsFocused,
  useNavigationBuilder,
} = routerCore();

type NavigatorProps = { children: React.ReactNode; initialRouteName?: string };

// Navigators that keep every screen mounted, as the app's native stack and
// tabs keep the screens under the one in front.
function TabsNavigator(props: NavigatorProps) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(TabRouter, props);
  return (
    <NavigationContent>
      {state.routes.map((route) => <React.Fragment key={route.key}>{descriptors[route.key].render()}</React.Fragment>)}
    </NavigationContent>
  );
}

function StackNavigator(props: NavigatorProps) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, props);
  return (
    <NavigationContent>
      {state.routes.map((route) => <React.Fragment key={route.key}>{descriptors[route.key].render()}</React.Fragment>)}
    </NavigationContent>
  );
}

const Tabs = createNavigatorFactory(TabsNavigator)();
const Stack = createNavigatorFactory(StackNavigator)();

// What Home's screen last read: its tab chosen, and its focus.
const home = { selected: [] as boolean[], focused: [] as boolean[] };

function Home() {
  home.selected.push(useTabSelected());
  home.focused.push(useIsFocused());
  return null;
}
const Explore = () => null;
const PostPage = () => null;

function TabsScreen() {
  return (
    <Tabs.Navigator>
      <Tabs.Screen name="index" component={Home} />
      <Tabs.Screen name="showcase" component={Explore} />
    </Tabs.Navigator>
  );
}

const SEEDED_STATE = {
  stale: false as const,
  type: 'stack',
  key: 'root-stack',
  index: 0,
  routeKeySeq: 1,
  routeNames: ['(tabs)', 'post'],
  routes: [{
    key: '(tabs)-1',
    name: '(tabs)',
    state: {
      stale: false as const,
      type: 'tab',
      key: 'tabs',
      index: 0,
      routeKeySeq: 2,
      routeNames: ['index', 'showcase'],
      routes: [{ key: 'index-1', name: 'index' }, { key: 'showcase-2', name: 'showcase' }],
      history: [{ type: 'route' as const, key: 'index-1' }],
    },
  }],
};

describe('useTabSelected', () => {
  it("tells another tab chosen from a screen pushed over the tabs, which focus cannot", () => {
    // The app's shape: a root stack whose first screen holds the tabs, a post's
    // page pushed on that stack over them.
    const navigation = createNavigationContainerRef<Record<string, object | undefined>>();
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(
        <RoutingQueueProvider>
          <RemovalPreventionProvider>
            {/* Expo Router 58 seeds every mounted navigator's state before it draws them. */}
            <BaseNavigationContainer ref={navigation} initialState={SEEDED_STATE}>
              <Stack.Navigator>
                <Stack.Screen name="(tabs)" component={TabsScreen} />
                <Stack.Screen name="post" component={PostPage} />
              </Stack.Navigator>
            </BaseNavigationContainer>
          </RemovalPreventionProvider>
        </RoutingQueueProvider>,
      );
    });
    const now = () => ({ selected: home.selected.at(-1), focused: home.focused.at(-1) });
    // A tab chosen, as the tab bar's press does: Expo Router 58's core no longer
    // reads a nested screen from params (`navigate('(tabs)', { screen })`), its
    // global state does, so the action goes to the tabs themselves.
    const chooseTab = (name: string) => navigation.dispatch({ type: 'NAVIGATE', payload: { name }, target: 'tabs' });
    expect(now()).toEqual({ selected: true, focused: true });

    // A post's page opened from Home's feed: Home is out of focus, its tab still chosen.
    renderer.act(() => navigation.navigate('post'));
    expect(now()).toEqual({ selected: true, focused: false });
    renderer.act(() => navigation.goBack());
    expect(now()).toEqual({ selected: true, focused: true });

    // Another tab chosen: out of focus, and its tab no longer chosen.
    renderer.act(() => chooseTab('showcase'));
    expect(now()).toEqual({ selected: false, focused: false });
    // A post's page pushed over that tab changes nothing for Home.
    renderer.act(() => navigation.navigate('post'));
    expect(now()).toEqual({ selected: false, focused: false });
    renderer.act(() => navigation.goBack());

    // Home's tab chosen again.
    renderer.act(() => chooseTab('index'));
    expect(now()).toEqual({ selected: true, focused: true });

    renderer.act(() => tree!.unmount());
  });
});
