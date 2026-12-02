import { getMagicTabBarMetrics } from './tab-bar-layout';

/**
 * The shell the tab screens are drawn in: where the navigation goes and how
 * much room it leaves them (foldables and tablets plan, W0, in
 * `archive/foldables-and-tablets-2026-12-01/` in the parent folder).
 *
 * The plan gives a wide window the web's layout: from 600pt an icon rail at the
 * left in place of the dock, and from 768pt the web's 216pt labelled sidebar
 * (W1). A rail or a sidebar takes width from the side of every tab screen, so a
 * tab screen sizes itself from the room left beside the navigation, the
 * content frame, and never from the window: an 840pt window with an 80pt rail
 * leaves 760pt. Tab screens read the frame through `useContentFrame()`
 * (`lib/use-content-frame.tsx`), which the tabs layout provides.
 *
 * Until W1 the navigation is the dock at every width. The dock floats over the
 * bottom of the content and takes nothing from its side, so the frame is the
 * whole window and nothing a person sees moves. W1 changes the answers of
 * `appShellFor`, and nothing that reads them.
 *
 * The rail surrounds the tab screens only (the plan's decision D3): the reel,
 * Create, the composer and the other pushed screens cover it as they cover the
 * dock, and keep the window.
 */

/** How the tabs' navigation is drawn: the floating dock, the icon rail, or the labelled sidebar. */
export type TabNavigation = 'dock' | 'rail' | 'sidebar';

export interface WindowSize {
  width: number;
  height: number;
}

/** The room a tab screen is laid out in: the window less what the navigation takes at its side. */
export interface ContentFrame {
  width: number;
  height: number;
}

export interface AppShellLayout {
  /** The window the shell is drawn in. */
  window: WindowSize;
  /** How the navigation is drawn. */
  navigation: TabNavigation;
  /** The width the navigation takes from the side of the window: 0 for the dock, which floats over the content. */
  navigationWidth: number;
  /** What the tab screens are laid out in. */
  frame: ContentFrame;
}

/**
 * The dock's shell: the navigation floats over the bottom of the content, so
 * the frame is the whole window. A phone's at every width, and what a screen
 * outside the tabs is given (`useAppShell`), where nothing is at its side.
 */
export function dockShellFor(window: WindowSize): AppShellLayout {
  return {
    window: { width: window.width, height: window.height },
    navigation: 'dock',
    navigationWidth: 0,
    frame: { width: window.width, height: window.height },
  };
}

/**
 * The shell the tabs are drawn in, in a window this size. Until W1 the dock's,
 * at every width; W1 answers a rail from 600pt and the sidebar from 768pt here,
 * and a compact window (under 600) keeps the dock, as a phone always has.
 */
export function appShellFor(window: WindowSize): AppShellLayout {
  return dockShellFor(window);
}

/** The room kept free under a tab screen's content for what the navigation draws over it. */
export interface TabContentBottomRoom {
  /**
   * Clears the dock and its raised Create disc: what a page of controls pads
   * its end by, so the last one is never under the disc.
   */
  contentBottomPadding: number;
  /** Clears the dock's bar alone: what a feed pads by, letting its media run under the disc. */
  contentBottomOverlapPadding: number;
}

/**
 * How much room a tab screen keeps free at its bottom: beside the dock exactly
 * what `getMagicTabBarMetrics` has always reserved (the dock spans the window,
 * so its size is read from the window's width, not the frame's). Beside a rail
 * or a sidebar nothing floats over the content, so only the system's own
 * bottom inset (the home indicator, Android's navigation bar) is kept; W1
 * checks that on a device. `bottomInset` is the resolved inset
 * (`resolvedBottomInset` in `lib/safe-area.ts`), as the dock is given it.
 */
export function tabContentBottomRoom(shell: AppShellLayout, bottomInset: number): TabContentBottomRoom {
  if (shell.navigation === 'dock') {
    const dock = getMagicTabBarMetrics(shell.window.width, bottomInset);
    return {
      contentBottomPadding: dock.contentBottomPadding,
      contentBottomOverlapPadding: dock.contentBottomOverlapPadding,
    };
  }
  return { contentBottomPadding: bottomInset, contentBottomOverlapPadding: bottomInset };
}
