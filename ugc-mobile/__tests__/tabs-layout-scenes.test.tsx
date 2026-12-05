import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The tabs layout puts each tab screen beside the rail or the sidebar, and a
 * route that covers the navigation (Create) over them (foldables and tablets
 * plan, W1; PR #1021's review, finding 1). Drawn with the real shell provider,
 * so the window's size, its left inset and the stored sidebar choice reach the
 * scene the way they do on a device; the navigator and the bar are doubles that
 * hand back what the layout gives them.
 */

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

const screen = vi.hoisted(() => ({ width: 411, height: 923 }));
const insets = vi.hoisted(() => ({ top: 24, bottom: 24, left: 0, right: 0 }));
const captured = vi.hoisted(() => ({ tabs: null as null | Record<string, unknown> }));
const storage = vi.hoisted(() => new Map<string, string>());

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 0.5 },
  useWindowDimensions: () => ({ width: screen.width, height: screen.height, scale: 3, fontScale: 1 }),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => insets,
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      storage.set(key, value);
    },
  },
}));

vi.mock('expo-router', () => ({
  useNavigation: () => ({ isFocused: () => true, addListener: () => () => {} }),
}));

// Expo Router 58 keeps the JavaScript tabs the layout uses at `expo-router/js-tabs`.
vi.mock('expo-router/js-tabs', () => {
  function Tabs(props: MockProps) {
    captured.tabs = props;
    return React.createElement('tabs', null, props.children);
  }
  Tabs.Screen = ({ name }: { name: string }) => React.createElement('tab-screen', { name });
  return { Tabs };
});

vi.mock('@/components/app-error-boundary', () => ({ screenErrorLayout: () => null }));

vi.mock('@/components/magic-tab-bar', () => ({
  MagicTabBar: (props: MockProps) => React.createElement('magic-tab-bar', props),
}));

vi.mock('@/lib/motion', () => ({ useReducedMotion: () => false }));

vi.mock('@/lib/theme-context', async () => {
  const { themes } = await import('../lib/theme');
  return { useAppTheme: () => themes.dark };
});

import TabLayout from '../app/(tabs)/_layout';
import { TAB_ROUTES_COVERING_NAVIGATION } from '../lib/app-shell-layout';
import { resetSidebarPreferenceForTests } from '../lib/sidebar-preference';
import { themes } from '../lib/theme';

type SceneOptions = { sceneStyle?: { marginLeft?: number; marginRight?: number; backgroundColor?: string } };
type ScreenOptions = (args: { route: { name: string; key: string } }) => SceneOptions;
type TabBar = (props: { state: { index: number; routes: { name: string; key: string }[] } }) => React.ReactElement<{ hidden: boolean }>;

const mounted: renderer.ReactTestRenderer[] = [];

function renderTabs(window: { width: number; height: number }, { leftInset = 0, rightInset = 0, folded = false } = {}) {
  screen.width = window.width;
  screen.height = window.height;
  insets.left = leftInset;
  insets.right = rightInset;
  resetSidebarPreferenceForTests({ folded });
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<TabLayout />);
  });
  mounted.push(tree);
  const routes = tree.root.findAll((node) => String(node.type) === 'tab-screen').map((node) => node.props.name as string);
  const screenOptions = captured.tabs!.screenOptions as ScreenOptions;
  const tabBar = captured.tabs!.tabBar as TabBar;
  const navigationRoutes = routes.map((name) => ({ name, key: `${name}-key` }));
  return {
    routes,
    sceneStyle: (name: string) => screenOptions({ route: { name, key: `${name}-key` } }).sceneStyle ?? {},
    /** Whether the bar is hidden while this route is the focused one. */
    barHidden: (name: string) => tabBar({ state: { index: routes.indexOf(name), routes: navigationRoutes } }).props.hidden,
  };
}

/** Each route's scene margin at the left, by route. */
function margins(tabs: ReturnType<typeof renderTabs>) {
  return Object.fromEntries(tabs.routes.map((route) => [route, tabs.sceneStyle(route).marginLeft ?? 0]));
}

