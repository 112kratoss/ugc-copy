// Define React Native development globals for react-test-renderer.
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import fs from 'node:fs';
import path from 'node:path';

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

const routerState = vi.hoisted(() => ({ push: vi.fn() }));

/** The window the drawer is drawn in: a phone's unless a test says otherwise. */
const windowState = vi.hoisted(() => ({ size: { width: 390, height: 844, scale: 3, fontScale: 1 } }));

/**
 * The navigation container as the drawer's hand-off reads it
 * (`lib/menu-handoff.ts`): the focused route, and the `state` event the real
 * container emits once a navigation has been committed. `land` is that event.
 */
const container = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const fake = {
    routeKey: 'index-key',
    listeners,
    ref: {
      isReady: () => true,
      getCurrentRoute: () => ({ key: fake.routeKey, name: fake.routeKey.replace(/-key$/, '') }),
      addListener: (_type: string, callback: () => void) => {
        listeners.add(callback);
        return () => {
          listeners.delete(callback);
        };
      },
    },
    land(routeKey: string) {
      fake.routeKey = routeKey;
      for (const listener of [...listeners]) listener();
    },
  };
  return fake;
});

vi.mock('expo-router', () => ({ router: routerState, useNavigationContainerRef: () => container.ref }));

// Under test the drawer draws without its Modal or animation (IS_TEST_ENVIRONMENT).
vi.mock('react-native', () => ({
  Animated: {},
  BackHandler: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
  Modal: ({ children }: MockProps) => React.createElement('modal', null, children),
  PanResponder: { create: () => ({ panHandlers: {} }) },
  Pressable: ({ children, style, ...props }: MockProps) => React.createElement('pressable', {
    ...props,
    style: typeof style === 'function' ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false }) : style,
  }, children),
  ScrollView: ({ children, ...props }: MockProps) => React.createElement('scroll-view', props, children),
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => windowState.size,
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }),
}));

vi.mock('lucide-react-native', () => {
  const icon = (name: string) => (props: Record<string, unknown>) => React.createElement(name, props);
  return {
    BadgeCheck: icon('badge-check-icon'),
    ChevronRight: icon('chevron-right-icon'),
    CircleHelp: icon('circle-help-icon'),
    Crown: icon('crown-icon'),
    Gift: icon('gift-icon'),
    Layers3: icon('layers-icon'),
    LayoutDashboard: icon('layout-dashboard-icon'),
    LogIn: icon('log-in-icon'),
    LogOut: icon('log-out-icon'),
    PackageOpen: icon('package-open-icon'),
    Settings: icon('settings-icon'),
    Sparkles: icon('sparkles-icon'),
    Wallet: icon('wallet-icon'),
    X: icon('x-icon'),
  };
});

vi.mock('@/components/sheet-chrome', () => ({ SHEET_DISMISS_DISTANCE: 100, SHEET_DISMISS_VELOCITY: 0.6 }));
vi.mock('@/components/ui', async (importOriginal) => {
  // The real controls (`SegmentedControl` and the buttons): what the screen draws is what is pressed.
  const actual = await importOriginal<typeof import('@/components/ui')>();
  return {
    ...actual,
    BrandLockup: () => React.createElement('brand-lockup'),
  };
});
vi.mock('@/lib/dialog', () => ({ showMessageDialog: vi.fn() }));
vi.mock('@/lib/motion', async (importOriginal) => ({
  usePressMotion: (await importOriginal<typeof import('@/lib/motion')>()).usePressMotion,
  useReducedMotion: () => true,
}));
vi.mock('@/lib/platform-glyphs', () => ({
  CloseGlyph: (props: Record<string, unknown>) => React.createElement('close-glyph', props),
}));
vi.mock('@/lib/safe-area', () => ({
  resolvedTopInset: (inset: number) => inset,
  resolvedBottomInset: (inset: number) => inset,
}));

import { HomeSideMenu } from '../components/home-side-menu';
import { noteRootScreenArrived, resetRootScreenArrivals } from '../lib/root-screen-arrivals';
import { appTheme, themes } from '../lib/theme';

