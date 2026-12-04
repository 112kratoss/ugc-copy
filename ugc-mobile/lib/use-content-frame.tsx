import { useContext, useMemo } from 'react';
import { useWindowDimensions } from 'react-native';

import { AppShellContext } from './app-shell-context';
import {
  dockShellFor,
  NO_SIDE_INSETS,
  screenSidePadding,
  type AppShellLayout,
  type ContentFrame,
  type ScreenSidePadding,
  type SideInsets,
} from './app-shell-layout';
import { SideInsetsTakenContext, useSideInsets } from './side-insets-context';

export { AppShellContext, CoversNavigation } from './app-shell-context';

/**
 * The shell around the screen being drawn. Inside the tabs, the tabs' (set by
 * `AppShellProvider`, `lib/app-shell-provider.tsx`). Outside them (a pushed
 * screen, the reel, a sheet, or a tab screen drawn alone in a test), and under
 * `CoversNavigation`, nothing is at the screen's side, and the answer is the
 * dock's: the whole window less its side insets (`SideInsets`), all of it on a
 * phone held upright. A component drawn both inside and outside the tabs gets
 * the right answer from this alone.
 */
export function useAppShell(): AppShellLayout {
  const shell = useContext(AppShellContext);
  const { width, height } = useWindowDimensions();
  const sides = useSideInsets();
  const outside = useMemo(() => dockShellFor({ width, height }, sides), [width, height, sides]);
  return shell ?? outside;
}

/**
 * The side insets this screen keeps its controls and text clear of itself
 * (W8): none inside the tabs, whose scene the tabs layout already stands
 * inside them (`tabSceneMarginLeft`, `tabSceneMarginRight`), and the window's
 * outside them and under `CoversNavigation`, where the screen spans the
 * window. None, too, under a root that already stands inside them
 * (`SideInsetArea`). A picture may run under them.
 */
export function useScreenSideInsets(): SideInsets {
  const shell = useContext(AppShellContext);
  const taken = useContext(SideInsetsTakenContext);
  const sides = useSideInsets();
  return shell || taken ? NO_SIDE_INSETS : sides;
}

/**
 * A page's side padding (`screenSidePadding`): `base`, and this screen's own
 * side insets (`useScreenSideInsets`) at the sides that have one. For a list
 * or a scroll view's content that spans the window; on a phone held upright
 * the one `paddingHorizontal` it always had.
 */
export function useScreenSidePadding(base: number): ScreenSidePadding {
  return screenSidePadding(base, useScreenSideInsets());
}

/**
 * The room this screen is laid out in: inside the tabs, the window less what
 * the navigation takes at its side; outside them, the window. With it, the
 * window's class (`windowClass`), which every layout rule is given beside the
 * frame's width: the class decides the kind of layout, the frame its sizes.
 * Tab screens read this where they read `useWindowDimensions` for a size
 * (`__tests__/tab-screens-read-content-frame.test.ts` holds them to it), and
 * keep reading the window for the text size and the pixel density.
 */
export function useContentFrame(): ContentFrame {
  return useAppShell().frame;
}
