(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import { appTheme } from '../lib/theme';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

/** The window `Screen` is drawn in: a phone's unless a test says otherwise. */
const windowState = vi.hoisted(() => ({ size: { width: 390, height: 844, scale: 3, fontScale: 1 } }));

vi.mock('@/lib/haptics', () => ({ haptic: { select: vi.fn(), light: vi.fn() } }));
vi.mock('expo-router', () => ({
  Link: ({ children }: MockProps) => React.createElement('link', null, children),
}));
vi.mock('react-native', () => ({
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  ScrollView: ({ children, ...props }: MockProps) => React.createElement('scroll-view', props, children),
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  TextInput: (props: MockProps) => React.createElement('text-input', props),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => windowState.size,
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }),
}));

import { Screen } from '../components/ui';

/**
 * `Screen` takes the readable column (`lib/use-readable-column.ts`), so Settings,
 * Invite and every page built on it sit in a centred column on a foldable or a
 * tablet, and a phone's page is padded exactly as before.
 */

function sidePadding(scroll: boolean) {
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(
      <Screen scroll={scroll}>
        <React.Fragment />
      </Screen>,
    );
  });
  const style = scroll
    ? tree.root.find((node) => String(node.type) === 'scroll-view').props.contentContainerStyle
    : tree.root.find((node) => String(node.type) === 'view').props.style;
  renderer.act(() => tree.unmount());
  return (style as { paddingHorizontal: number }).paddingHorizontal;
}

describe('Screen in the readable column', () => {
  // Each render prints react-test-renderer's deprecation notice; held back, so
  // the file adds no console traffic. Anything else still prints.
  let consoleError: MockInstance<typeof console.error>;
  beforeEach(() => {
    windowState.size = { width: 390, height: 844, scale: 3, fontScale: 1 };
    const print = console.error.bind(console);
    consoleError = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (typeof args[0] === 'string' && args[0].startsWith('react-test-renderer is deprecated')) return;
      print(...args);
    });
  });
  afterEach(() => consoleError.mockRestore());

  it("pads a phone's page by the screen padding alone, scrolling or not, up to the last compact width", () => {
    for (const width of [360, 390, 411, 440, 599]) {
      windowState.size = { ...windowState.size, width };
      expect(sidePadding(true)).toBe(appTheme.spacing.screen);
      expect(sidePadding(false)).toBe(appTheme.spacing.screen);
    }
  });

  it('adds the margin that centres a 640 column on a wider window', () => {
    windowState.size = { width: 1280, height: 800, scale: 2, fontScale: 1 };
    expect(sidePadding(true)).toBe(appTheme.spacing.screen + 320);
    expect(sidePadding(false)).toBe(appTheme.spacing.screen + 320);
    windowState.size = { width: 701, height: 841, scale: 2.625, fontScale: 1 };
    expect(sidePadding(true)).toBe(appTheme.spacing.screen + 30.5);
  });
});
