(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import type { AppShellLayout, ContentFrame } from '../lib/app-shell-layout';
import { getMagicTabBarMetrics } from '../lib/tab-bar-layout';
import { appTheme } from '../lib/theme';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

/** The window the app is drawn in: a phone's unless a test says otherwise. */
const windowState = vi.hoisted(() => ({ size: { width: 411, height: 923, scale: 2.625, fontScale: 1 } }));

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
  useWindowDimensions: () => windowState.size,
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 34, left: 0, right: 0 }),
}));

import { Screen } from '../components/ui';
import { AppShellContext, AppShellProvider, useAppShell, useContentFrame } from '../lib/use-content-frame';
import { useReadableColumn } from '../lib/use-readable-column';

/**
 * `useContentFrame()` is the room a screen has: inside the tabs the frame the
 * tabs layout provides, outside them the window. Until W1 the tabs' frame is
 * the window too, so these hold the plumbing: a screen reads the frame, and a
 * frame narrower than the window (what a rail will make) reaches it.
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

const inTabs = (children: React.ReactNode) => <AppShellProvider>{children}</AppShellProvider>;
const alone = (children: React.ReactNode) => <>{children}</>;
const beside = (shell: AppShellLayout) => (children: React.ReactNode) => (
  <AppShellContext.Provider value={shell}>{children}</AppShellContext.Provider>
);

/** A tablet held sideways with an 80pt rail at its side: the shape W1 gives it. */
const RAIL_SHELL: AppShellLayout = {
  window: { width: 1280, height: 800 },
  navigation: 'rail',
  navigationWidth: 80,
  frame: { width: 1200, height: 800 },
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

describe('useContentFrame', () => {
  let consoleError: MockInstance<typeof console.error>;
  beforeEach(() => {
    windowState.size = { width: 411, height: 923, scale: 2.625, fontScale: 1 };
    const print = console.error.bind(console);
    consoleError = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (typeof args[0] === 'string' && args[0].startsWith('react-test-renderer is deprecated')) return;
      print(...args);
    });
  });
  afterEach(() => consoleError.mockRestore());

  it('is the window inside the tabs at every width the plan checks', () => {
    for (const [width, height] of [[411, 923], [599, 900], [600, 960], [701, 841], [800, 1280], [840, 1180], [1280, 800]]) {
      windowState.size = { ...windowState.size, width, height };
      const probe = probeIn(inTabs);
      expect(probe.frame).toEqual({ width, height });
      expect(probe.shell.navigation).toBe('dock');
      expect(probe.shell.navigationWidth).toBe(0);
    }
  });

  it('is the window outside the tabs: a pushed screen, a sheet, a screen drawn alone', () => {
    for (const [width, height] of [[411, 923], [701, 841], [1280, 800]]) {
      windowState.size = { ...windowState.size, width, height };
      const probe = probeIn(alone);
      expect(probe.frame).toEqual({ width, height });
      expect(probe.shell.navigation).toBe('dock');
    }
  });

  it('follows the window through a fold and an unfold', () => {
    windowState.size = { width: 411, height: 923, scale: 2.625, fontScale: 1 };
    expect(probeIn(inTabs).frame).toEqual({ width: 411, height: 923 });
    windowState.size = { width: 701, height: 841, scale: 2.625, fontScale: 1 };
    expect(probeIn(inTabs).frame).toEqual({ width: 701, height: 841 });
    windowState.size = { width: 411, height: 923, scale: 2.625, fontScale: 1 };
    expect(probeIn(inTabs).frame).toEqual({ width: 411, height: 923 });
  });

  it("is the tabs' frame, not the window, when the navigation takes room at the side", () => {
    windowState.size = { width: 1280, height: 800, scale: 2, fontScale: 1 };
    const probe = probeIn(beside(RAIL_SHELL));
    expect(probe.frame).toEqual({ width: 1200, height: 800 });
    expect(probe.shell).toBe(RAIL_SHELL);
  });
});

describe('what reads the frame', () => {
  let consoleError: MockInstance<typeof console.error>;
  beforeEach(() => {
    const print = console.error.bind(console);
    consoleError = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (typeof args[0] === 'string' && args[0].startsWith('react-test-renderer is deprecated')) return;
      print(...args);
    });
  });
  afterEach(() => consoleError.mockRestore());

  it('centres the readable column in the frame', () => {
    windowState.size = { width: 1280, height: 800, scale: 2, fontScale: 1 };
    // The window's column: 640 wide, 320 in from each side.
    expect(probeIn(inTabs).column).toEqual({ width: 640, inset: 320 });
    expect(probeIn(alone).column).toEqual({ width: 640, inset: 320 });
    // Beside a rail: 640 wide, centred in the 1200 left beside it.
    expect(probeIn(beside(RAIL_SHELL)).column).toEqual({ width: 640, inset: 280 });
  });

  it("keeps a phone's column the phone's width with no inset", () => {
    windowState.size = { width: 411, height: 923, scale: 2.625, fontScale: 1 };
    expect(probeIn(inTabs).column).toEqual({ width: 411, inset: 0 });
  });

  it("pads a tab's Screen exactly as before on a phone and inside the tabs at every class", () => {
    for (const [width, height] of [[411, 923], [701, 841], [800, 1280], [1280, 800]]) {
      windowState.size = { width, height, scale: 2, fontScale: 1 };
      const padding = screenPadding(inTabs, true);
      const inset = width < 600 ? 0 : (width - 640) / 2;
      expect(padding.side).toBe(appTheme.spacing.screen + inset);
      // iOS's inset as given: 34.
      expect(padding.bottom).toBe(getMagicTabBarMetrics(width, 34).contentBottomPadding);
    }
  });

  it("pads a tab's Screen from the frame and the shell's room when the navigation is beside it", () => {
    windowState.size = { width: 1280, height: 800, scale: 2, fontScale: 1 };
    const padding = screenPadding(beside(RAIL_SHELL), true);
    expect(padding.side).toBe(appTheme.spacing.screen + 280);
    // Nothing floats over the content beside a rail: only the home indicator's room.
    expect(padding.bottom).toBe(34);
  });

  it("leaves a pushed screen's Screen at its own bottom padding", () => {
    windowState.size = { width: 411, height: 923, scale: 2.625, fontScale: 1 };
    expect(screenPadding(alone, false)).toEqual({ side: appTheme.spacing.screen, bottom: 36 });
    expect(screenPadding(inTabs, false)).toEqual({ side: appTheme.spacing.screen, bottom: 36 });
  });
});
