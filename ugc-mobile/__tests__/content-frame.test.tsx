(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import { dockShellFor, NO_SIDE_INSETS, type AppShellLayout, type ContentFrame } from '../lib/app-shell-layout';
import { getMagicTabBarMetrics } from '../lib/tab-bar-layout';
import { appTheme } from '../lib/theme';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

type WindowSizeState = { width: number; height: number; scale: number; fontScale: number };

/**
 * The window the app is drawn in: a phone's unless a test says otherwise. A
 * resize tells every mounted `useWindowDimensions` reader, as React Native's
 * own hook does on a fold, so a test can resize one mounted tree.
 */
const windowState = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = {
    size: { width: 411, height: 923, scale: 2.625, fontScale: 1 } as WindowSizeState,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    read: () => state.size,
    resize(next: WindowSizeState) {
      state.size = next;
      for (const listener of [...listeners]) listener();
    },
  };
  return state;
});

vi.mock('@/lib/haptics', () => ({ haptic: { select: vi.fn(), light: vi.fn() } }));
vi.mock('expo-router', () => ({
  Link: ({ children }: MockProps) => React.createElement('link', null, children),
}));
vi.mock('react-native', () => ({
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  ScrollView: ({ children, ...props }: MockProps) => React.createElement('scroll-view', props, children),
  StatusBar: { currentHeight: 24 },
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  TextInput: (props: MockProps) => React.createElement('text-input', props),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => React.useSyncExternalStore(windowState.subscribe, windowState.read),
}));
/** The window's safe-area insets: the left one is what the rail and the sidebar run under. */
const insetsState = vi.hoisted(() => ({ insets: { top: 24, bottom: 34, left: 0, right: 0 } }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => insetsState.insets,
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => undefined },
}));

import { SideInsetArea } from '../components/side-inset-area';
import { Screen } from '../components/ui';
import { AppShellProvider } from '../lib/app-shell-provider';
import {
  AppShellContext,
  CoversNavigation,
  useAppShell,
  useContentFrame,
  useScreenSideInsets,
  useScreenSidePadding,
} from '../lib/use-content-frame';
import { useReadableColumn } from '../lib/use-readable-column';
import { resetSidebarPreferenceForTests, setSidebarFolded } from '../lib/sidebar-preference';
import { SideInsetsContext } from '../lib/side-insets-context';

/**
 * `useContentFrame()` is the room a screen has: inside the tabs the frame the
 * tabs layout provides, outside them the window, and the window again under
 * `CoversNavigation` (Create, which covers the rail as it covers the dock).
 * These hold the plumbing: a screen reads the frame the shell leaves it (the
 * dock's whole window on a phone, the room beside the rail or the sidebar on a
 * wider one), and a mounted tree follows the window, the left inset and the
 * folded sidebar without being mounted anew.
 */

interface Probe {
  frame: ContentFrame;
  shell: AppShellLayout;
  column: { width: number; inset: number };
}

function probeIn(wrap: (children: React.ReactNode) => React.ReactElement): Probe {
  const seen: Partial<Probe> = {};
  function Reader() {
    seen.frame = useContentFrame();
    seen.shell = useAppShell();
    seen.column = useReadableColumn();
    return null;
  }
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(wrap(<Reader />));
  });
  renderer.act(() => tree.unmount());
  return seen as Probe;
}

interface MountedProbe {
  /** What the reader saw at its last render. */
  readonly latest: Probe;
  /** How many times the reader was mounted: a resize lays the same tree out again and mounts nothing. */
  readonly mounts: number;
  unmount(): void;
}

/** One tree, mounted once and kept, so a resize reaches it as a fold reaches the app. */
function mountProbe(wrap: (children: React.ReactNode) => React.ReactElement): MountedProbe {
  const seen: Probe[] = [];
  let mounts = 0;
  function Reader() {
    const probe = { frame: useContentFrame(), shell: useAppShell(), column: useReadableColumn() };
    seen.push(probe);
    React.useEffect(() => {
      mounts += 1;
    }, []);
    return null;
  }
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(wrap(<Reader />));
  });
  return {
    get latest() {
      return seen[seen.length - 1];
    },
    get mounts() {
      return mounts;
    },
    unmount: () => renderer.act(() => tree.unmount()),
  };
}

function resizeWindow(width: number, height: number) {
  renderer.act(() => windowState.resize({ ...windowState.size, width, height }));
}

