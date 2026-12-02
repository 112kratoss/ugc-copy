import { getMagicTabBarMetrics } from './tab-bar-layout';
import {
  MEDIUM_WINDOW_MIN_WIDTH,
  TWO_PANE_MIN_HEIGHT,
  windowClassFor,
  type WindowClass,
} from './window-class';

/**
 * The shell the tab screens are drawn in: where the navigation goes and how
 * much room it leaves them (foldables and tablets plan, W0 and W1, in
 * `archive/foldables-and-tablets-2026-12-01/` in the parent folder).
 *
 * A wide window gets the web's layout (the owner's decisions D1 and D2,
 * 2026-12-02): from 600pt an icon rail at the left in place of the dock, and
 * from 768pt, the web's own breakpoint, the web's 216pt labelled sidebar, which
 * folds back to the rail from a button at its head. A rail or a sidebar takes
 * width from the side of every tab screen, so a tab screen sizes itself from
 * the room left beside the navigation, the content frame, and never from the
 * window: an 840pt window with the sidebar leaves 624pt. Tab screens read the
 * frame through `useContentFrame()` (`lib/use-content-frame.tsx`), which the
 * tabs layout provides.
 *
 * A compact window, under 600pt (every phone held upright, half of a tablet in
 * split screen), keeps the dock exactly as it has always been drawn: it floats
 * over the bottom of the content and takes nothing from its side, so the frame
 * is the whole window.
 *
 * The navigation surrounds the tab screens only (the plan's decision D3): the
 * reel, Create, the composer and the other pushed screens cover it as they
 * cover the dock, and keep the window (`CoversNavigation`).
 */

/** How the tabs' navigation is drawn: the floating dock, the icon rail, or the labelled sidebar. */
export type TabNavigation = 'dock' | 'rail' | 'sidebar';

/** The icon rail's width (the owner's decision): Material's navigation rail is 80dp. */
export const RAIL_WIDTH = 80;
/** The labelled sidebar's width: the web's (`.app-shell-root` in `src/app/globals.css`). */
export const SIDEBAR_WIDTH = 216;
/** The rail stands beside a window from this width: the first medium width. */
export const RAIL_MIN_WINDOW_WIDTH = MEDIUM_WINDOW_MIN_WIDTH;
/** The sidebar stands beside a window from this width, the web's own breakpoint: a tablet held upright has it. */
export const SIDEBAR_MIN_WINDOW_WIDTH = 768;
/**
 * A window shorter than this keeps the rail, never the sidebar: Material's
 * compact height. A phone turned sideways (923 × 411) is wide enough for the
 * sidebar, but its labelled list would not fit the height.
 */
export const SIDEBAR_MIN_WINDOW_HEIGHT = TWO_PANE_MIN_HEIGHT;

export interface WindowSize {
  width: number;
  height: number;
}

/** The room a tab screen is laid out in: the window less what the navigation takes at its side. */
export interface ContentFrame {
  width: number;
  height: number;
  /**
   * The window's class (`lib/window-class.ts`): what kind of layout the frame
   * gets, a phone's or a wide window's, while its width decides the sizes. A
   * 600pt window leaves 520pt beside the rail, and that frame is laid out as
   * a medium window's, not a phone's (#1018's review, finding 4).
   */
  windowClass: WindowClass;
}

export interface AppShellLayout {
  /** The window the shell is drawn in. */
  window: WindowSize;
  /** How the navigation is drawn. */
  navigation: TabNavigation;
  /**
   * The width the navigation takes from the left of the window, the safe-area
   * inset it runs under included: where the frame starts. 0 for the dock, which
   * floats over the content.
   */
  navigationWidth: number;
  /**
   * The window's left safe-area inset (a camera cutout held to the left,
   * Android's navigation bar at the side, the iPhone Duo's side bars): the
   * navigation's surface runs under it, and its controls stand right of it.
   */
  navigationInset: number;
  /** Whether the window holds the sidebar, open or folded to the rail: where the fold button is drawn. */
  holdsSidebar: boolean;
  /** What the tab screens are laid out in. */
  frame: ContentFrame;
}

