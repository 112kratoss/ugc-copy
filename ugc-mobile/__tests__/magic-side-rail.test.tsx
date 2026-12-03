import React from 'react';
import renderer, { act, type ReactTestInstance } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

const platform = vi.hoisted(() => ({ OS: 'android' as 'android' | 'ios' }));
const insets = vi.hoisted(() => ({ top: 24, bottom: 24, left: 0, right: 0 }));
/** Android's status bar as React Native reads it at launch (`StatusBar.currentHeight`), which `resolvedTopInset` floors the top at. */
const statusBar = vi.hoisted(() => ({ currentHeight: 24 }));
const haptics = vi.hoisted(() => ({ select: vi.fn(), medium: vi.fn() }));
const storage = vi.hoisted(() => new Map<string, string>());

vi.mock('react-native', () => ({
  Platform: { get OS() { return platform.OS; } },
  StatusBar: { get currentHeight() { return statusBar.currentHeight; } },
  Pressable: ({ children, style, ...props }: MockProps) =>
    React.createElement('pressable', {
      ...props,
      style: typeof style === 'function' ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false }) : style,
    }, children),
  ScrollView: ({ children, ...props }: MockProps) => React.createElement('scroll-view', props, children),
  StyleSheet: { hairlineWidth: 0.5 },
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 2, fontScale: 1 }),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => insets,
}));

vi.mock('expo-linear-gradient', () => ({
  LinearGradient: (props: MockProps) => React.createElement('linear-gradient', props),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      storage.set(key, value);
    },
  },
}));

vi.mock('@/lib/haptics', () => ({ haptic: haptics }));

vi.mock('lucide-react-native', () => {
  const icon = (name: string) => (props: Record<string, unknown>) => React.createElement(`${name}-icon`, props);
  return {
    Bell: icon('bell'),
    Compass: icon('compass'),
    Home: icon('home'),
    Menu: icon('menu'),
    PanelLeft: icon('panel-left'),
    Plus: icon('plus'),
    User: icon('user'),
  };
});

import { Bell, Compass, Home, User } from 'lucide-react-native';

import { MagicSideRail, type MagicSideRailProps } from '../components/magic-side-rail';
import { appShellFor, SIDEBAR_WIDTH, RAIL_WIDTH } from '../lib/app-shell-layout';
import { createSideMenuStore, SideMenuHostContext, type SideMenuStore } from '../lib/side-menu-host';
import { isSidebarFolded, resetSidebarPreferenceForTests, SIDEBAR_PREFERENCE_STORAGE_KEY } from '../lib/sidebar-preference';
import { themes } from '../lib/theme';

const darkTheme = themes.dark;

const PLACES = [
  { route: 'index', label: 'Home', Icon: Home },
  { route: 'showcase', label: 'Explore', Icon: Compass },
  { route: 'studio', label: 'Alerts', Icon: Bell },
  { route: 'profile', label: 'Profile', Icon: User },
] as const;

type Box = [x: number, y: number, width: number, height: number];

function renderRail(
  overrides: Partial<MagicSideRailProps> & { window?: { width: number; height: number }; folded?: boolean; leftInset?: number } = {},
  host: SideMenuStore | null = createSideMenuStore(),
  /** The Create control's box as the window reads it, for a press that measures it. */
  createBox: Box | null = null,
) {
  const { window = { width: 1280, height: 800 }, folded = false, leftInset = 0, ...props } = overrides;
  const onNavigate = vi.fn();
  const onCreate = vi.fn();
  const element = (
    <MagicSideRail
      shell={appShellFor(window, { sidebarFolded: folded, leftInset })}
      places={PLACES}
      activeRoute="index"
      alertsBadge={null}
      createLabel="Open create menu"
      createBusy={false}
      createMenuOpen={false}
      generationRing={null}
      onNavigate={onNavigate}
      onCreate={onCreate}
      {...props}
    />
  );
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      host ? <SideMenuHostContext.Provider value={host}>{element}</SideMenuHostContext.Provider> : element,
      {
        createNodeMock: (node) => (
          createBox && String(node.type) === 'pressable' && String((node.props as { accessibilityLabel?: string }).accessibilityLabel).startsWith('Open create menu')
            ? { measureInWindow: (done: (...box: Box) => void) => done(...createBox) }
            : null
        ),
      },
    );
  });
  return { tree, root: tree.root, onNavigate, onCreate };
}

function flatStyle(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatStyle));
  return (style ?? {}) as Record<string, unknown>;
}

/** The nearest host view above a node (the mocks put a composite between each host and its parent). */
function hostView(node: ReactTestInstance) {
  let current = node.parent;
  while (current && current.type !== 'view') current = current.parent;
  if (!current) throw new Error('no host view above the node');
  return current;
}

function panel(root: ReactTestInstance) {
  return root.find((node) => node.props.testID === 'side-rail');
}

