import { describe, expect, it } from 'vitest';

import {
  appShellFor,
  dockShellFor,
  tabContentBottomRoom,
  type AppShellLayout,
} from '../lib/app-shell-layout';
import { getMagicTabBarMetrics } from '../lib/tab-bar-layout';

/**
 * The shell the tabs are drawn in (foldables and tablets plan, W0): where the
 * navigation goes and how much room it leaves the tab screens. Until W1 the
 * navigation is the dock at every width, so the room is the whole window and
 * nothing a person sees moves.
 */

/** The windows the plan checks (section 10), and the edges either side of each class. */
const WINDOWS = [
  { name: 'a phone (Pixel 9a, Galaxy S24)', width: 411, height: 923 },
  { name: 'the last compact width', width: 599, height: 900 },
  { name: 'the first medium width', width: 600, height: 960 },
  { name: 'a foldable unfolded', width: 701, height: 841 },
  { name: 'a tablet held upright', width: 800, height: 1280 },
  { name: 'the first expanded width', width: 840, height: 1180 },
  { name: 'a tablet held sideways', width: 1280, height: 800 },
] as const;

describe('appShellFor', () => {
  for (const window of WINDOWS) {
    it(`gives the tab screens the whole window on ${window.name} (${window.width} × ${window.height})`, () => {
      const shell = appShellFor({ width: window.width, height: window.height });
      expect(shell.frame).toEqual({ width: window.width, height: window.height });
      expect(shell.window).toEqual({ width: window.width, height: window.height });
    });
  }

  it('draws the dock at every width, taking nothing from the side', () => {
    for (const window of WINDOWS) {
      const shell = appShellFor(window);
      expect(shell.navigation).toBe('dock');
      expect(shell.navigationWidth).toBe(0);
    }
  });

  it("is the dock's shell until W1 gives a wider window a rail", () => {
    for (const window of WINDOWS) {
      expect(appShellFor(window)).toEqual(dockShellFor(window));
    }
  });

  it('answers a fold, an unfold and a turn with the window it is given, nothing carried over', () => {
    const phone = appShellFor({ width: 411, height: 923 });
    const unfolded = appShellFor({ width: 701, height: 841 });
    const folded = appShellFor({ width: 411, height: 923 });
    expect(unfolded.frame).toEqual({ width: 701, height: 841 });
    expect(folded).toEqual(phone);
    expect(appShellFor({ width: 1280, height: 800 }).frame).toEqual({ width: 1280, height: 800 });
  });

  it('copies the window rather than handing it back, so a caller cannot change the answer', () => {
    const window = { width: 701, height: 841 };
    const shell = appShellFor(window);
    expect(shell.frame).not.toBe(window);
    expect(shell.window).not.toBe(window);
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
    // A tablet held sideways keeps the regular dock's room.
    expect(tabContentBottomRoom(appShellFor({ width: 1280, height: 800 }), 48)).toEqual({
      contentBottomPadding: 150,
      contentBottomOverlapPadding: 128,
    });
  });

  it("equals the dock's metrics at every width and inset", () => {
    const widths = [320, 360, 379, 380, 390, 411, 440, 599, 600, 701, 800, 840, 951, 1180, 1280];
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
    // A shell whose frame is narrower than the window (a rail's, in W1):
    // a dock spans the window, so its size is the window's.
    const shell: AppShellLayout = {
      window: { width: 390, height: 844 },
      navigation: 'dock',
      navigationWidth: 0,
      frame: { width: 370, height: 844 },
    };
    expect(tabContentBottomRoom(shell, 48).contentBottomPadding)
      .toBe(getMagicTabBarMetrics(390, 48).contentBottomPadding);
  });

  it('reserves only the system bottom inset beside a rail or a sidebar, where nothing floats over the content', () => {
    for (const navigation of ['rail', 'sidebar'] as const) {
      const shell: AppShellLayout = {
        window: { width: 1280, height: 800 },
        navigation,
        navigationWidth: navigation === 'rail' ? 80 : 216,
        frame: { width: navigation === 'rail' ? 1200 : 1064, height: 800 },
      };
      expect(tabContentBottomRoom(shell, 48)).toEqual({ contentBottomPadding: 48, contentBottomOverlapPadding: 48 });
      expect(tabContentBottomRoom(shell, 0)).toEqual({ contentBottomPadding: 0, contentBottomOverlapPadding: 0 });
    }
  });
});