const inTabs = (children: React.ReactNode) => <AppShellProvider>{children}</AppShellProvider>;
const alone = (children: React.ReactNode) => <>{children}</>;
const beside = (shell: AppShellLayout) => (children: React.ReactNode) => (
  <AppShellContext.Provider value={shell}>{children}</AppShellContext.Provider>
);
/** What Create draws: a screen that covers the navigation, inside the tabs. */
const covering = (outer: (children: React.ReactNode) => React.ReactElement) => (children: React.ReactNode) =>
  outer(<CoversNavigation>{children}</CoversNavigation>);

/** A tablet held sideways with the 80pt rail at its side: the sidebar folded. */
const RAIL_SHELL: AppShellLayout = {
  window: { width: 1280, height: 800 },
  navigation: 'rail',
  navigationWidth: 80,
  navigationInset: 0,
  frameLeft: 80,
  frameRight: 0,
  holdsSidebar: true,
  frame: { width: 1200, height: 800, windowClass: 'expanded' },
};

function screenPadding(wrap: (children: React.ReactNode) => React.ReactElement, insideTab: boolean) {
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(wrap(
      <Screen insideTab={insideTab}>
        <React.Fragment />
      </Screen>,
    ));
  });
  const style = tree.root.find((node) => String(node.type) === 'scroll-view').props.contentContainerStyle as {
    paddingHorizontal: number;
    paddingBottom: number;
  };
  renderer.act(() => tree.unmount());
  return { side: style.paddingHorizontal, bottom: style.paddingBottom };
}

function quietRendererWarning() {
  const print = console.error.bind(console);
  return vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].startsWith('react-test-renderer is deprecated')) return;
    print(...args);
  });
}

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  windowState.size = { width: 411, height: 923, scale: 2.625, fontScale: 1 };
  insetsState.insets = { top: 24, bottom: 34, left: 0, right: 0 };
  resetSidebarPreferenceForTests();
  consoleError = quietRendererWarning();
});
afterEach(() => consoleError.mockRestore());

describe('useContentFrame', () => {
  it('is the room beside the navigation inside the tabs, at every width the plan checks', () => {
    const rooms: [number, number, ContentFrame, string][] = [
      [411, 923, { width: 411, height: 923, windowClass: 'compact' }, 'dock'],
      [599, 900, { width: 599, height: 900, windowClass: 'compact' }, 'dock'],
      [600, 960, { width: 520, height: 960, windowClass: 'medium' }, 'rail'],
      [701, 841, { width: 621, height: 841, windowClass: 'medium' }, 'rail'],
      [800, 1280, { width: 584, height: 1280, windowClass: 'medium' }, 'sidebar'],
      [840, 1180, { width: 624, height: 1180, windowClass: 'expanded' }, 'sidebar'],
      [1280, 800, { width: 1064, height: 800, windowClass: 'expanded' }, 'sidebar'],
      [923, 411, { width: 843, height: 411, windowClass: 'expanded' }, 'rail'],
    ];
    for (const [width, height, frame, navigation] of rooms) {
      windowState.size = { ...windowState.size, width, height };
      const probe = probeIn(inTabs);
      expect(probe.frame).toEqual(frame);
      expect(probe.shell.navigation).toBe(navigation);
    }
  });

  it('is the window outside the tabs: a pushed screen, a sheet, a screen drawn alone', () => {
    for (const [width, height, windowClass] of [[411, 923, 'compact'], [701, 841, 'medium'], [1280, 800, 'expanded']] as const) {
      windowState.size = { ...windowState.size, width, height };
      const probe = probeIn(alone);
      expect(probe.frame).toEqual({ width, height, windowClass });
      expect(probe.shell.navigation).toBe('dock');
    }
  });

  it('follows the window through a fold and an unfold, in one mounted tree', () => {
    const probe = mountProbe(inTabs);
    expect(probe.latest.frame).toEqual({ width: 411, height: 923, windowClass: 'compact' });
    resizeWindow(701, 841);
    expect(probe.latest.shell.navigation).toBe('rail');
    expect(probe.latest.frame).toEqual({ width: 621, height: 841, windowClass: 'medium' });
    resizeWindow(411, 923);
    expect(probe.latest.shell.navigation).toBe('dock');
    expect(probe.latest.frame).toEqual({ width: 411, height: 923, windowClass: 'compact' });
    resizeWindow(1280, 800);
    expect(probe.latest.shell.navigation).toBe('sidebar');
    expect(probe.latest.frame).toEqual({ width: 1064, height: 800, windowClass: 'expanded' });
    // The same reader, laid out again at each size: nothing was mounted anew.
    expect(probe.mounts).toBe(1);
    probe.unmount();
  });

  it('follows the sidebar folded and opened again, in one mounted tree', () => {
    windowState.size = { width: 1280, height: 800, scale: 2, fontScale: 1 };
    const probe = mountProbe(inTabs);
    expect(probe.latest.shell.navigation).toBe('sidebar');
    renderer.act(() => setSidebarFolded(true));
    expect(probe.latest.shell.navigation).toBe('rail');
    expect(probe.latest.frame.width).toBe(1200);
    renderer.act(() => setSidebarFolded(false));
    expect(probe.latest.frame.width).toBe(1064);
    expect(probe.mounts).toBe(1);
    probe.unmount();
  });

  it("starts the frame after the window's left inset, which the navigation runs under", () => {
    windowState.size = { width: 923, height: 411, scale: 2.625, fontScale: 1 };
    insetsState.insets = { top: 0, bottom: 24, left: 32, right: 0 };
    const probe = probeIn(inTabs);
    expect(probe.shell.navigationWidth).toBe(112);
    expect(probe.frame.width).toBe(811);
    // A compact window keeps the dock, which takes nothing from the side, and
    // its frame keeps clear of the inset as every frame does (W8). A phone held
    // upright reports none, and its frame is the window.
    windowState.size = { width: 411, height: 923, scale: 2.625, fontScale: 1 };
    expect(probeIn(inTabs).shell.navigation).toBe('dock');
    expect(probeIn(inTabs).frame.width).toBe(379);
    insetsState.insets = { top: 24, bottom: 34, left: 0, right: 0 };
    expect(probeIn(inTabs).frame.width).toBe(411);
  });

  it("is the tabs' frame, not the window, when the navigation takes room at the side", () => {
    windowState.size = { width: 1280, height: 800, scale: 2, fontScale: 1 };
    const probe = probeIn(beside(RAIL_SHELL));
    expect(probe.frame).toEqual({ width: 1200, height: 800, windowClass: 'expanded' });
    expect(probe.shell).toBe(RAIL_SHELL);
  });
});

