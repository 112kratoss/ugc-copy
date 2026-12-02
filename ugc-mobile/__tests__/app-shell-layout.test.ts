import { describe, expect, it } from 'vitest';

import {
  RAIL_WIDTH,
  SIDEBAR_WIDTH,
  appShellFor,
  dockShellFor,
  tabContentBottomRoom,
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
        const shell = appShellFor({ width, height }, { leftInset: 24, sidebarFolded: true });
        expect(shell).toEqual(dockShellFor({ width, height }));
        expect(shell).toEqual({
          window: { width, height },
          navigation: 'dock',
          navigationWidth: 0,
          navigationInset: 0,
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
