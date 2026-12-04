import React, { useContext } from 'react';
import renderer from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

type Props = { children?: React.ReactNode } & Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  stack: null as null | Record<string, unknown>,
  platform: { OS: 'android' as 'android' | 'ios', Version: 34 as number | string },
  tabBarRenders: 0,
  // The reel's close flag, a store its readers subscribe to, as `lib/zoom-underlay.ts`'s is.
  reelClosing: { value: 0, listeners: new Set<() => void>() },
  window: { width: 923, height: 411, scale: 1, fontScale: 1 },
  router: { canDismiss: vi.fn(() => true), dismissTo: vi.fn(), navigate: vi.fn(), replace: vi.fn() },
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
  Platform: mocks.platform,
  useWindowDimensions: () => mocks.window,
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children, ...props }: Props) => React.createElement('animated-view', props, children) },
  useAnimatedStyle: (style: () => unknown) => style(),
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaInsetsContext: React.createContext(null),
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('expo-router/react-navigation', () => ({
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
  MagicTabBar: (props: Props) => {
    mocks.tabBarRenders += 1;
    return React.createElement('magic-tab-bar', props);
  },
}));
vi.mock('@/lib/zoom-underlay', () => ({
  useZoomReelClosing: () => React.useSyncExternalStore(
    (listener: () => void) => {
      mocks.reelClosing.listeners.add(listener);
      return () => mocks.reelClosing.listeners.delete(listener);
    },
    () => mocks.reelClosing.value === 1,
  ),
  ZOOM_UNDERLAY_HIDES: true,
}));

function setReelClosing(closing: boolean) {
  renderer.act(() => {
    mocks.reelClosing.value = closing ? 1 : 0;
    mocks.reelClosing.listeners.forEach((listener) => listener());
  });
}
vi.mock('@/lib/app-shell-provider', () => ({ WindowShellContext: React.createContext(null) }));

import {
  BesideScreenFrame,
  noteRootScreenSettled,
  PushedScreenRail,
  rootStackSnapshot,
  ShellStack,
} from '../components/pushed-screen-shell';
import { SideInsetArea } from '../components/side-inset-area';
import { AppShellContext } from '../lib/app-shell-context';
import { appShellFor, ROOM_EDGE_SWIPE_WIDTH, type AppShellLayout } from '../lib/app-shell-layout';
import { SideInsetsContext } from '../lib/side-insets-context';
import { useScreenSideInsets } from '../lib/use-content-frame';
import { useReadableColumn } from '../lib/use-readable-column';
import { WindowShellContext } from '@/lib/app-shell-provider';

