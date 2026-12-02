(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

const windowState = vi.hoisted(() => ({ size: { width: 411, height: 923, scale: 2.625, fontScale: 1 } }));

vi.mock('react-native', () => ({
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => windowState.size,
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => undefined },
}));
vi.mock('lucide-react-native', () => ({ Menu: () => null }));
vi.mock('@/components/workspace-side-menu', () => ({ WorkspaceSideMenu: () => null }));

import { WorkspaceSideMenuGestureLayer } from '../components/workspace-side-menu-gesture-layer';
import { AppShellContext } from '../lib/app-shell-context';
import { appShellFor, type AppShellLayout } from '../lib/app-shell-layout';
import { createSideMenuStore, SideMenuHostContext } from '../lib/side-menu-host';

interface Point {
  x: number;
  y: number;
}

/**
 * Drags a finger across the layer from `from` to `to`, both in the window's
 * coordinates (a touch's `pageX` and `pageY`), and says whether the side menu
 * opened. `shell` is the tabs' shell around the layer; without one the layer is
 * drawn outside the tabs, where the window is the frame.
 */
function dragOpensMenu(window: { width: number; height: number }, from: Point, to: Point, shell?: AppShellLayout) {
  windowState.size = { ...windowState.size, ...window };
  const store = createSideMenuStore();
  const layer = (
    <SideMenuHostContext.Provider value={store}>
      <WorkspaceSideMenuGestureLayer>
        <></>
      </WorkspaceSideMenuGestureLayer>
    </SideMenuHostContext.Provider>
  );
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(
      shell === undefined ? layer : <AppShellContext.Provider value={shell}>{layer}</AppShellContext.Provider>,
    );
  });
  const surface = tree.root.find((node) => typeof node.props.onTouchStart === 'function');
  renderer.act(() => {
    surface.props.onTouchStart({ nativeEvent: { touches: [{ pageX: from.x, pageY: from.y }] } });
    surface.props.onTouchEnd({ nativeEvent: { changedTouches: [{ pageX: to.x, pageY: to.y }] } });
  });
  const opened = store.isOpen();
  renderer.act(() => tree.unmount());
  return opened;
}

/**
 * Explore's left-edge drag opens the side menu (`lib/workspace-side-menu-gesture.ts`:
 * a drag that starts within 24pt of the edge and travels right). Beside the rail
 * or the sidebar the screen's edge is the navigation's right side, not the
 * window's: Explore starts there, and a drag from the window's own edge starts
 * on the rail, never on Explore.
 */
describe('the side menu edge drag', () => {
  const phone = { width: 411, height: 923 };

  it('opens from the window edge on a phone, and from nowhere further in', () => {
    const shell = appShellFor(phone);
    expect(dragOpensMenu(phone, { x: 12, y: 400 }, { x: 100, y: 410 }, shell)).toBe(true);
    expect(dragOpensMenu(phone, { x: 40, y: 400 }, { x: 128, y: 410 }, shell)).toBe(false);
  });

  it('opens from the edge of the screen beside the rail', () => {
    const unfolded = { width: 701, height: 841 };
    const shell = appShellFor(unfolded);
    expect(shell.navigationWidth).toBe(80);
    expect(dragOpensMenu(unfolded, { x: 92, y: 400 }, { x: 180, y: 410 }, shell)).toBe(true);
    // 32pt into the screen, where its own controls are pressed.
    expect(dragOpensMenu(unfolded, { x: 112, y: 400 }, { x: 200, y: 410 }, shell)).toBe(false);
  });

  it('opens from the edge of the screen beside the sidebar, open or folded', () => {
    const tablet = { width: 1280, height: 800 };
    const open = appShellFor(tablet);
    expect(open.navigationWidth).toBe(216);
    expect(dragOpensMenu(tablet, { x: 226, y: 400 }, { x: 314, y: 410 }, open)).toBe(true);
    const folded = appShellFor(tablet, { sidebarFolded: true });
    expect(dragOpensMenu(tablet, { x: 90, y: 400 }, { x: 178, y: 410 }, folded)).toBe(true);
    expect(dragOpensMenu(tablet, { x: 90, y: 400 }, { x: 178, y: 410 }, open)).toBe(false);
  });

  it('counts the safe area the rail runs under as the rail', () => {
    const sideways = { width: 923, height: 411 };
    const shell = appShellFor(sideways, { leftInset: 24 });
    expect(shell.navigationWidth).toBe(104);
    expect(dragOpensMenu(sideways, { x: 112, y: 200 }, { x: 200, y: 205 }, shell)).toBe(true);
  });

  it('keeps the window edge outside the tabs, whatever the window', () => {
    const unfolded = { width: 701, height: 841 };
    expect(dragOpensMenu(unfolded, { x: 12, y: 400 }, { x: 100, y: 410 })).toBe(true);
  });
});