export interface AppShellOptions {
  /** The window's left safe-area inset, from the safe-area provider at the root. */
  leftInset?: number;
  /** Whether the person folded the sidebar to the rail (`lib/sidebar-preference.ts`). */
  sidebarFolded?: boolean;
}

/**
 * The dock's shell: the navigation floats over the bottom of the content, so
 * the frame is the whole window. A phone's at every height, and what a screen
 * outside the tabs, or under `CoversNavigation`, is given (`useAppShell`),
 * where nothing is at its side.
 */
export function dockShellFor(window: WindowSize): AppShellLayout {
  return {
    window: { width: window.width, height: window.height },
    navigation: 'dock',
    navigationWidth: 0,
    navigationInset: 0,
    holdsSidebar: false,
    frame: { width: window.width, height: window.height, windowClass: windowClassFor(window.width) },
  };
}

/**
 * The shell the tabs are drawn in, in a window this size: the dock under 600pt,
 * the rail from 600, and from 768 (480 tall or more) the sidebar, or the rail
 * where the person folded it. The class of the window, never the device,
 * decides, so half of a tablet in split screen gets the dock as a phone does.
 */
export function appShellFor(window: WindowSize, options: AppShellOptions = {}): AppShellLayout {
  if (window.width < RAIL_MIN_WINDOW_WIDTH) return dockShellFor(window);
  const holdsSidebar = window.width >= SIDEBAR_MIN_WINDOW_WIDTH && window.height >= SIDEBAR_MIN_WINDOW_HEIGHT;
  const navigation: TabNavigation = holdsSidebar && !options.sidebarFolded ? 'sidebar' : 'rail';
  const leftInset = options.leftInset ?? 0;
  const navigationInset = Number.isFinite(leftInset) && leftInset > 0 ? leftInset : 0;
  const navigationWidth = (navigation === 'sidebar' ? SIDEBAR_WIDTH : RAIL_WIDTH) + navigationInset;
  return {
    window: { width: window.width, height: window.height },
    navigation,
    navigationWidth,
    navigationInset,
    holdsSidebar,
    frame: {
      width: window.width - navigationWidth,
      height: window.height,
      windowClass: windowClassFor(window.width),
    },
  };
}

/**
 * The tab routes that cover the navigation (the plan's decision D3): Create.
 * One list, read by the three places a covering route needs: the tabs layout
 * keeps its scene the whole window (`tabSceneMarginLeft`) and hides the
 * navigation over it (`MagicTabBar`'s `hidden`), and the frame guard
 * (`__tests__/tab-screens-read-content-frame.test.ts`) holds exactly these
 * routes to drawing `CoversNavigation`, under which they lay out for the
 * window. A route added here and not there, or there and not here, fails it.
 */
export const TAB_ROUTES_COVERING_NAVIGATION: readonly string[] = ['creator'];

/** Whether this tab route covers the navigation (`TAB_ROUTES_COVERING_NAVIGATION`). */
export function tabRouteCoversNavigation(route: string | undefined): boolean {
  return route !== undefined && TAB_ROUTES_COVERING_NAVIGATION.includes(route);
}

/**
 * Where a tab route's scene starts from the window's left: where the rail or
 * the sidebar ends, the inset it runs under included. A covering route keeps
 * the window, and the dock takes nothing from the side.
 */
export function tabSceneMarginLeft(shell: AppShellLayout, route: string | undefined): number {
  return tabRouteCoversNavigation(route) ? 0 : shell.navigationWidth;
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
 * bottom inset (the home indicator, Android's navigation bar) is kept.
 * `bottomInset` is the resolved inset (`resolvedBottomInset` in
 * `lib/safe-area.ts`), as the dock is given it.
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