describe('a screen that covers the navigation (Create)', () => {
  it('is laid out in the window beside the rail and the sidebar, as outside the tabs', () => {
    windowState.size = { width: 1280, height: 800, scale: 2, fontScale: 1 };
    for (const outer of [beside(RAIL_SHELL), inTabs]) {
      const probe = probeIn(covering(outer));
      expect(probe.frame).toEqual({ width: 1280, height: 800, windowClass: 'expanded' });
      expect(probe.shell.navigation).toBe('dock');
      expect(probe.shell.navigationWidth).toBe(0);
      // The window's readable column: 640 wide, 320 in from each side, not centred in the room beside the navigation.
      expect(probe.column).toEqual({ width: 640, inset: 320 });
      expect(probe.column).toEqual(probeIn(alone).column);
    }
  });

  it("pads its Screen from the window, as Create's pushed route does", () => {
    windowState.size = { width: 1280, height: 800, scale: 2, fontScale: 1 };
    for (const outer of [beside(RAIL_SHELL), inTabs]) {
      expect(screenPadding(covering(outer), true)).toEqual(screenPadding(alone, true));
      expect(screenPadding(covering(outer), false)).toEqual(screenPadding(alone, false));
    }
  });

  it('follows the window through a fold in one mounted tree', () => {
    const probe = mountProbe(covering(inTabs));
    expect(probe.latest.frame).toEqual({ width: 411, height: 923, windowClass: 'compact' });
    resizeWindow(701, 841);
    expect(probe.latest.frame).toEqual({ width: 701, height: 841, windowClass: 'medium' });
    resizeWindow(411, 923);
    expect(probe.latest.frame).toEqual({ width: 411, height: 923, windowClass: 'compact' });
    expect(probe.mounts).toBe(1);
    probe.unmount();
  });
});