/** The controls in the order the tree holds them, which is the order a screen reader reads them. */
function controls(root: ReactTestInstance) {
  return root.findAll((node) => String(node.type) === 'pressable').map((node) => ({
    label: node.props.accessibilityLabel as string,
    role: node.props.accessibilityRole as string,
    state: node.props.accessibilityState as Record<string, unknown> | undefined,
    node,
  }));
}

function control(root: ReactTestInstance, label: string) {
  const found = controls(root).find((entry) => entry.label === label);
  if (!found) throw new Error(`no control labelled ${label}`);
  return found;
}

/** The nearest host element above a node, whatever its type. */
function hostParent(node: ReactTestInstance) {
  let current = node.parent;
  while (current && typeof current.type !== 'string') current = current.parent;
  return current;
}

/**
 * The column's height as drawn: the scroll view's padding (the insets and the
 * space at each end) and every slot it stacks. Where the window holds it,
 * nothing scrolls and every control, the menu at the foot included, is on screen.
 */
function columnHeight(root: ReactTestInstance) {
  const scroll = root.find((node) => String(node.type) === 'scroll-view');
  const padding = flatStyle(scroll.props.contentContainerStyle);
  const slots = scroll.findAll((node) => String(node.type) === 'view' && hostParent(node) === scroll);
  return (padding.paddingTop as number)
    + (padding.paddingBottom as number)
    + slots.reduce((sum, slot) => sum + ((flatStyle(slot.props.style).height as number | undefined) ?? 0), 0);
}

/**
 * Phones held sideways, with the insets Android reported on the Pixel 9a
 * emulator (2026-12-03, `dumpsys window`, gesture navigation): a 52dp status
 * bar as tall as the camera cutout at the left, and the gesture bar's 24 below.
 * The second is a Galaxy S24's 1080 × 2340 at its 480dpi, turned.
 */
const PHONES_SIDEWAYS = [
  { name: 'Pixel 9a', window: { width: 923, height: 411 }, leftInset: 52, pitch: 48 },
  { name: 'Galaxy S24', window: { width: 780, height: 360 }, leftInset: 46, pitch: 44 },
] as const;

function holdPhoneSideways() {
  insets.top = 52;
  insets.bottom = 24;
  statusBar.currentHeight = 52;
}

/** A text's opacity, read from the nearest ancestor that sets one (the form's fade). */
function textOpacity(root: ReactTestInstance, text: string, nth = 0) {
  const nodes = root.findAll((node) => String(node.type) === 'text' && node.props.children === text);
  let node: ReactTestInstance | null = nodes[nth] ?? null;
  while (node) {
    const opacity = flatStyle(node.props.style).opacity;
    if (typeof opacity === 'number') return opacity;
    node = node.parent;
  }
  return 1;
}

