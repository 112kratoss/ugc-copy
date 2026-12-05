(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The window-controls provider drawn, not read as text (REVIEW-1039-DELTA, note 3). The rule's two
 * functions are tested in `window-controls-safe-area.test.ts`; this is their wiring: what a screen
 * under `WindowControlsSafeArea` reads from `useSafeAreaInsets()`, as the iPad's window and the
 * native insets change.
 *
 * The safe-area package is its own source here, the file Metro reads (`"react-native":
 * "src/index.tsx"`): its contexts, its `SafeAreaProvider` and its hook, so a provider that reads the
 * wrong one of them fails. Only React Native under it is a stand-in: `Dimensions`, which the test
 * changes, and the native view, whose inset events the test sends.
 */
type Size = { width: number; height: number; scale: number; fontScale: number };
type Insets = { top: number; right: number; bottom: number; left: number };
type InsetsChange = (event: { nativeEvent: Record<string, unknown> }) => void;

const native = vi.hoisted(() => ({
  os: 'ios',
  window: { width: 0, height: 0, scale: 2, fontScale: 1 } as Size,
  screen: { width: 0, height: 0, scale: 2, fontScale: 1 } as Size,
  dimensionListeners: new Set<(change: { window: Size; screen: Size }) => void>(),
  insetsChange: null as InsetsChange | null,
}));

vi.mock('react-native', () => ({
  Dimensions: {
    get: (kind: 'window' | 'screen') => (kind === 'window' ? native.window : native.screen),
    addEventListener: (_event: 'change', listener: (change: { window: Size; screen: Size }) => void) => {
      native.dimensionListeners.add(listener);
      return { remove: () => native.dimensionListeners.delete(listener) };
    },
  },
  Platform: {
    get OS() {
      return native.os;
    },
  },
  StyleSheet: { create: <T,>(styles: T) => styles },
}));

// The native view the package's provider draws, which reports the insets as they change.
vi.mock('react-native/Libraries/Utilities/codegenNativeComponent', () => ({
  default: () => function NativeSafeAreaProvider({ children, onInsetsChange }: { children?: React.ReactNode; onInsetsChange: InsetsChange }) {
    native.insetsChange = onInsetsChange;
    return React.createElement('native-safe-area-provider', null, children);
  },
}));

vi.mock('react-native-safe-area-context', async () => {
  const { resolve } = await import('node:path');
  const source: string = resolve(__dirname, '..', 'node_modules', 'react-native-safe-area-context', 'src', 'SafeAreaContext.tsx');
  return import(source);
});

import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { WindowControlsSafeArea } from '../lib/window-controls-provider';

// What the iPad Air 11-inch simulator reported sideways in a window (iPadOS 26.4, C7, 2026-12-05),
// as in `window-controls-safe-area.test.ts`. The horizontal corner adaptation differs from both, so
// a provider that reads it shows.
const ipadScreen: Size = { width: 1180, height: 820, scale: 2, fontScale: 1 };
const ipadWindow: Size = { width: 780, height: 642, scale: 2, fontScale: 1 };
const regular: Insets = { top: 10, right: 0, bottom: 10, left: 0 };
const vertical: Insets = { top: 53, right: 0, bottom: 10, left: 0 };
const horizontal: Insets = { top: 10, right: 0, bottom: 10, left: 24 };

let tree: renderer.ReactTestRenderer | undefined;

function Reader({ seen }: { seen: Insets[] }) {
  seen.push(useSafeAreaInsets());
  return null;
}

/** The app's root as `app/_layout.tsx` draws it: a screen under the provider, and one beside it for the plain insets. */
function mount() {
  const underProvider: Insets[] = [];
  const plain: Insets[] = [];
  act(() => {
    tree = renderer.create(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: native.window.width, height: native.window.height },
          insets: regular,
          verticalCornerAdaptedInsets: vertical,
          horizontalCornerAdaptedInsets: horizontal,
        }}
      >
        <Reader seen={plain} />
        <WindowControlsSafeArea>
          <Reader seen={underProvider} />
        </WindowControlsSafeArea>
      </SafeAreaProvider>,
    );
  });
  return { read: () => underProvider[underProvider.length - 1], plain: () => plain[plain.length - 1] };
}

function resizeWindow(window: Size) {
  act(() => {
    native.window = window;
    for (const listener of native.dimensionListeners) listener({ window, screen: native.screen });
  });
}

function nativeInsets(insets: Insets, verticalInsets: Insets) {
  act(() => native.insetsChange!({
    nativeEvent: {
      frame: { x: 0, y: 0, width: native.window.width, height: native.window.height },
      insets,
      verticalCornerAdaptedInsets: verticalInsets,
      horizontalCornerAdaptedInsets: insets,
    },
  }));
}

beforeEach(() => {
  native.os = 'ios';
  native.screen = ipadScreen;
  native.window = ipadScreen;
  native.dimensionListeners.clear();
  native.insetsChange = null;
});

afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
});

describe('a screen under WindowControlsSafeArea', () => {
  it('starts under the window controls in an iPad window: the vertical corner-adapted top', () => {
    native.window = ipadWindow;
    const screen = mount();

    expect(screen.read()).toEqual(vertical);
    expect(screen.plain()).toEqual(regular);
  });

  it('hears the window fill the screen and shrink again', () => {
    const screen = mount();
    // Full screen: the plain insets, the very object the package gave, so nothing under it redraws.
    expect(screen.read()).toBe(screen.plain());

    resizeWindow(ipadWindow);
    expect(screen.read()).toEqual(vertical);

    resizeWindow(ipadScreen);
    expect(screen.read()).toBe(screen.plain());
    expect(screen.read()).toEqual(regular);
  });

  it('follows the native insets as they change in a window', () => {
    native.window = ipadWindow;
    const screen = mount();

    // Turned upright, the same window reports a taller status area and the controls below it.
    nativeInsets({ top: 24, right: 0, bottom: 20, left: 0 }, { top: 67, right: 0, bottom: 20, left: 0 });

    expect(screen.read()).toEqual({ top: 67, right: 0, bottom: 20, left: 0 });
    expect(screen.plain()).toEqual({ top: 24, right: 0, bottom: 20, left: 0 });

    // Only the corner-adapted top moves (the package keeps the plain insets' object when they are
    // equal): the screen still hears it.
    nativeInsets({ top: 24, right: 0, bottom: 20, left: 0 }, { top: 61, right: 0, bottom: 20, left: 0 });
    expect(screen.read()).toEqual({ top: 61, right: 0, bottom: 20, left: 0 });
  });

  it('changes nothing on Android, whatever the window', () => {
    native.os = 'android';
    native.window = ipadWindow;
    const screen = mount();

    expect(screen.read()).toBe(screen.plain());
  });

  it('stops hearing the window once it is gone', () => {
    mount();
    expect(native.dimensionListeners.size).toBe(1);

    act(() => tree!.unmount());
    tree = undefined;
    expect(native.dimensionListeners.size).toBe(0);
  });
});
