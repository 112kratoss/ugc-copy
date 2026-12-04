import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  RAIL_WIDTH,
  SIDEBAR_WIDTH,
  NO_SIDE_INSETS,
  ROOM_EDGE_SWIPE_WIDTH,
  ROOT_ROUTES_KEEPING_THE_WINDOW,
  ROOT_ROUTES_PRESENTED_AS_SHEETS,
  ROOT_ROUTES_WITH_OWN_HORIZONTAL_DRAGS,
  appShellFor,
  dockShellFor,
  rootRailState,
  rootRouteBackSwipe,
  rootRouteStandsBeside,
  sideInsetsFor,
  tabContentBottomRoom,
  tabSceneMarginLeft,
  tabSceneMarginRight,
  tabRouteHref,
  type AppShellLayout,
  type TabNavigation,
} from '../lib/app-shell-layout';
import { getMagicTabBarMetrics } from '../lib/tab-bar-layout';

/**
 * The shell the tabs are drawn in (foldables and tablets plan, W0 and W1):
 * where the navigation goes and how much room it leaves the tab screens. A
 * compact window keeps the dock exactly as a phone always has; from 600pt an
 * icon rail stands at the left, and from 768pt the web's labelled sidebar,
 * which a person may fold back to the rail.
 */

/** The widths the brief checks, each held tall and short. */
const WIDTHS = [411, 599, 600, 701, 767, 768, 800, 839, 840, 951, 1180, 1280];

/** What stands at the side of each width: tall (800pt) and short (411pt, a phone turned sideways is that short). */
const EXPECTED: Record<number, { tall: TabNavigation; short: TabNavigation }> = {
  411: { tall: 'dock', short: 'dock' },
  599: { tall: 'dock', short: 'dock' },
  600: { tall: 'rail', short: 'rail' },
  701: { tall: 'rail', short: 'rail' },
  767: { tall: 'rail', short: 'rail' },
  768: { tall: 'sidebar', short: 'rail' },
  800: { tall: 'sidebar', short: 'rail' },
  839: { tall: 'sidebar', short: 'rail' },
  840: { tall: 'sidebar', short: 'rail' },
  951: { tall: 'sidebar', short: 'rail' },
  1180: { tall: 'sidebar', short: 'rail' },
  1280: { tall: 'sidebar', short: 'rail' },
};

const SIDE: Record<TabNavigation, number> = { dock: 0, rail: 80, sidebar: 216 };

