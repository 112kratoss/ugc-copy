import React, { useContext } from 'react';
import renderer from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

type Props = { children?: React.ReactNode } & Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  stack: null as null | Record<string, unknown>,
  reelClosing: { value: 0 },
  router: { canDismiss: vi.fn(() => true), dismissTo: vi.fn(), navigate: vi.fn() },
  state: undefined as unknown,
  listeners: new Set<() => void>(),
  container: {
    isReady: () => true,
    getRootState: () => mocks.state,
    addListener: (_event: string, listener: () => void) => {
      mocks.listeners.add(listener);
      return () => mocks.listeners.delete(listener);
    },
  },
}));

vi.mock('react-native', () => ({
  View: ({ children, ...props }: Props) => React.createElement('view', props, children),
  StyleSheet: { create: <T,>(styles: T) => styles, absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 } },
  Platform: { OS: 'android' },
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children, ...props }: Props) => React.createElement('animated-view', props, children) },
  useAnimatedStyle: (style: () => unknown) => style(),
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaInsetsContext: React.createContext(null),
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('@react-navigation/elements', () => ({
  Header: (props: Props) => React.createElement('js-header', props),
  HeaderBackButton: (props: Props) => React.createElement('back-button', props),
  getHeaderTitle: (options: { title?: string }, name: string) => options.title ?? name,
}));
vi.mock('expo-router', () => ({
  Stack: (props: Record<string, unknown>) => {
    mocks.stack = props;
    return null;
  },
  router: mocks.router,
  // A ref, the same object at every render, as the container's is.
  useNavigationContainerRef: () => mocks.container,
}));
vi.mock('@/components/magic-tab-bar', () => ({
  MagicTabBar: (props: Props) => React.createElement('magic-tab-bar', props),
}));
vi.mock('@/lib/zoom-underlay', () => ({ useZoomReelClosing: () => mocks.reelClosing.value === 1, ZOOM_UNDERLAY_HIDES: true }));
vi.mock('@/lib/app-shell-provider', () => ({ WindowShellContext: React.createContext(null) }));

import {
  BesideScreenFrame,
  noteRootScreenSettled,
  PushedScreenRail,
  rootStackSnapshot,
  ShellStack,
} from '../components/pushed-screen-shell';
import { AppShellContext } from '../lib/app-shell-context';
import { appShellFor, type AppShellLayout } from '../lib/app-shell-layout';
import { WindowShellContext } from '@/lib/app-shell-provider';

const SIDEBAR = appShellFor({ width: 1280, height: 800 });
const RAIL_TURNED = appShellFor({ width: 923, height: 411 }, { leftInset: 54 });
const PHONE = appShellFor({ width: 411, height: 914 });

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => {
  mounted.splice(0).forEach((tree) => renderer.act(() => tree.unmount()));
  mocks.stack = null;
  mocks.reelClosing.value = 0;
  mocks.listeners.clear();
  vi.clearAllMocks();
});

function mount(shell: AppShellLayout | null, node: React.ReactElement) {
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(<WindowShellContext.Provider value={shell}>{node}</WindowShellContext.Provider>);
  });
  mounted.push(tree);
  return tree;
}

/** The container's state as expo-router holds it: the root layout as its one route. */
function container(routes: string[], tabIndex = 2) {
  return {
    index: 0,
    routes: [{
      name: '__root',
      state: {
        index: routes.length - 1,
        routes: routes.map((name) => ({
          key: `${name}-key`,
          name,
          state: name === '(tabs)'
            ? { index: tabIndex, routes: ['index', 'creator', 'studio', 'showcase', 'pricing', 'profile'].map((tab) => ({ key: `${tab}-key`, name: tab })) }
            : undefined,
        })),
      },
    }],
  };
}

function navigateTo(routes: string[]) {
  mocks.state = container(routes);
  renderer.act(() => mocks.listeners.forEach((listener) => listener()));
}

