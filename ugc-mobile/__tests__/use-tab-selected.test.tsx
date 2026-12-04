(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import {
  BaseNavigationContainer,
  createNavigationContainerRef,
  createNavigatorFactory,
  useIsFocused,
  useNavigationBuilder,
  type ParamListBase,
} from '@react-navigation/core';
import { StackRouter, TabRouter } from '@react-navigation/routers';
import React from 'react';
import renderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

// `@react-navigation/native` hands on these hooks from the core, which imports
// nothing of React Native, so the hook is read here against real routers.
vi.mock('@react-navigation/native', async () => {
  const core = await vi.importActual<typeof import('@react-navigation/core')>('@react-navigation/core');
  return { useRoute: core.useRoute, useNavigationState: core.useNavigationState };
});

import { useTabSelected } from '../lib/use-tab-selected';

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

describe('useTabSelected', () => {
  it("tells another tab chosen from a screen pushed over the tabs, which focus cannot", () => {
    // The app's shape: a root stack whose first screen holds the tabs, a post's
    // page pushed on that stack over them.
    const navigation = createNavigationContainerRef<ParamListBase>();
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(
        <BaseNavigationContainer ref={navigation}>
          <Stack.Navigator>
            <Stack.Screen name="(tabs)" component={TabsScreen} />
            <Stack.Screen name="post" component={PostPage} />
          </Stack.Navigator>
        </BaseNavigationContainer>,
      );
    });
    const now = () => ({ selected: home.selected.at(-1), focused: home.focused.at(-1) });
    expect(now()).toEqual({ selected: true, focused: true });

    // A post's page opened from Home's feed: Home is out of focus, its tab still chosen.
    renderer.act(() => navigation.navigate('post'));
    expect(now()).toEqual({ selected: true, focused: false });
    renderer.act(() => navigation.goBack());
    expect(now()).toEqual({ selected: true, focused: true });

    // Another tab chosen: out of focus, and its tab no longer chosen.
    renderer.act(() => navigation.navigate('(tabs)', { screen: 'showcase' }));
    expect(now()).toEqual({ selected: false, focused: false });
    // A post's page pushed over that tab changes nothing for Home.
    renderer.act(() => navigation.navigate('post'));
    expect(now()).toEqual({ selected: false, focused: false });
    renderer.act(() => navigation.goBack());

    // Home's tab chosen again.
    renderer.act(() => navigation.navigate('(tabs)', { screen: 'index' }));
    expect(now()).toEqual({ selected: true, focused: true });

    renderer.act(() => tree!.unmount());
  });
});