function renderMenu(
  totalSalesUsdCents: number | null,
  {
    onClose = vi.fn(),
    onSignOut = async () => undefined,
    signedIn = true,
    supportUpdatesUnseen,
  }: { onClose?: () => void; onSignOut?: () => Promise<void>; signedIn?: boolean; supportUpdatesUnseen?: boolean } = {},
) {
  container.routeKey = 'index-key';
  container.listeners.clear();
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(
      <HomeSideMenu
        visible
        onClose={onClose}
        user={signedIn ? { id: 'user-1', email: 'luna@example.com', user_metadata: {} } as never : null}
        profile={signedIn ? { displayName: 'Luna Dreams', username: 'luna-dreams' } as never : null}
        credits={1200}
        totalSalesUsdCents={totalSalesUsdCents}
        onSignOut={onSignOut}
        supportUpdatesUnseen={supportUpdatesUnseen}
      />,
    );
  });
  return tree;
}

function texts(tree: renderer.ReactTestRenderer) {
  return tree.root
    .findAll((node) => node.type === 'text' && typeof node.props.children === 'string')
    .map((node) => node.props.children as string);
}

function earningsCard(tree: renderer.ReactTestRenderer) {
  return tree.root.find((node) => node.type === 'view'
    && typeof node.props.accessibilityLabel === 'string'
    && node.props.accessibilityLabel.startsWith('Tracked earnings'));
}

/**
 * 03-2 / 10-08 DONE 12: the menu called the lifetime earnings "Total sales", a
 * count's word on a dollar figure, after Your Sales had renamed the same number
 * "Tracked earnings". It is not the Wallet's withdrawable balance either.
 */
describe('HomeSideMenu earnings', () => {
  it('calls the dollar figure "Tracked earnings", as Your Sales does', () => {
    const tree = renderMenu(1250);

    expect(texts(tree)).toEqual(expect.arrayContaining(['Tracked earnings', '$12.50']));
    expect(texts(tree)).not.toContain('Total sales');
    expect(earningsCard(tree).props.accessibilityLabel).toBe('Tracked earnings $12.50');
  });

  it('prints whole dollars with their cents', () => {
    const tree = renderMenu(500);

    expect(texts(tree)).toContain('$5.00');
    expect(earningsCard(tree).props.accessibilityLabel).toBe('Tracked earnings $5.00');
  });

  it('draws a dash, never $0, until the profile answers', () => {
    const tree = renderMenu(null);

    expect(texts(tree)).toEqual(expect.arrayContaining(['Tracked earnings', '–']));
    expect(texts(tree).some((text) => text.startsWith('$'))).toBe(false);
    expect(earningsCard(tree).props.accessibilityLabel).toBe('Tracked earnings loading');
  });
});

// Recipe audit B-F9: the buyer's library was "Your Recipes", which read like
// the recipes they made, under "Recipe Sales"; the web called it "Unlocks".
describe('HomeSideMenu library row', () => {
  it('calls the buyer\'s library "Unlocked recipes" and opens it', () => {
    routerState.push.mockClear();
    const tree = renderMenu(1250);

    expect(texts(tree)).toContain('Unlocked recipes');
    expect(texts(tree)).not.toContain('Your Recipes');
    const row = tree.root.find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Unlocked recipes');
    renderer.act(() => row.props.onPress());
    expect(routerState.push).toHaveBeenCalledWith('/unlocks?openedFrom=menu');
  });
});

/**
 * A row opens its screen at the tap and the drawer leaves over it once it has
 * been built (`lib/menu-handoff.ts`). It used to close as it pushed, and since
 * expo-router builds a pushed screen a render later, the drawer slid away first
 * and Home showed until Settings came in, 450–860 ms after the tap (Pixel 9a
 * emulator, 2026-11-03).
 */