describe('MagicSideRail', () => {
  beforeEach(() => {
    platform.OS = 'android';
    insets.top = 24;
    insets.bottom = 24;
    insets.left = 0;
    statusBar.currentHeight = 24;
    storage.clear();
    haptics.select.mockClear();
    resetSidebarPreferenceForTests();
  });

  afterEach(() => {
    resetSidebarPreferenceForTests();
  });

  it('opens as the web\'s labelled sidebar on a tablet held sideways', () => {
    const { root } = renderRail();
    expect(flatStyle(panel(root).props.style).width).toBe(SIDEBAR_WIDTH);
    // The labels beside the icons show, the rail's under them do not.
    expect(textOpacity(root, 'Explore', 1)).toBe(1);
    expect(textOpacity(root, 'Explore', 0)).toBe(0);
    const head = control(root, 'Hide sidebar');
    expect(head.state).toEqual({ expanded: true });
  });

  it('folds to the rail from the button at its head, and the device keeps the choice', async () => {
    const { root } = renderRail();
    act(() => {
      control(root, 'Hide sidebar').node.props.onPress();
    });
    expect(isSidebarFolded()).toBe(true);
    expect(haptics.select).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(storage.get(SIDEBAR_PREFERENCE_STORAGE_KEY)).toBe('folded');
  });

  it('draws the rail where the sidebar is folded, and opens it again from the same button', () => {
    const { root } = renderRail({ folded: true });
    expect(flatStyle(panel(root).props.style).width).toBe(RAIL_WIDTH);
    expect(textOpacity(root, 'Explore', 0)).toBe(1);
    expect(textOpacity(root, 'Explore', 1)).toBe(0);
    const head = control(root, 'Show sidebar');
    expect(head.state).toEqual({ expanded: false });
    act(() => {
      head.node.props.onPress();
    });
    expect(isSidebarFolded()).toBe(false);
  });

  it('keeps the fold button and every icon where they are in both forms', () => {
    const open = renderRail().root;
    const folded = renderRail({ folded: true }).root;
    const geometry = (root: ReactTestInstance) => controls(root).map(({ label, node }) => {
      const style = flatStyle(node.props.style);
      return { label: label.replace(/^(Hide|Show) sidebar$/, 'fold'), left: style.left, top: style.top };
    });
    expect(geometry(folded)).toEqual(geometry(open));
  });

  it('is the rail with no head on a window too narrow for the sidebar (an unfolded foldable, 701)', () => {
    const { root } = renderRail({ window: { width: 701, height: 841 } });
    expect(flatStyle(panel(root).props.style).width).toBe(RAIL_WIDTH);
    expect(controls(root).map((entry) => entry.label)).not.toContain('Hide sidebar');
    expect(controls(root).map((entry) => entry.label)).not.toContain('Show sidebar');
  });

  it('reads the navigation in order: the head, Create, the four places, the menu', () => {
    const { root } = renderRail({ activeRoute: 'showcase' });
    expect(controls(root).map(({ label, role }) => [label, role])).toEqual([
      ['Hide sidebar', 'button'],
      ['Open create menu', 'button'],
      ['Home', 'tab'],
      ['Explore', 'tab'],
      ['Alerts', 'tab'],
      ['Profile', 'tab'],
      ['Open menu', 'button'],
    ]);
    expect(controls(root).filter((entry) => entry.role === 'tab').map((entry) => entry.state)).toEqual([
      { selected: false },
      { selected: true },
      { selected: false },
      { selected: false },
    ]);
  });

  it('marks the place it is on in the app\'s coral and the others muted', () => {
    const { root } = renderRail({ activeRoute: 'profile' });
    const userIcon = root.find((node) => String(node.type) === 'user-icon');
    const homeIcon = root.find((node) => String(node.type) === 'home-icon');
    expect(userIcon.props.color).toBe(darkTheme.colors.primary);
    expect(homeIcon.props.color).toBe(darkTheme.colors.muted);
  });

  it('goes to a place on a press, with the selection haptic', () => {
    const { root, onNavigate } = renderRail();
    act(() => {
      control(root, 'Alerts').node.props.onPress();
    });
    expect(onNavigate).toHaveBeenCalledWith('studio');
    expect(haptics.select).toHaveBeenCalledTimes(1);
  });

  it('carries Alerts\' badge on its icon and in its label', () => {
    const { root } = renderRail({ alertsBadge: '3' });
    const alerts = control(root, 'Alerts, 3 unread');
    const badge = alerts.node.find((node) => String(node.type) === 'text' && node.props.children === '3');
    expect(flatStyle(badge.props.style).color).toBe(darkTheme.colors.onBadge);
    expect(flatStyle(hostView(badge).props.style).backgroundColor).toBe(darkTheme.colors.badge);
    expect(hostView(badge).props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('opens the create menu from the disc, and says when it is open or running', () => {
    const { root, onCreate } = renderRail({
      createLabel: 'Open create menu, 2 creations in progress',
      createBusy: true,
      createMenuOpen: true,
      generationRing: React.createElement('view', { testID: 'generation-ring' }),
    });
    const create = control(root, 'Open create menu, 2 creations in progress');
    expect(create.state).toEqual({ expanded: true, busy: true });
    expect(create.node.findAll((node) => node.props.testID === 'generation-ring')).toHaveLength(1);
    act(() => {
      create.node.props.onPress();
    });
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  // Foldables and tablets plan, W3: the create menu opens at the Create
  // control, beside the navigation (`placeMenuBeside`).
  it.each([
    ['the sidebar', { width: 1280, height: 800 }, 0, [12, 96, 192, 52] as Box, 216],
    ['the rail', { width: 701, height: 841 }, 0, [12, 40, 56, 52] as Box, 80],
    // A cutout at the left: the navigation runs under it, its controls right of it.
    ['the rail beside a cutout', { width: 923, height: 411 }, 32, [44, 40, 56, 52] as Box, 112],
    // Android reads a window from inside its system bars: the box comes back
    // shifted, and where the navigation ends shifts with it.
    ['the rail read from inside a bar at the left', { width: 923, height: 411 }, 0, [-36, 16, 56, 52] as Box, 32],
  ])('hands the create menu the Create control and where %s ends, as the window reads them', (_where, window, leftInset, box, edge) => {
    const { root, onCreate } = renderRail({ window, leftInset }, createSideMenuStore(), box);
    act(() => {
      control(root, 'Open create menu').node.props.onPress();
    });
    const [x, y, width, height] = box;
    expect(onCreate).toHaveBeenCalledWith({ anchor: { x, y, width, height }, edge });
  });

  it('opens the sheet when the Create control cannot be measured', () => {
    for (const box of [null, [Number.NaN, 0, 56, 52] as Box, [12, 40, 0, 0] as Box]) {
      const { root, onCreate } = renderRail({ window: { width: 701, height: 841 } }, createSideMenuStore(), box);
      act(() => {
        control(root, 'Open create menu').node.props.onPress();
      });
      expect(onCreate).toHaveBeenCalledTimes(1);
      expect(onCreate).toHaveBeenCalledWith(null);
    }
  });

  it('opens the side menu from its foot', () => {
    const host = createSideMenuStore();
    const { root } = renderRail({}, host);
    act(() => {
      control(root, 'Open menu').node.props.onPress();
    });
    expect(host.isOpen()).toBe(true);
  });

  it('draws no menu button where no side menu is hosted', () => {
    const { root } = renderRail({}, null);
    expect(controls(root).map((entry) => entry.label)).not.toContain('Open menu');
  });

  it('runs its surface under a left safe-area inset and stands its controls right of it', () => {
    const { root } = renderRail({ leftInset: 24, folded: true });
    expect(flatStyle(panel(root).props.style).width).toBe(RAIL_WIDTH + 24);
    const scroll = root.find((node) => String(node.type) === 'scroll-view');
    expect(flatStyle(scroll.props.contentContainerStyle).paddingLeft).toBe(24);
  });

  for (const phone of PHONES_SIDEWAYS) {
    it(`fits every control, the menu at its foot included, with no scroll on a ${phone.name} held sideways (${phone.window.width} × ${phone.window.height})`, () => {
      holdPhoneSideways();
      const { root } = renderRail({ window: phone.window, leftInset: phone.leftInset });
      expect(flatStyle(panel(root).props.style).width).toBe(RAIL_WIDTH + phone.leftInset);
      expect(controls(root).map((entry) => entry.label)).toEqual([
        'Open create menu', 'Home', 'Explore', 'Alerts', 'Profile', 'Open menu',
      ]);
      expect(columnHeight(root)).toBeLessThanOrEqual(phone.window.height);
      // The places close up to a 44pt control each, and keep it.
      expect(flatStyle(hostView(control(root, 'Home').node).props.style).height).toBe(phone.pitch);
      for (const { label, node } of controls(root)) {
        expect(flatStyle(node.props.style).height, label).toBeGreaterThanOrEqual(44);
      }
    });
  }

  it('draws no labels under the icons where the column has no room for them, and still names each place', () => {
    holdPhoneSideways();
    const { root } = renderRail({ window: { width: 923, height: 411 }, leftInset: 52 });
    // The one "Explore" left is the sidebar's, beside the icon, hidden in the rail.
    const labels = root.findAll((node) => String(node.type) === 'text' && node.props.children === 'Explore');
    expect(labels).toHaveLength(1);
    expect(textOpacity(root, 'Explore')).toBe(0);
    expect(control(root, 'Explore').role).toBe('tab');
    // A tablet keeps them.
    expect(renderRail({ window: { width: 701, height: 841 } }).root
      .findAll((node) => String(node.type) === 'text' && node.props.children === 'Explore')).toHaveLength(2);
  });

  it('clears only the system\'s own bar at its foot, not the dock\'s Android floor', () => {
    holdPhoneSideways();
    const scroll = renderRail({ window: { width: 780, height: 360 }, leftInset: 46 }).root
      .find((node) => String(node.type) === 'scroll-view');
    // The gesture bar's 24, as reported, and no space after the menu in the
    // tightest spacing; the dock floors the inset at 48 to float clear of it.
    expect(flatStyle(scroll.props.contentContainerStyle).paddingBottom).toBe(24);
  });

  it('starts under the status bar the screens beside it start under, where Android reports no top inset', () => {
    insets.top = 0;
    statusBar.currentHeight = 24;
    const scroll = renderRail().root.find((node) => String(node.type) === 'scroll-view');
    // `resolvedTopInset(0)`: the status bar's 24 from React Native, and the column's 8 under it.
    expect(flatStyle(scroll.props.contentContainerStyle).paddingTop).toBe(24 + 8);
  });

  it('draws each platform\'s own Create disc', () => {
    platform.OS = 'android';
    expect(renderRail().root.findAll((node) => String(node.type) === 'linear-gradient')).toHaveLength(1);
    platform.OS = 'ios';
    expect(renderRail().root.findAll((node) => String(node.type) === 'linear-gradient')).toHaveLength(0);
  });

  it('meets 44pt with every control in both forms', () => {
    for (const folded of [false, true]) {
      for (const window of [{ width: 1280, height: 800 }, { width: 923, height: 411 }, { width: 780, height: 360 }]) {
        const { root } = renderRail({ folded, window });
        for (const { label, node } of controls(root)) {
          const style = flatStyle(node.props.style);
          expect(style.width, label).toBeGreaterThanOrEqual(44);
          expect(style.height, label).toBeGreaterThanOrEqual(44);
        }
      }
    }
  });
});