describe("the root navigator's routes", () => {
  it('reads the root navigator under the root layout, the focused route and the tabs it holds', () => {
    expect(rootStackSnapshot(container(['(tabs)', 'creators/[username]']) as never)).toEqual({
      routes: ['(tabs)', 'creators/[username]'],
      index: 1,
      tabs: {
        index: 2,
        routes: ['index', 'creator', 'studio', 'showcase', 'pricing', 'profile'].map((name) => ({ key: `${name}-key`, name })),
      },
    });
    // A link opened with no tabs under it.
    expect(rootStackSnapshot(container(['settings']) as never)).toMatchObject({ routes: ['settings'], index: 0, tabs: null });
    expect(rootStackSnapshot(undefined)).toEqual({ routes: [], index: 0, tabs: null });
  });
});

describe('a pushed screen beside the rail or the sidebar', () => {
  function Frame() {
    const shell = useContext(AppShellContext);
    return React.createElement('frame-reader', { width: shell?.frame.width ?? null });
  }
  const frameOf = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => (node.type as unknown) === 'view').props.style;
  const readerOf = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => (node.type as unknown) === 'frame-reader').props.width;

  it('is laid out in the room the tab screens have, and told its frame', () => {
    const sidebar = mount(SIDEBAR, <BesideScreenFrame route="settings"><Frame /></BesideScreenFrame>);
    expect(frameOf(sidebar)).toEqual({ flex: 1, marginLeft: 216, marginRight: 0 });
    expect(readerOf(sidebar)).toBe(1064);
    // A phone turned with its cutout at the left: the rail runs under it.
    const turned = mount(RAIL_TURNED, <BesideScreenFrame route="creators/[username]"><Frame /></BesideScreenFrame>);
    expect(frameOf(turned)).toEqual({ flex: 1, marginLeft: 134, marginRight: 0 });
    expect(readerOf(turned)).toBe(789);
  });

  it('keeps the window on a phone and on the full-screen surfaces, in the same view', () => {
    for (const [shell, route] of [[PHONE, 'settings'], [SIDEBAR, 'viewer'], [SIDEBAR, 'onboarding'], [null, 'settings']] as const) {
      const tree = mount(shell, <BesideScreenFrame route={route}><Frame /></BesideScreenFrame>);
      expect(frameOf(tree), route).toEqual({ flex: 1 });
      expect(readerOf(tree), route).toBeNull();
    }
  });

  it('gets a header in the room where its native one would span the window, and keeps the native one on a phone', () => {
    const base = { title: 'Settings', headerShown: true };
    mount(SIDEBAR, <ShellStack screenOptions={() => base} />);
    const options = mocks.stack!.screenOptions as (args: { route: { name: string } }) => Record<string, unknown>;
    expect(options({ route: { name: 'settings' } })).toMatchObject({ ...base, header: expect.any(Function) });
    expect(options({ route: { name: 'viewer' } })).toEqual(base);

    mount(PHONE, <ShellStack screenOptions={() => base} />);
    const phoneOptions = mocks.stack!.screenOptions as (args: { route: { name: string } }) => Record<string, unknown>;
    expect(phoneOptions({ route: { name: 'settings' } })).toEqual(base);
  });

  it("draws that header in the room, with the screen's title and a back button that goes back", () => {
    mount(SIDEBAR, <ShellStack screenOptions={{}} />);
    const header = (mocks.stack!.screenOptions as (args: { route: { name: string } }) => { header: (props: unknown) => React.ReactElement })({
      route: { name: 'settings' },
    }).header;
    const goBack = vi.fn();
    const tree = mount(SIDEBAR, header({
      navigation: { goBack },
      route: { name: 'settings' },
      options: { title: 'Settings', headerTintColor: '#fff' },
      back: { title: undefined, href: undefined },
    }));
    expect(tree.root.find((node) => (node.type as unknown) === 'view').props.style).toEqual({ marginLeft: 216, marginRight: 0 });
    const jsHeader = tree.root.find((node) => (node.type as unknown) === 'js-header');
    expect(jsHeader.props).toMatchObject({ title: 'Settings', headerTintColor: '#fff', layout: { width: 1064, height: 800 } });
    const back = (jsHeader.props.headerLeft as (props: { tintColor?: string }) => React.ReactElement)({ tintColor: '#fff' });
    (back.props as { onPress: () => void }).onPress();
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it("wraps the navigator's own screen layout, the error boundary, inside the frame", () => {
    const errorLayout = vi.fn(({ children }: { children: React.ReactNode }) => React.createElement('boundary', null, children));
    mount(SIDEBAR, <ShellStack screenLayout={errorLayout as never} />);
    const layout = mocks.stack!.screenLayout as (args: Record<string, unknown>) => React.ReactElement;
    const tree = mount(SIDEBAR, layout({ route: { name: 'settings' }, children: React.createElement('page') }));
    expect(tree.root.find((node) => (node.type as unknown) === 'view').props.style).toMatchObject({ marginLeft: 216 });
    expect(tree.root.findAll((node) => (node.type as unknown) === 'boundary')).toHaveLength(1);
    expect(errorLayout).toHaveBeenCalledTimes(1);
  });
});