describe('appShellFor', () => {
  it('draws the rail at 80pt and the sidebar at 216pt, as the owner decided', () => {
    expect(RAIL_WIDTH).toBe(80);
    expect(SIDEBAR_WIDTH).toBe(216);
  });

  for (const width of WIDTHS) {
    for (const [held, height] of [['tall', 800], ['short', 411]] as const) {
      const navigation = EXPECTED[width][held];
      it(`stands the ${navigation} at the side of a window ${width} × ${height}`, () => {
        const shell = appShellFor({ width, height });
        expect(shell.navigation).toBe(navigation);
        expect(shell.navigationWidth).toBe(SIDE[navigation]);
        expect(shell.frame.width).toBe(width - SIDE[navigation]);
        expect(shell.frame.height).toBe(height);
        expect(shell.window).toEqual({ width, height });
      });
    }
  }

  it('keeps the dock on a compact window (every phone upright), byte for byte as before', () => {
    for (const width of [320, 360, 379, 380, 393, 411, 430, 599]) {
      for (const height of [411, 780, 852, 923]) {
        const shell = appShellFor({ width, height }, { sidebarFolded: true });
        expect(shell).toEqual(dockShellFor({ width, height }));
        expect(shell).toEqual({
          window: { width, height },
          navigation: 'dock',
          navigationWidth: 0,
          navigationInset: 0,
          frameLeft: 0,
          frameRight: 0,
          holdsSidebar: false,
          frame: { width, height, windowClass: 'compact' },
        });
      }
    }
  });

  it('leaves the rooms the plan names: a foldable, a tablet both ways, a phone turned sideways, a Duo opened', () => {
    // A foldable unfolded: the rail, 621 left beside it.
    expect(appShellFor({ width: 701, height: 841 }).frame.width).toBe(621);
    // A tablet upright: the sidebar, 584 left; folded to the rail, 720.
    expect(appShellFor({ width: 800, height: 1280 }).frame.width).toBe(584);
    expect(appShellFor({ width: 800, height: 1280 }, { sidebarFolded: true }).frame.width).toBe(720);
    // A tablet sideways: the sidebar, 1064 left; folded, 1200.
    expect(appShellFor({ width: 1280, height: 800 }).frame.width).toBe(1064);
    expect(appShellFor({ width: 1280, height: 800 }, { sidebarFolded: true }).frame.width).toBe(1200);
    // A phone turned sideways: 411 tall, too short for the sidebar's list; the
    // rail takes 80 of 923 where the dock took about 90 of its 411.
    const sideways = appShellFor({ width: 923, height: 411 });
    expect(sideways.navigation).toBe('rail');
    expect(sideways.frame).toEqual({ width: 843, height: 411, windowClass: 'expanded' });
    // A Duo opened flat: the sidebar.
    expect(appShellFor({ width: 951, height: 669 }).navigation).toBe('sidebar');
  });

  it('folds the sidebar to the rail where the person chose it, and changes nothing where no sidebar stands', () => {
    for (const width of WIDTHS) {
      for (const height of [800, 411]) {
        const open = appShellFor({ width, height });
        const folded = appShellFor({ width, height }, { sidebarFolded: true });
        if (open.navigation === 'sidebar') {
          expect(folded.navigation).toBe('rail');
          expect(folded.navigationWidth).toBe(RAIL_WIDTH);
          expect(folded.holdsSidebar).toBe(true);
        } else {
          expect(folded).toEqual(open);
        }
      }
    }
  });

  it('holds the sidebar, open or folded, only from 768pt wide and 480pt tall', () => {
    expect(appShellFor({ width: 767, height: 1024 }).holdsSidebar).toBe(false);
    expect(appShellFor({ width: 768, height: 1024 }).holdsSidebar).toBe(true);
    expect(appShellFor({ width: 768, height: 1024 }, { sidebarFolded: true }).holdsSidebar).toBe(true);
    expect(appShellFor({ width: 1280, height: 479 }).holdsSidebar).toBe(false);
    expect(appShellFor({ width: 1280, height: 479 }).navigation).toBe('rail');
    expect(appShellFor({ width: 1280, height: 480 }).navigation).toBe('sidebar');
    expect(appShellFor({ width: 599, height: 1280 }).holdsSidebar).toBe(false);
  });

  it("runs the navigation under the window's left inset, and starts the frame after both", () => {
    const rail = appShellFor({ width: 923, height: 411 }, { leftInset: 24 });
    expect(rail.navigationInset).toBe(24);
    expect(rail.navigationWidth).toBe(104);
    expect(rail.frame.width).toBe(819);
    const sidebar = appShellFor({ width: 1280, height: 800 }, { leftInset: 32 });
    expect(sidebar.navigationWidth).toBe(248);
    expect(sidebar.frame.width).toBe(1032);
    // An inset that is not a size counts as none.
    for (const leftInset of [-12, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(appShellFor({ width: 1280, height: 800 }, { leftInset })).toEqual(appShellFor({ width: 1280, height: 800 }));
    }
  });

  it("gives the frame the window's class: what kind of layout it gets, while the frame sizes it", () => {
    const classes: [number, string][] = [
      [599, 'compact'], [600, 'medium'], [640, 'medium'], [679, 'medium'], [680, 'medium'], [701, 'medium'],
      [767, 'medium'], [768, 'medium'], [800, 'medium'], [839, 'medium'], [840, 'expanded'], [1280, 'expanded'],
    ];
    for (const [width, windowClass] of classes) {
      expect(appShellFor({ width, height: 900 }).frame.windowClass).toBe(windowClass);
    }
    // A frame under 600 beside the rail is still a medium window's.
    expect(appShellFor({ width: 640, height: 900 }).frame).toEqual({ width: 560, height: 900, windowClass: 'medium' });
  });

  it('answers a fold, an unfold and a turn with the window it is given, nothing carried over', () => {
    const phone = appShellFor({ width: 411, height: 923 });
    const unfolded = appShellFor({ width: 701, height: 841 });
    const folded = appShellFor({ width: 411, height: 923 });
    expect(unfolded.navigation).toBe('rail');
    expect(folded).toEqual(phone);
    expect(appShellFor({ width: 1280, height: 800 }).navigation).toBe('sidebar');
  });

  it('copies the window rather than handing it back, so a caller cannot change the answer', () => {
    for (const window of [{ width: 411, height: 923 }, { width: 701, height: 841 }]) {
      const shell = appShellFor(window);
      expect(shell.frame).not.toBe(window);
      expect(shell.window).not.toBe(window);
    }
  });
});

// W8 (archive/foldables-and-tablets-2026-12-01/w8-right-inset/BRIEF.md): the
// iPhone Duo reports a right inset of 84pt on both screens (C5), and a phone
// turned with its camera cutout to the right one of about 24 to 48. Nothing a
// person presses or reads stands under it: the room the tab screens get is the
// window less both side insets, and where both are 0 nothing changes.
describe("the window's side insets", () => {
  it('reads an inset as a size above 0, or none', () => {
    expect(sideInsetsFor({ left: 24, right: 84 })).toEqual({ left: 24, right: 84 });
    expect(sideInsetsFor({ left: 0 })).toEqual({ left: 0, right: 0 });
    expect(sideInsetsFor(null)).toEqual(NO_SIDE_INSETS);
    expect(sideInsetsFor(undefined)).toEqual(NO_SIDE_INSETS);
    for (const bad of [-12, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(sideInsetsFor({ left: bad, right: bad })).toEqual(NO_SIDE_INSETS);
    }
    expect(NO_SIDE_INSETS).toEqual({ left: 0, right: 0 });
    expect(Object.isFrozen(NO_SIDE_INSETS)).toBe(true);
  });

  it("ends the frame before the right inset, beside the rail and the sidebar", () => {
    // A phone turned with its camera to the right (rotation 3).
    const rail = appShellFor({ width: 923, height: 411 }, { rightInset: 48 });
    expect(rail).toMatchObject({ navigation: 'rail', navigationWidth: 80, frameLeft: 80, frameRight: 48 });
    expect(rail.frame.width).toBe(795);
    // The iPhone Duo opened: 951 x 669, 84 on the right.
    const sidebar = appShellFor({ width: 951, height: 669 }, { rightInset: 84 });
    expect(sidebar).toMatchObject({ navigation: 'sidebar', navigationWidth: 216, frameLeft: 216, frameRight: 84 });
    expect(sidebar.frame.width).toBe(651);
    const folded = appShellFor({ width: 951, height: 669 }, { rightInset: 84, sidebarFolded: true });
    expect(folded.frame.width).toBe(787);
  });

  it('keeps both sides at once, and the frame and its margins always make the window', () => {
    const both = appShellFor({ width: 923, height: 411 }, { leftInset: 24, rightInset: 48 });
    expect(both).toMatchObject({ navigationInset: 24, navigationWidth: 104, frameLeft: 104, frameRight: 48 });
    expect(both.frame.width).toBe(771);
    for (const window of [{ width: 411, height: 923 }, { width: 466, height: 920 }, { width: 701, height: 841 }, { width: 923, height: 411 }, { width: 1280, height: 800 }]) {
      for (const [leftInset, rightInset] of [[0, 0], [24, 0], [0, 48], [24, 48], [0, 84]]) {
        for (const sidebarFolded of [false, true]) {
          const shell = appShellFor(window, { leftInset, rightInset, sidebarFolded });
          expect(shell.frameLeft + shell.frame.width + shell.frameRight).toBe(window.width);
          expect(shell.frameRight).toBe(rightInset);
        }
      }
    }
  });

  it('keeps the dock clear of both sides on a compact window, as the iPhone Duo closed needs', () => {
    // The Duo closed: 466pt wide, 84 on the right.
    const closed = appShellFor({ width: 466, height: 920 }, { rightInset: 84 });
    expect(closed).toEqual(dockShellFor({ width: 466, height: 920 }, { left: 0, right: 84 }));
    expect(closed).toMatchObject({ navigation: 'dock', navigationWidth: 0, navigationInset: 0, frameLeft: 0, frameRight: 84 });
    expect(closed.frame).toEqual({ width: 382, height: 920, windowClass: 'compact' });
    const turnedLeft = appShellFor({ width: 560, height: 360 }, { leftInset: 24 });
    expect(turnedLeft).toMatchObject({ navigation: 'dock', frameLeft: 24, frameRight: 0 });
    expect(turnedLeft.frame.width).toBe(536);
  });

  it('lets the window, not the room left, decide the navigation and the class of layout', () => {
    // 951 less 84 is under 900, still the sidebar's and still an expanded window.
    const shell = appShellFor({ width: 951, height: 669 }, { rightInset: 84 });
    expect(shell.navigation).toBe('sidebar');
    expect(shell.frame.windowClass).toBe('expanded');
    // 620 less 48 is under 600, still the rail's.
    expect(appShellFor({ width: 620, height: 400 }, { rightInset: 48 }).navigation).toBe('rail');
  });

  it('reads a right inset that is not a size as none', () => {
    for (const rightInset of [-12, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(appShellFor({ width: 1280, height: 800 }, { rightInset })).toEqual(appShellFor({ width: 1280, height: 800 }));
      expect(appShellFor({ width: 411, height: 923 }, { rightInset })).toEqual(appShellFor({ width: 411, height: 923 }));
    }
  });

  it("puts a tab screen's scene between the margins, and a route that covers the navigation keeps the window", () => {
    const shell = appShellFor({ width: 923, height: 411 }, { leftInset: 24, rightInset: 48 });
    expect(tabSceneMarginLeft(shell, 'index')).toBe(104);
    expect(tabSceneMarginRight(shell, 'index')).toBe(48);
    expect(tabSceneMarginLeft(shell, 'creator')).toBe(0);
    expect(tabSceneMarginRight(shell, 'creator')).toBe(0);
    const dock = appShellFor({ width: 466, height: 920 }, { rightInset: 84 });
    expect(tabSceneMarginLeft(dock, 'showcase')).toBe(0);
    expect(tabSceneMarginRight(dock, 'showcase')).toBe(84);
    // A phone upright: no margins, as before.
    const phone = appShellFor({ width: 411, height: 923 });
    expect([tabSceneMarginLeft(phone, 'index'), tabSceneMarginRight(phone, 'index')]).toEqual([0, 0]);
  });

  it("gives a screen outside the tabs the whole window: it keeps clear of the sides itself", () => {
    expect(dockShellFor({ width: 923, height: 411 })).toMatchObject({ frameLeft: 0, frameRight: 0, frame: { width: 923 } });
  });
});

describe('tabContentBottomRoom', () => {
  it("reserves under a tab screen exactly what the dock's metrics reserved, at the numbers drawn today", () => {
    // A phone with a gesture bar (Android's resolved inset is at least 48).
    expect(tabContentBottomRoom(appShellFor({ width: 411, height: 923 }), 48)).toEqual({
      contentBottomPadding: 150,
      contentBottomOverlapPadding: 128,
    });
    // An iPhone with a home indicator.
    expect(tabContentBottomRoom(appShellFor({ width: 393, height: 852 }), 34)).toEqual({
      contentBottomPadding: 136,
      contentBottomOverlapPadding: 114,
    });
    // A narrow phone's smaller dock (under 380) with no reported inset.
    expect(tabContentBottomRoom(appShellFor({ width: 360, height: 780 }), 0)).toEqual({
      contentBottomPadding: 106,
      contentBottomOverlapPadding: 86,
    });
  });

  it("equals the dock's metrics at every compact width and inset", () => {
    const widths = [320, 360, 379, 380, 390, 411, 440, 599];
    const insets = [0, 10, 24, 34, 48, 80];
    for (const width of widths) {
      for (const inset of insets) {
        const metrics = getMagicTabBarMetrics(width, inset);
        expect(tabContentBottomRoom(appShellFor({ width, height: 900 }), inset)).toEqual({
          contentBottomPadding: metrics.contentBottomPadding,
          contentBottomOverlapPadding: metrics.contentBottomOverlapPadding,
        });
      }
    }
  });

  it("reads the dock's size from the window, which the dock spans, not from the frame", () => {
    const shell: AppShellLayout = {
      window: { width: 390, height: 844 },
      navigation: 'dock',
      navigationWidth: 0,
      navigationInset: 0,
      frameLeft: 10,
      frameRight: 10,
      holdsSidebar: false,
      frame: { width: 370, height: 844, windowClass: 'compact' },
    };
    expect(tabContentBottomRoom(shell, 48).contentBottomPadding)
      .toBe(getMagicTabBarMetrics(390, 48).contentBottomPadding);
  });

  it('reserves only the system bottom inset beside a rail or a sidebar, where nothing floats over the content', () => {
    for (const shell of [
      appShellFor({ width: 701, height: 841 }),
      appShellFor({ width: 923, height: 411 }),
      appShellFor({ width: 1280, height: 800 }),
      appShellFor({ width: 1280, height: 800 }, { sidebarFolded: true }),
    ]) {
      expect(shell.navigation).not.toBe('dock');
      expect(tabContentBottomRoom(shell, 48)).toEqual({ contentBottomPadding: 48, contentBottomOverlapPadding: 48 });
      expect(tabContentBottomRoom(shell, 0)).toEqual({ contentBottomPadding: 0, contentBottomOverlapPadding: 0 });
    }
  });
});

// W7: the owner's W1b decision (2026-12-03), the sidebar stays beside pushed screens.
describe('pushed screens beside the rail or the sidebar', () => {
  const sidebar = appShellFor({ width: 1280, height: 800 });
  const rail = appShellFor({ width: 701, height: 841 });
  const phone = appShellFor({ width: 411, height: 914 });
  const PUSHED = ['creators/[username]', 'post/[id]', 'settings', 'search', 'credit-history', 'support', 'edit-profile', 'templates/[slug]'];
  const KEEP_THE_WINDOW = ['(tabs)', 'viewer', 'create/[tool]', 'post/new', 'onboarding', 'auth', 'join', 'update-required'];

  it('stands every pushed screen beside the navigation, and keeps the window for the tabs and the full-screen surfaces', () => {
    for (const route of PUSHED) {
      expect(rootRouteStandsBeside(sidebar, route), route).toBe(true);
      expect(rootRouteStandsBeside(rail, route), route).toBe(true);
    }
    for (const route of KEEP_THE_WINDOW) {
      expect(rootRouteStandsBeside(sidebar, route), route).toBe(false);
      expect(rootRouteStandsBeside(rail, route), route).toBe(false);
    }
    expect(rootRouteStandsBeside(sidebar, undefined)).toBe(false);
  });

  it('stands nothing beside the dock: a phone keeps every screen as it always has', () => {
    for (const route of [...PUSHED, ...KEEP_THE_WINDOW]) expect(rootRouteStandsBeside(phone, route), route).toBe(false);
  });

  it("keeps a screen iOS presents as a sheet off the rail's side", () => {
    expect(rootRouteStandsBeside(sidebar, 'edit-profile', true)).toBe(false);
    expect(rootRouteStandsBeside(sidebar, 'settings', true)).toBe(true);
  });

  it('draws the rail over the root navigator beside a pushed screen, and under a reel opened from one', () => {
    // Over the tabs the tabs draw their own.
    expect(rootRailState(sidebar, ['(tabs)'], 0)).toBe('hidden');
    expect(rootRailState(sidebar, ['(tabs)', 'settings'], 1)).toBe('beside');
    expect(rootRailState(rail, ['(tabs)', 'creators/[username]', 'post/[id]'], 2)).toBe('beside');
    // A link opened with nothing under it.
    expect(rootRailState(sidebar, ['settings'], 0)).toBe('beside');
    // A reel opened from a pushed screen: the rail is under it, as the tabs' own is under one opened from a tab.
    expect(rootRailState(sidebar, ['(tabs)', 'creators/[username]', 'viewer'], 2)).toBe('under-reel');
    expect(rootRailState(sidebar, ['(tabs)', 'viewer'], 1)).toBe('hidden');
    // The full-screen surfaces cover it.
    expect(rootRailState(sidebar, ['(tabs)', 'settings', 'create/[tool]'], 2)).toBe('hidden');
    expect(rootRailState(sidebar, ['(tabs)', 'settings', 'auth'], 2)).toBe('hidden');
    // A pushed screen under the focused one does not count.
    expect(rootRailState(sidebar, ['(tabs)', 'settings', 'onboarding'], 2)).toBe('hidden');
    expect(rootRailState(phone, ['(tabs)', 'settings'], 1)).toBe('hidden');
    expect(rootRailState(sidebar, [], 0)).toBe('hidden');
    expect(rootRailState(sidebar, ['(tabs)', 'edit-profile'], 1, true)).toBe('hidden');
  });

  // The W1b decision (plan, Progress log, 2026-12-03): "Covering stays for the reel, Create, the
  // composer, onboarding and sign-in." The composer holds a draft behind a leave guard, and a rail of
  // tab presses beside it would be a way out of it.
  it('keeps the window for the composer, with no rail beside it, wherever it is opened from', () => {
    for (const shell of [sidebar, rail]) {
      expect(rootRouteStandsBeside(shell, 'post/new')).toBe(false);
      expect(rootRailState(shell, ['(tabs)', 'post/new'], 1)).toBe('hidden');
      expect(rootRailState(shell, ['(tabs)', 'creators/[username]', 'post/new'], 2)).toBe('hidden');
      expect(rootRailState(shell, ['post/new'], 0)).toBe('hidden');
      expect(rootRailState(shell, ['(tabs)', 'post/new', 'viewer'], 2)).toBe('hidden');
    }
  });

  // Review of #1035, finding 6: iOS presents edit profile as a sheet over the page it was opened
  // from, and that page stays in view beneath it, dimmed; so does the rail beside it, taking no
  // touches, rather than leaving an empty strip.
  it('keeps the rail of the screen beneath a sheet, under the sheet and taking no touches', () => {
    for (const shell of [sidebar, rail]) {
      expect(rootRailState(shell, ['(tabs)', 'creators/[username]', 'edit-profile'], 2, true)).toBe('under-sheet');
      expect(rootRailState(shell, ['(tabs)', 'settings', 'edit-profile'], 2, true)).toBe('under-sheet');
      // Over the tabs, which draw their own beneath it, and with nothing beneath it.
      expect(rootRailState(shell, ['(tabs)', 'edit-profile'], 1, true)).toBe('hidden');
      expect(rootRailState(shell, ['edit-profile'], 0, true)).toBe('hidden');
      // Over a reel, as the reel has it.
      expect(rootRailState(shell, ['(tabs)', 'creators/[username]', 'viewer', 'edit-profile'], 3, true)).toBe('under-reel');
      // Android lays it out as a pushed screen, beside the rail.
      expect(rootRailState(shell, ['(tabs)', 'creators/[username]', 'edit-profile'], 2)).toBe('beside');
    }
    expect(rootRailState(phone, ['(tabs)', 'creators/[username]', 'edit-profile'], 2, true)).toBe('hidden');
  });

  // Review of #1035, finding 7: a route renamed in the root navigator and not here would stand
  // beside the rail, or leave it, silently.
  it('names only routes of the root navigator', () => {
    const layout = readFileSync(join(__dirname, '..', 'app', '_layout.tsx'), 'utf8');
    const navigator = layout.slice(layout.indexOf('<ShellStack'), layout.indexOf('</ShellStack>'));
    const screens = [...navigator.matchAll(/<Stack\.Screen\s+name="([^"]+)"/g)].map((match) => match[1]);
    expect(screens.length).toBeGreaterThan(30);
    for (const route of [...ROOT_ROUTES_KEEPING_THE_WINDOW, ...ROOT_ROUTES_PRESENTED_AS_SHEETS]) {
      expect(screens, route).toContain(route);
    }
  });

  it('leads a press on a tab of that rail back to the tabs, at that tab', () => {
    expect(tabRouteHref('index')).toBe('/(tabs)');
    expect(tabRouteHref('studio')).toBe('/(tabs)/studio');
    expect(tabRouteHref('profile')).toBe('/(tabs)/profile');
  });
});

// C6 of the foldables and tablets plan, held item 1 (review of #1035, finding 3): iOS's edge swipe
// begins at the window's left edge, under the rail, which takes the touch, so beside the rail it is
// dead. From iOS 26 a pan anywhere in the room goes back too, unless the screen turned that off for
// drags of its own (Help & Support on the iPhone Duo, 2026-12-04: no way back by a swipe at all).
describe("a pushed screen's back swipe beside the rail", () => {
  const sidebar = appShellFor({ width: 1280, height: 800 });
  const rail = appShellFor({ width: 923, height: 411 }, { leftInset: 54 });
  const phone = appShellFor({ width: 411, height: 914 });
  const strip = (shell: AppShellLayout) => ({
    fullScreenGestureEnabled: true,
    gestureResponseDistance: { start: shell.frameLeft, end: shell.frameLeft + ROOM_EDGE_SWIPE_WIDTH },
  });

  it('keeps the pan anywhere in the room that iOS 26 gives a screen with no drags of its own', () => {
    for (const shell of [sidebar, rail]) {
      for (const route of ['settings', 'creators/[username]', 'search', 'credit-history']) {
        expect(rootRouteBackSwipe(shell, route, 26), route).toEqual({});
        expect(rootRouteBackSwipe(shell, route, 27), route).toEqual({});
      }
    }
  });

  it("gives a screen with drags of its own a strip at the room's left edge, where the edge swipe would begin", () => {
    expect(ROOT_ROUTES_WITH_OWN_HORIZONTAL_DRAGS).toEqual(['post/[id]', 'support']);
    for (const shell of [sidebar, rail]) {
      for (const route of ROOT_ROUTES_WITH_OWN_HORIZONTAL_DRAGS) {
        expect(rootRouteBackSwipe(shell, route, 27), route).toEqual(strip(shell));
        expect(rootRouteBackSwipe(shell, route, 18), route).toEqual(strip(shell));
      }
    }
    expect(strip(sidebar).gestureResponseDistance).toEqual({ start: 216, end: 216 + ROOM_EDGE_SWIPE_WIDTH });
    expect(strip(rail).gestureResponseDistance.start).toBe(rail.frameLeft);
  });

  it("gives every screen beside the rail that strip before iOS 26, whose only back swipe begins at the window's edge", () => {
    for (const route of ['settings', 'creators/[username]', 'post/[id]', 'support']) {
      expect(rootRouteBackSwipe(sidebar, route, 18), route).toEqual(strip(sidebar));
      expect(rootRouteBackSwipe(rail, route, 25), route).toEqual(strip(rail));
    }
  });

  it('leaves a phone, the screens that keep the window, a sheet and Android as they were', () => {
    for (const ios of [18, 27]) {
      for (const route of ROOT_ROUTES_WITH_OWN_HORIZONTAL_DRAGS) {
        expect(rootRouteBackSwipe(phone, route, ios), route).toEqual({ fullScreenGestureEnabled: false });
        expect(rootRouteBackSwipe(null, route, ios), route).toEqual({ fullScreenGestureEnabled: false });
      }
      expect(rootRouteBackSwipe(phone, 'settings', ios)).toEqual({});
      for (const route of ['viewer', 'post/new', 'create/[tool]', 'edit-profile']) {
        expect(rootRouteBackSwipe(sidebar, route, ios), route).toEqual({});
      }
    }
    expect(rootRouteBackSwipe(sidebar, 'support', null)).toEqual({ fullScreenGestureEnabled: false });
    expect(rootRouteBackSwipe(sidebar, 'settings', null)).toEqual({});
  });

  // A route's own options, at its <Stack.Screen> in the root layout or in its screen, outrank the
  // navigator's: one that set the full-screen pan or the response distance itself would bring the
  // dead swipe back beside the rail. Only the screens that keep the window may.
  it('leaves the back swipe of every screen that can stand beside the rail to the navigator', () => {
    const appDir = join(__dirname, '..', 'app');
    const OPTIONS = /fullScreenGestureEnabled|gestureResponseDistance/;
    const code = (file: string) => readFileSync(join(appDir, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    const setting: string[] = [];
    for (const file of readdirSync(appDir, { recursive: true }) as string[]) {
      if (!/\.tsx?$/.test(file)) continue;
      const source = code(file);
      if (file === '_layout.tsx') {
        const navigator = source.slice(source.indexOf('<ShellStack'), source.indexOf('</ShellStack>'));
        for (const screen of navigator.split('<Stack.Screen').slice(1)) {
          const name = /^\s+name="([^"]+)"/.exec(screen)?.[1];
          if (name && OPTIONS.test(screen)) setting.push(name);
        }
      } else if (OPTIONS.test(source)) {
        setting.push(file.startsWith('(tabs)/') ? '(tabs)' : file.replace(/\.tsx?$/, ''));
      }
    }
    expect(setting).toEqual(expect.arrayContaining(['create/[tool]', 'post/new', 'viewer']));
    for (const route of setting) expect(ROOT_ROUTES_KEEPING_THE_WINDOW, route).toContain(route);
  });
});