describe('what reads the frame', () => {
  it('centres the readable column in the frame', () => {
    windowState.size = { width: 1280, height: 800, scale: 2, fontScale: 1 };
    // The window's column: 640 wide, 320 in from each side.
    expect(probeIn(alone).column).toEqual({ width: 640, inset: 320 });
    // Beside the sidebar: 640 wide, centred in the 1064 left beside it.
    expect(probeIn(inTabs).column).toEqual({ width: 640, inset: 212 });
    // Beside the rail: centred in the 1200.
    expect(probeIn(beside(RAIL_SHELL)).column).toEqual({ width: 640, inset: 280 });
  });

  it("keeps a phone's column the phone's width with no inset", () => {
    expect(probeIn(inTabs).column).toEqual({ width: 411, inset: 0 });
  });

  it("reads a medium window's frame under 600 as a medium window's, not a phone's", () => {
    // 640 leaves 560 beside the rail: the column is the frame's 560, capped at 640, with no inset.
    windowState.size = { width: 640, height: 900, scale: 2, fontScale: 1 };
    expect(probeIn(inTabs).frame).toEqual({ width: 560, height: 900, windowClass: 'medium' });
    expect(probeIn(inTabs).column).toEqual({ width: 560, inset: 0 });
  });

  it("pads a tab's Screen exactly as before on a phone", () => {
    for (const width of [360, 393, 411, 599]) {
      windowState.size = { width, height: 900, scale: 2, fontScale: 1 };
      const padding = screenPadding(inTabs, true);
      expect(padding.side).toBe(appTheme.spacing.screen);
      // iOS's inset as given: 34.
      expect(padding.bottom).toBe(getMagicTabBarMetrics(width, 34).contentBottomPadding);
    }
  });

  it("pads a tab's Screen from the frame and the shell's room beside the rail and the sidebar", () => {
    const rooms: [number, number, number][] = [
      // window width, height, the readable column's inset in the frame
      [701, 841, 0],
      [800, 1280, 0],
      [1280, 800, 212],
    ];
    for (const [width, height, inset] of rooms) {
      windowState.size = { width, height, scale: 2, fontScale: 1 };
      const padding = screenPadding(inTabs, true);
      expect(padding.side).toBe(appTheme.spacing.screen + inset);
      // Nothing floats over the content beside a rail or a sidebar: only the home indicator's room.
      expect(padding.bottom).toBe(34);
    }
    windowState.size = { width: 1280, height: 800, scale: 2, fontScale: 1 };
    expect(screenPadding(beside(RAIL_SHELL), true)).toEqual({ side: appTheme.spacing.screen + 280, bottom: 34 });
  });

  it("leaves a pushed screen's Screen at its own bottom padding", () => {
    expect(screenPadding(alone, false)).toEqual({ side: appTheme.spacing.screen, bottom: 36 });
    expect(screenPadding(inTabs, false)).toEqual({ side: appTheme.spacing.screen, bottom: 36 });
  });
});