const SIDEBAR = appShellFor({ width: 1280, height: 800 });
const RAIL_TURNED = appShellFor({ width: 923, height: 411 }, { leftInset: 54 });
const PHONE = appShellFor({ width: 411, height: 914 });

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => {
  mounted.splice(0).forEach((tree) => renderer.act(() => tree.unmount()));
  mocks.stack = null;
  mocks.platform.OS = 'android';
  mocks.platform.Version = 34;
  mocks.tabBarRenders = 0;
  mocks.reelClosing.value = 0;
  mocks.window = { width: 923, height: 411, scale: 1, fontScale: 1 };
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

function navigateTo(routes: string[], tabIndex = 2) {
  mocks.state = container(routes, tabIndex);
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
    for (const [shell, route] of [[PHONE, 'settings'], [SIDEBAR, 'viewer'], [SIDEBAR, 'onboarding'], [SIDEBAR, 'post/new'], [RAIL_TURNED, 'post/new'], [null, 'settings']] as const) {
      const tree = mount(shell, <BesideScreenFrame route={route}><Frame /></BesideScreenFrame>);
      expect(frameOf(tree), route).toEqual({ flex: 1 });
      expect(readerOf(tree), route).toBeNull();
    }
  });

  // The W1b decision (plan, Progress log, 2026-12-03): "Covering stays for the reel, Create, the
  // composer, onboarding and sign-in." Under its root (`SideInsetArea`, as `app/post/new.tsx` has it)
  // the composer's readable column is centred in the window less its side insets, and the root keeps
  // clear of the window's insets itself; beside the rail a screen gets the room and no insets.
  it("gives the composer the window's readable column and side insets, not the room's", () => {
    function Column() {
      return React.createElement('column-reader', { column: useReadableColumn(), sides: useScreenSideInsets() });
    }
    const screen = (shell: AppShellLayout, route: string, left: number) => mount(
      shell,
      <SideInsetsContext.Provider value={{ left, right: 0 }}>
        <BesideScreenFrame route={route}>
          <SideInsetArea style={{ flex: 1 }}><Column /></SideInsetArea>
        </BesideScreenFrame>
      </SideInsetsContext.Provider>,
    );
    const views = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => (node.type as unknown) === 'view');
    const reader = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => (node.type as unknown) === 'column-reader').props;

    // A phone turned with its cutout at the left (923 x 411, 54 at the left).
    mocks.window = { width: 923, height: 411, scale: 1, fontScale: 1 };
    const composer = screen(RAIL_TURNED, 'post/new', 54);
    const [composerFrame, composerRoot] = views(composer);
    expect(composerFrame.props.style).toEqual({ flex: 1 });
    expect(composerRoot.props.style).toEqual([{ flex: 1 }, { paddingLeft: 54, paddingRight: 0 }]);
    // The window less its inset, 869: a 640 column 114.5 in from each side of it.
    expect(reader(composer)).toEqual({ column: { width: 640, inset: 114.5 }, sides: { left: 0, right: 0 } });
    // Beside the rail, Settings gets the room (789) and keeps clear of nothing itself.
    const settings = screen(RAIL_TURNED, 'settings', 54);
    const [settingsFrame, settingsRoot] = views(settings);
    expect(settingsFrame.props.style).toEqual({ flex: 1, marginLeft: 134, marginRight: 0 });
    expect(settingsRoot.props.style).toEqual({ flex: 1 });
    expect(reader(settings)).toEqual({ column: { width: 640, inset: 74.5 }, sides: { left: 0, right: 0 } });

    // A tablet held sideways beside its open sidebar (1280 x 800, no side insets).
    mocks.window = { width: 1280, height: 800, scale: 1, fontScale: 1 };
    expect(reader(screen(SIDEBAR, 'post/new', 0)).column).toEqual({ width: 640, inset: 320 });
    expect(reader(screen(SIDEBAR, 'settings', 0)).column).toEqual({ width: 640, inset: 212 });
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

  // C6, held item 1: iOS's edge swipe begins at the window's left edge, under the rail, which takes
  // the touch. Help & Support on the iPhone Duo (iOS 27.2) had no way back by a swipe beside it.
  it("gives a screen beside the rail a back swipe from the room's left edge where iOS would give it none", () => {
    type Options = (args: { route: { name: string } }) => Record<string, unknown>;
    const base = { headerShown: true };
    const strip = { fullScreenGestureEnabled: true, gestureResponseDistance: { start: 216, end: 216 + ROOM_EDGE_SWIPE_WIDTH } };
    mocks.platform.OS = 'ios';
    mocks.platform.Version = '27.2';
    mount(SIDEBAR, <ShellStack screenOptions={() => base} />);
    const options = mocks.stack!.screenOptions as Options;
    expect(options({ route: { name: 'support' } })).toEqual({ ...base, ...strip, header: expect.any(Function) });
    expect(options({ route: { name: 'post/[id]' } })).toMatchObject(strip);
    // From iOS 26 a screen with no drags of its own goes back from anywhere in the room.
    expect(options({ route: { name: 'settings' } })).toEqual({ ...base, header: expect.any(Function) });

    mocks.platform.Version = '18.6';
    mount(SIDEBAR, <ShellStack screenOptions={() => base} />);
    expect((mocks.stack!.screenOptions as Options)({ route: { name: 'settings' } })).toMatchObject(strip);

    // A phone keeps the edge swipe, and the drags of its own a screen keeps the full-screen pan off for.
    mocks.platform.Version = '27.2';
    mount(PHONE, <ShellStack screenOptions={() => base} />);
    const phone = mocks.stack!.screenOptions as Options;
    expect(phone({ route: { name: 'support' } })).toEqual({ ...base, fullScreenGestureEnabled: false });
    expect(phone({ route: { name: 'settings' } })).toEqual(base);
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
    (bar(tree).leaveForTab as (name: string) => void)('profile');
    // One action, so a leave guard stops the press whole (review of #1035, finding
    // 1): what that pop does to the root stack is `pushed-screen-rail-tab-press.test.ts`.
    expect(mocks.router.dismissTo).toHaveBeenCalledTimes(1);
    expect(mocks.router.dismissTo).toHaveBeenCalledWith('/(tabs)/profile');
    expect(mocks.router.navigate).not.toHaveBeenCalled();
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });

  it('presses a tab beside a link opened with no tabs under it by taking its place', () => {
    mocks.state = container(['settings']);
    mocks.router.canDismiss.mockReturnValueOnce(false);
    const tree = mount(SIDEBAR, <PushedScreenRail />);
    (bar(tree).leaveForTab as (name: string) => void)('showcase');
    expect(mocks.router.replace).toHaveBeenCalledTimes(1);
    expect(mocks.router.replace).toHaveBeenCalledWith('/(tabs)/showcase');
    expect(mocks.router.dismissTo).not.toHaveBeenCalled();
    expect(mocks.router.navigate).not.toHaveBeenCalled();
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

  // Review of #1035, finding 5: Create covers the navigation, so the tabs draw no rail there to cover,
  // and a held rail would stand over Create's left edge, taking its touches.
  it('holds nothing over a pop back to a tab that covers the navigation: Create, Templates, Back', () => {
    mocks.state = container(['(tabs)', 'templates/index'], 1);
    const tree = mount(SIDEBAR, <PushedScreenRail />);
    expect(bar(tree).hidden).toBe(false);
    navigateTo(['(tabs)'], 1);
    expect(bar(tree).hidden).toBe(true);
    expect(wrapper(tree).pointerEvents).toBe('none');
  });

  // Review of #1035, finding 6 (iOS, where edit profile is a sheet).
  it('stays drawn under a sheet presented over a pushed screen, taking no touches', () => {
    mocks.platform.OS = 'ios';
    mocks.state = container(['(tabs)', 'creators/[username]', 'edit-profile']);
    const tree = mount(SIDEBAR, <PushedScreenRail />);
    expect(bar(tree).hidden).toBe(false);
    expect(wrapper(tree)).toMatchObject({ pointerEvents: 'none', accessibilityElementsHidden: true });
    expect(wrapper(tree).style).not.toContainEqual({ opacity: 0 });
    // Android lays edit profile out beside the rail.
    mocks.platform.OS = 'android';
    navigateTo(['(tabs)', 'creators/[username]', 'edit-profile']);
    expect(wrapper(tree).pointerEvents).toBe('box-none');
  });

  // Review of #1035, finding 8: a second tab bar, with its own menu, badge and generation hooks.
  it("draws the tab bar again only when the root navigator's routes, focus or tabs change", () => {
    mocks.state = container(['(tabs)', 'settings']);
    mount(SIDEBAR, <PushedScreenRail />);
    const drawn = mocks.tabBarRenders;
    // The same routes, read again from a new state object.
    navigateTo(['(tabs)', 'settings']);
    expect(mocks.tabBarRenders).toBe(drawn);
    // Another tab under the pushed screen.
    navigateTo(['(tabs)', 'settings'], 3);
    expect(mocks.tabBarRenders).toBe(drawn + 1);
    navigateTo(['(tabs)', 'settings', 'search'], 3);
    expect(mocks.tabBarRenders).toBe(drawn + 2);
  });

  it('takes no touches under a reel opened from a pushed screen, and is hidden from its push until its close begins', () => {
    mocks.state = container(['(tabs)', 'creators/[username]', 'viewer']);
    const tree = mount(SIDEBAR, <PushedScreenRail />);
    expect(bar(tree).hidden).toBe(false);
    expect(wrapper(tree).pointerEvents).toBe('none');
    // Drawn over the navigator, it would stand over the reel as it opens and rests.
    expect(wrapper(tree).style).toContainEqual({ opacity: 0 });
    // The close has begun: the screen the reel closes into comes back, the rail beside it,
    // drawn again by the flag alone, the navigator's state not yet changed.
    setReelClosing(true);
    expect(wrapper(tree).style).not.toContainEqual({ opacity: 0 });
    expect(wrapper(tree).pointerEvents).toBe('none');
    // Popped, the pushed screen stands beside it, the flag still set until the next reel opens.
    navigateTo(['(tabs)', 'creators/[username]']);
    expect(wrapper(tree).style).not.toContainEqual({ opacity: 0 });
    expect(wrapper(tree).pointerEvents).toBe('box-none');
    // The next reel's open clears the flag before its push: hidden under it.
    setReelClosing(false);
    navigateTo(['(tabs)', 'creators/[username]', 'viewer']);
    expect(wrapper(tree).style).toContainEqual({ opacity: 0 });
  });
});