describe('HomeSideMenu hand-off', () => {
  beforeEach(() => {
    resetRootScreenArrivals();
  });

  const pressable = (tree: renderer.ReactTestRenderer, label: string) => (
    tree.root.find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === label)
  );
  const drawerShown = (tree: renderer.ReactTestRenderer) => (
    tree.root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Settings').length > 0
  );

  it('pushes at the tap and stays, the row held, until the screen is on screen under it', () => {
    routerState.push.mockClear();
    const onClose = vi.fn();
    const tree = renderMenu(1250, { onClose });

    renderer.act(() => pressable(tree, 'Settings').props.onPress());

    expect(routerState.push).toHaveBeenCalledWith('/settings?openedFrom=menu');
    // Neither closed nor told to close before Settings exists.
    expect(onClose).not.toHaveBeenCalled();
    expect(drawerShown(tree)).toBe(true);
    expect(pressable(tree, 'Settings').props.style.opacity).toBe(appTheme.opacity.pressed);
    expect(pressable(tree, 'Help & Support').props.style.opacity).toBe(1);

    // Built is not yet drawn: Settings' route has moved, its screen is not shown.
    renderer.act(() => container.land('settings-key'));
    expect(onClose).not.toHaveBeenCalled();
    expect(drawerShown(tree)).toBe(true);

    renderer.act(() => noteRootScreenArrived('settings-key'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(drawerShown(tree)).toBe(false);
  });

  it('stays closed when Back returns to Home before the owner has closed it', () => {
    routerState.push.mockClear();
    // The owner's close lands in a later render than the drawer's exit; until
    // then `visible` is still true.
    const onClose = vi.fn();
    const tree = renderMenu(1250, { onClose });

    renderer.act(() => pressable(tree, 'Settings').props.onPress());
    renderer.act(() => container.land('settings-key'));
    renderer.act(() => noteRootScreenArrived('settings-key'));
    expect(drawerShown(tree)).toBe(false);

    renderer.act(() => container.land('index-key'));

    expect(drawerShown(tree)).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
    // Nothing is listened to once the hand-off has landed.
    expect(container.listeners.size).toBe(0);
  });

  // Owner, 2026-11-26: the support option opens the chat, with no page of cards before it.
  it('opens the support chat itself from Help & Support', () => {
    routerState.push.mockClear();
    const tree = renderMenu(1250);

    renderer.act(() => pressable(tree, 'Help & Support').props.onPress());

    expect(routerState.push).toHaveBeenCalledWith('/support?openedFrom=menu');
    expect(pressable(tree, 'Help & Support').props.style.opacity).toBe(appTheme.opacity.pressed);
  });

  it('opens one screen for two quick taps, on any rows', () => {
    routerState.push.mockClear();
    const tree = renderMenu(1250);
    const settings = pressable(tree, 'Settings');
    const help = pressable(tree, 'Help & Support');

    renderer.act(() => {
      settings.props.onPress();
      help.props.onPress();
      settings.props.onPress();
    });

    expect(routerState.push).toHaveBeenCalledTimes(1);
    expect(routerState.push).toHaveBeenCalledWith('/settings?openedFrom=menu');
  });

  it('holds the profile and credits cards the same way', () => {
    routerState.push.mockClear();
    const tree = renderMenu(1250);

    renderer.act(() => pressable(tree, 'Open profile for Luna Dreams').props.onPress());

    expect(routerState.push).toHaveBeenCalledWith('/profile');
    expect(pressable(tree, 'Open profile for Luna Dreams').props.style.opacity).toBe(appTheme.opacity.pressed);
    expect(pressable(tree, '1,200 credits. Open credits').props.style.opacity).toBe(1);
  });

  it('hands a guest\'s Sign in to the sign-in screen the same way', () => {
    routerState.push.mockClear();
    const onClose = vi.fn();
    const tree = renderMenu(null, { onClose, signedIn: false });

    renderer.act(() => {
      void pressable(tree, 'Sign in').props.onPress();
    });

    expect(routerState.push).toHaveBeenCalledWith('/auth');
    expect(onClose).not.toHaveBeenCalled();
    renderer.act(() => container.land('auth-key'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('steps aside at once for a sign-out, which opens no screen, and takes no row after it', async () => {
    routerState.push.mockClear();
    const onClose = vi.fn();
    const onSignOut = vi.fn(async () => undefined);
    const tree = renderMenu(1250, { onClose, onSignOut });

    await renderer.act(async () => {
      await pressable(tree, 'Sign out').props.onPress();
    });
    renderer.act(() => pressable(tree, 'Settings').props.onPress());

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(routerState.push).not.toHaveBeenCalled();
  });
});


/**
 * Owner, 2026-11-26: Help & Support gains Updates. While one is newer than
 * this phone's last look there, a dot on the Help & Support row says so; the
 * row still opens the chat, where the Updates tab carries the same dot.
 */
describe('HomeSideMenu unread updates dot', () => {
  const helpRow = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => String(node.type) === 'pressable'
    && String(node.props.accessibilityLabel).startsWith('Help & Support'));
  // The drawer draws in the app's scheme; under test that is the default one, dark.
  const dots = (tree: renderer.ReactTestRenderer) => helpRow(tree).findAll((node) => String(node.type) === 'view'
    && (node.props.style as { backgroundColor?: string } | undefined)?.backgroundColor === themes.dark.colors.badge);

  it('draws no dot, and says nothing more, until an update is unseen', () => {
    const tree = renderMenu(1250);
    expect(helpRow(tree).props.accessibilityLabel).toBe('Help & Support');
    expect(helpRow(tree).findAll((node) => String(node.type) === 'view' && node.props.accessibilityElementsHidden === true)).toHaveLength(0);
    expect(dots(tree)).toHaveLength(0);
  });

  it('draws a dot in the badge colour on Help & Support, and says "New updates" to a screen reader', () => {
    const tree = renderMenu(1250, { supportUpdatesUnseen: true });
    const row = helpRow(tree);
    expect(row.props.accessibilityLabel).toBe('Help & Support, New updates');
    const [dot] = row.findAll((node) => String(node.type) === 'view' && node.props.accessibilityElementsHidden === true);
    expect(dot.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(dot.props.style).toMatchObject({ width: 8, height: 8, borderRadius: appTheme.radii.pill });
    expect(dots(tree)).toEqual([dot]);
    // No other row carries one.
    expect(tree.root.findAll((node) => String(node.type) === 'view' && node.props.accessibilityElementsHidden === true)).toHaveLength(1);
  });

  it('still opens the support chat itself from the row with the dot', () => {
    routerState.push.mockClear();
    const tree = renderMenu(1250, { supportUpdatesUnseen: true });
    renderer.act(() => helpRow(tree).props.onPress());
    expect(routerState.push).toHaveBeenCalledWith('/support?openedFrom=menu');
  });
});

describe('HomeSideMenu on a wide window', () => {
  const phone = { width: 390, height: 844, scale: 3, fontScale: 1 };
  // Each render here prints react-test-renderer's deprecation notice and nothing
  // else of use; held back, so this block adds no console traffic to the file
  // (vitest reported "Closing rpc while onUserConsoleLog was pending" for it
  // under the whole suite). Anything else still prints.
  let consoleError: MockInstance<typeof console.error>;

  beforeEach(() => {
    resetRootScreenArrivals();
    windowState.size = phone;
    const print = console.error.bind(console);
    consoleError = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (typeof args[0] === 'string' && args[0].startsWith('react-test-renderer is deprecated')) return;
      print(...args);
    });
  });

  afterEach(() => {
    consoleError.mockRestore();
    windowState.size = phone;
  });

  /** The account button and what holds it: inside the drawer's scroll, or after it. */
  function accountButtonPlace(tree: renderer.ReactTestRenderer, label: 'Sign in' | 'Sign out') {
    const button = tree.root.find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === label);
    const scroll = tree.root.find((node) => String(node.type) === 'scroll-view');
    const inScroll = scroll.findAll((node) => node === button).length > 0;
    return { button, scroll, inScroll };
  }

  it('keeps a phone\'s drawer as it was: one scroll, the account button at its end, the status bar in its padding', () => {
    const tree = renderMenu(null);
    const { inScroll, scroll } = accountButtonPlace(tree, 'Sign out');
    expect(inScroll).toBe(true);
    // The spacer that pushes the button to the foot of a tall window is still there.
    expect(scroll.findAll((node) => String(node.type) === 'view' && (node.props.style as { flex?: number })?.flex === 1)).not.toHaveLength(0);
    expect(scroll.props.contentContainerStyle).toMatchObject({ paddingTop: 24 + 12, paddingBottom: 24 + 16 });
    expect(scroll.props).toMatchObject({ showsVerticalScrollIndicator: false, persistentScrollbar: false });
    renderer.act(() => tree.unmount());
  });

  it('pins the account button under the rows on a tablet held sideways, and scrolls the rows below the status bar', () => {
    // Phase 0 (`android-20`): 800dp tall, the button half off the screen at rest.
    windowState.size = { width: 1280, height: 800, scale: 2, fontScale: 1 };
    const tree = renderMenu(null, { signedIn: false });
    const { inScroll, scroll } = accountButtonPlace(tree, 'Sign in');
    expect(inScroll).toBe(false);
    expect(scroll.props.contentContainerStyle).toMatchObject({ paddingTop: 12, paddingBottom: 16 });
    // The drawer itself clears the status bar, so nothing scrolls under the clock.
    const drawer = tree.root.find((node) => String(node.type) === 'view' && node.props.accessibilityViewIsModal === true);
    expect(drawer.props.style).toMatchObject({ paddingTop: 24 });
    // The footer clears the bottom inset, where the scroll used to, under a hairline.
    const footer = drawer.findAll((node) => String(node.type) === 'view' && (node.props.style as { paddingBottom?: number })?.paddingBottom === 24 + 16);
    expect(footer).toHaveLength(1);
    expect(footer[0].props.style).toMatchObject({ paddingTop: 12, borderTopWidth: 1 });
    // A row can end exactly at the hairline, so the scrollbar says the rows scroll.
    expect(scroll.props).toMatchObject({ showsVerticalScrollIndicator: true, persistentScrollbar: true });
    renderer.act(() => tree.unmount());
  });

  it('pins it from the first medium width and never below', () => {
    for (const [width, pinned] of [[599, false], [600, true]] as const) {
      windowState.size = { ...phone, width };
      const tree = renderMenu(null);
      expect(accountButtonPlace(tree, 'Sign out').inScroll).toBe(!pinned);
      renderer.act(() => tree.unmount());
    }
  });
});

/**
 * Review of #974: a new row opening a root Stack screen, left off
 * `MENU_SCREENS_ARRIVING_IN_PLACE`, would push it with the default animation
 * and bring Home back between the menu and the screen. Every row is pressed
 * here, and each root Stack screen one opens must arrive in place.
 */
describe('HomeSideMenu rows and the screens that arrive in place', () => {
  const appDir = path.join(__dirname, '..', 'app');
  /** A root Stack screen, other than Sign in's full-screen modal: what must arrive in place. */
  const isRootStackScreen = (route: string) => {
    const name = route.replace(/^\//, '');
    return name !== 'auth'
      && fs.existsSync(path.join(appDir, `${name}.tsx`))
      && !fs.existsSync(path.join(appDir, '(tabs)', `${name}.tsx`));
  };

  it('pushes every root Stack screen a row opens with the arrival param', () => {
    const labels = renderMenu(1250).root
      .findAll((node) => String(node.type) === 'pressable' && typeof node.props.accessibilityLabel === 'string')
      .map((node) => node.props.accessibilityLabel as string)
      .filter((label) => label !== 'Close menu' && label !== 'Sign out');
    expect(labels.length).toBeGreaterThanOrEqual(7);

    const pushed: string[] = [];
    for (const label of labels) {
      resetRootScreenArrivals();
      routerState.push.mockClear();
      const tree = renderMenu(1250);
      const row = tree.root.find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === label);
      renderer.act(() => row.props.onPress());
      for (const [href] of routerState.push.mock.calls as [string][]) pushed.push(href);
    }

    const stackScreens = pushed.filter((href) => isRootStackScreen(href.split('?')[0]));
    // A positive control: the rows do open root Stack screens.
    expect(stackScreens.map((href) => href.split('?')[0])).toEqual(
      expect.arrayContaining(['/settings', '/seller-dashboard', '/support']),
    );
    for (const href of stackScreens) expect(href, href).toMatch(/\?openedFrom=menu$/);
    // And the tabs go as they are.
    expect(pushed).toEqual(expect.arrayContaining(['/profile', '/pricing']));
  });
});