// W8: the iPhone Duo reports 84pt on the right of both its screens (C5), and a
// phone turned with its camera cutout to one side reports it on that side.
describe("the window's side insets", () => {
  const DUO_CLOSED = { width: 466, height: 920, scale: 3, fontScale: 1 };
  const windowSides = (sides: { left: number; right: number }) => (children: React.ReactNode) => (
    <SideInsetsContext.Provider value={sides}>{children}</SideInsetsContext.Provider>
  );
  const sidePaddings = (wrap: (children: React.ReactNode) => React.ReactElement, insideTab: boolean) => {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(wrap(<Screen insideTab={insideTab}><React.Fragment /></Screen>));
    });
    const style = tree.root.find((node) => String(node.type) === 'scroll-view').props.contentContainerStyle as {
      paddingHorizontal?: number;
      paddingLeft?: number;
      paddingRight?: number;
    };
    renderer.act(() => tree.unmount());
    return { left: style.paddingLeft ?? style.paddingHorizontal, right: style.paddingRight ?? style.paddingHorizontal };
  };

  it('gives a pushed screen the room between them, and pads its rows clear of them', () => {
    windowState.size = DUO_CLOSED;
    const sides = { left: 0, right: 84 };
    const probe = probeIn(windowSides(sides));
    expect(probe.shell).toEqual(dockShellFor({ width: 466, height: 920 }, sides));
    expect(probe.frame).toEqual({ width: 382, height: 920, windowClass: 'compact' });
    expect(sidePaddings(windowSides(sides), false)).toEqual({ left: appTheme.spacing.screen, right: appTheme.spacing.screen + 84 });
    // Under `CoversNavigation` the screen spans the window too (Create).
    insetsState.insets = { top: 24, bottom: 34, left: 0, right: 84 };
    expect(sidePaddings((children) => windowSides(sides)(covering(inTabs)(children)), false))
      .toEqual({ left: appTheme.spacing.screen, right: appTheme.spacing.screen + 84 });
  });

  it("leaves a tab screen's rows where they were: its scene stands inside the insets", () => {
    windowState.size = DUO_CLOSED;
    insetsState.insets = { top: 24, bottom: 34, left: 0, right: 84 };
    const both = (children: React.ReactNode) => windowSides({ left: 0, right: 84 })(inTabs(children));
    const probe = probeIn(both);
    expect(probe.shell.frameRight).toBe(84);
    expect(probe.frame).toEqual({ width: 382, height: 920, windowClass: 'compact' });
    expect(sidePaddings(both, true)).toEqual({ left: appTheme.spacing.screen, right: appTheme.spacing.screen });
  });

  it('changes nothing for a phone held upright', () => {
    windowState.size = { width: 411, height: 923, scale: 2.625, fontScale: 1 };
    expect(probeIn(windowSides({ left: 0, right: 0 }))).toEqual(probeIn(alone));
    expect(screenPadding(windowSides({ left: 0, right: 0 }), false)).toEqual(screenPadding(alone, false));
  });

  // A pushed screen of bars and panes stands inside the insets at its root
  // (`SideInsetArea`, the review of #1032, finding 1): its ground runs under
  // them, its rows are laid out in the room, and a `Screen` inside it does not
  // keep clear of them a second time.
  const ROOT_STYLE = { flex: 1, backgroundColor: '#101010' };
  const inArea = (sides: { left: number; right: number }) => {
    let tree!: renderer.ReactTestRenderer;
    let read: { left: number; right: number } | null = null;
    function Reader() {
      read = useScreenSideInsets();
      return null;
    }
    renderer.act(() => {
      tree = renderer.create(windowSides(sides)(
        <SideInsetArea style={ROOT_STYLE}>
          <Reader />
          <Screen><React.Fragment /></Screen>
        </SideInsetArea>,
      ));
    });
    const root = tree.root.find((node) => String(node.type) === 'view');
    const content = tree.root.find((node) => String(node.type) === 'scroll-view').props.contentContainerStyle as {
      paddingHorizontal?: number;
      paddingLeft?: number;
      paddingRight?: number;
    };
    const result = { rootStyle: root.props.style as unknown, read, content };
    renderer.act(() => tree.unmount());
    return result;
  };

  it('pads a pushed root once, at the root, where a screen spans the window', () => {
    windowState.size = DUO_CLOSED;
    const area = inArea({ left: 0, right: 84 });
    expect(area.rootStyle).toEqual([ROOT_STYLE, { paddingLeft: 0, paddingRight: 84 }]);
    expect(area.read).toEqual(NO_SIDE_INSETS);
    expect(area.content).toEqual(expect.objectContaining({ paddingHorizontal: appTheme.spacing.screen }));
  });

  it("is the root's own view on a phone held upright", () => {
    windowState.size = { width: 411, height: 923, scale: 2.625, fontScale: 1 };
    const area = inArea({ left: 0, right: 0 });
    expect(area.rootStyle).toBe(ROOT_STYLE);
    expect(area.read).toEqual(NO_SIDE_INSETS);
  });

  it('takes nothing inside the tabs, whose scene stands inside the insets already', () => {
    windowState.size = DUO_CLOSED;
    insetsState.insets = { top: 24, bottom: 34, left: 0, right: 84 };
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(windowSides({ left: 0, right: 84 })(inTabs(
        <SideInsetArea style={ROOT_STYLE}><React.Fragment /></SideInsetArea>,
      )));
    });
    expect(tree.root.find((node) => String(node.type) === 'view').props.style).toBe(ROOT_STYLE);
    renderer.act(() => tree.unmount());
  });

  it("adds a screen's own side padding to the insets, as one style key on a phone", () => {
    windowState.size = DUO_CLOSED;
    let padding: unknown = null;
    function Reader() {
      padding = useScreenSidePadding(16);
      return null;
    }
    const read = (wrap: (children: React.ReactNode) => React.ReactElement) => {
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(wrap(<Reader />));
      });
      renderer.act(() => tree.unmount());
      return padding;
    };
    expect(read(windowSides({ left: 0, right: 84 }))).toEqual({ paddingLeft: 16, paddingRight: 100 });
    expect(read(windowSides({ left: 0, right: 0 }))).toEqual({ paddingHorizontal: 16 });
  });
});