describe('the tabs layout', () => {
  beforeEach(() => {
    storage.clear();
    captured.tabs = null;
  });

  afterEach(() => {
    act(() => {
      for (const tree of mounted.splice(0)) tree.unmount();
    });
    resetSidebarPreferenceForTests();
  });

  // W8: the iPhone Duo's 84pt on the right (C5), a phone turned with its
  // camera cutout to the right. The scene stops at the inset; Create, which
  // covers the navigation, keeps the window and clears it itself.
  it("stops every tab screen but Create at the window's right inset, and draws a phone's scenes as before", () => {
    const rights = (tabs: ReturnType<typeof renderTabs>) => Object.fromEntries(tabs.routes.map((route) => [route, tabs.sceneStyle(route).marginRight ?? 0]));
    expect(rights(renderTabs({ width: 466, height: 920 }, { rightInset: 84 }))).toEqual({
      index: 84, creator: 0, studio: 84, showcase: 84, pricing: 84, profile: 84,
    });
    const turned = renderTabs({ width: 923, height: 411 }, { rightInset: 48 });
    expect(rights(turned)).toEqual({ index: 48, creator: 0, studio: 48, showcase: 48, pricing: 48, profile: 48 });
    expect(turned.sceneStyle('index')).toEqual({ backgroundColor: themes.dark.colors.background, marginLeft: 80, marginRight: 48 });
    expect(renderTabs({ width: 411, height: 923 }).sceneStyle('index')).toEqual({ backgroundColor: themes.dark.colors.background });
  });

  it('draws the tab routes the shell is laid out around', () => {
    expect(renderTabs({ width: 1280, height: 800 }).routes).toEqual(['index', 'creator', 'studio', 'showcase', 'pricing', 'profile']);
  });

  it('takes nothing from the side of any tab screen beside the dock (a phone upright, 411 × 923)', () => {
    expect(margins(renderTabs({ width: 411, height: 923 }))).toEqual({
      index: 0, creator: 0, studio: 0, showcase: 0, pricing: 0, profile: 0,
    });
  });

  it('starts every tab screen but Create where the rail ends (an unfolded foldable, 701 × 841)', () => {
    expect(margins(renderTabs({ width: 701, height: 841 }))).toEqual({
      index: 80, creator: 0, studio: 80, showcase: 80, pricing: 80, profile: 80,
    });
  });

  it('starts every tab screen but Create where the sidebar ends, and where the rail ends once it is folded (1280 × 800)', () => {
    expect(margins(renderTabs({ width: 1280, height: 800 }))).toEqual({
      index: 216, creator: 0, studio: 216, showcase: 216, pricing: 216, profile: 216,
    });
    expect(margins(renderTabs({ width: 1280, height: 800 }, { folded: true }))).toEqual({
      index: 80, creator: 0, studio: 80, showcase: 80, pricing: 80, profile: 80,
    });
  });

  it('counts the left inset the rail runs under (a phone held sideways, its cutout at the left, 923 × 411)', () => {
    expect(margins(renderTabs({ width: 923, height: 411 }, { leftInset: 52 }))).toEqual({
      index: 132, creator: 0, studio: 132, showcase: 132, pricing: 132, profile: 132,
    });
  });

  it('keeps the screens\' own background on every scene', () => {
    const tabs = renderTabs({ width: 1280, height: 800 });
    for (const route of tabs.routes) {
      expect(tabs.sceneStyle(route).backgroundColor, route).toBe(themes.dark.colors.background);
    }
  });

  it('hides the navigation over Create and nowhere else, beside the dock, the rail and the sidebar', () => {
    for (const window of [{ width: 411, height: 923 }, { width: 701, height: 841 }, { width: 1280, height: 800 }]) {
      const tabs = renderTabs(window);
      expect(Object.fromEntries(tabs.routes.map((route) => [route, tabs.barHidden(route)])), `${window.width}`).toEqual({
        index: false, creator: true, studio: false, showcase: false, pricing: false, profile: false,
      });
    }
  });

  it('reads one list of the routes that cover the navigation for the scene and for the bar', () => {
    // The same list holds each covering route to drawing `CoversNavigation`
    // (`__tests__/tab-screens-read-content-frame.test.ts`), so a route cannot
    // cover in one place and not in the others.
    const tabs = renderTabs({ width: 1280, height: 800 });
    const covering = [...TAB_ROUTES_COVERING_NAVIGATION].sort();
    expect(tabs.routes.filter((route) => !tabs.sceneStyle(route).marginLeft).sort()).toEqual(covering);
    expect(tabs.routes.filter((route) => tabs.barHidden(route)).sort()).toEqual(covering);
  });
});