describe('the rail over the root navigator', () => {
  const wrapper = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => (node.type as unknown) === 'view').props;
  const bar = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => (node.type as unknown) === 'magic-tab-bar').props;

  it('stands beside a pushed screen with the tab it came from, and leaves the pushed screens for a tab pressed', () => {
    mocks.state = container(['(tabs)', 'settings']);
    const tree = mount(SIDEBAR, <PushedScreenRail />);
    expect(wrapper(tree).pointerEvents).toBe('box-none');
    expect(bar(tree).hidden).toBe(false);
    expect((bar(tree).state as { routes: { name: string }[]; index: number }).routes[2].name).toBe('studio');
    (bar(tree).navigation as { navigate: (name: string) => void }).navigate('profile');
    expect(mocks.router.dismissTo).toHaveBeenCalledWith('/(tabs)/profile');
    expect(mocks.router.navigate).toHaveBeenCalledWith('/(tabs)/profile');
  });

  it('is hidden over the tabs, which draw their own, and draws nothing on a phone', () => {
    mocks.state = container(['(tabs)']);
    const tree = mount(SIDEBAR, <PushedScreenRail />);
    expect(bar(tree).hidden).toBe(true);
    expect(wrapper(tree)).toMatchObject({ pointerEvents: 'none', accessibilityElementsHidden: true });
    mocks.state = container(['(tabs)', 'settings']);
    expect(mount(PHONE, <PushedScreenRail />).toJSON()).toBeNull();
  });

  it('covers a pop back to the tabs until the tabs are in view', () => {
    mocks.state = container(['(tabs)', 'settings']);
    const tree = mount(SIDEBAR, <PushedScreenRail />);
    navigateTo(['(tabs)']);
    expect(bar(tree).hidden).toBe(false);
    renderer.act(() => noteRootScreenSettled({ data: { closing: true } }, 'settings'));
    expect(bar(tree).hidden).toBe(false);
    renderer.act(() => noteRootScreenSettled({ data: { closing: false } }, '(tabs)'));
    expect(bar(tree).hidden).toBe(true);
  });

  it('takes no touches under a reel opened from a pushed screen, and is hidden from its push until its close begins', () => {
    mocks.state = container(['(tabs)', 'creators/[username]', 'viewer']);
    const tree = mount(SIDEBAR, <PushedScreenRail />);
    expect(bar(tree).hidden).toBe(false);
    expect(wrapper(tree).pointerEvents).toBe('none');
    // Drawn over the navigator, it would stand over the reel as it opens and rests.
    expect(wrapper(tree).style).toContainEqual({ opacity: 0 });
    // The close has begun: the screen the reel closes into comes back, the rail beside it.
    mocks.reelClosing.value = 1;
    navigateTo(['(tabs)', 'creators/[username]', 'viewer']);
    expect(wrapper(tree).style).not.toContainEqual({ opacity: 0 });
    expect(wrapper(tree).pointerEvents).toBe('none');
    // Popped, the pushed screen stands beside it, the flag still set until the next reel opens.
    navigateTo(['(tabs)', 'creators/[username]']);
    expect(wrapper(tree).style).not.toContainEqual({ opacity: 0 });
    expect(wrapper(tree).pointerEvents).toBe('box-none');
    // The next reel, before its open clears the flag: under it, hidden all the same once cleared.
    mocks.reelClosing.value = 0;
    navigateTo(['(tabs)', 'creators/[username]', 'viewer']);
    expect(wrapper(tree).style).toContainEqual({ opacity: 0 });
  });
});
