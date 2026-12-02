import { useContext, useMemo, type ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppShellContext } from './app-shell-context';
import { appShellFor, dockShellFor, type AppShellLayout, type ContentFrame } from './app-shell-layout';
import { useSidebarFolded } from './sidebar-preference';

export { AppShellContext, CoversNavigation } from './app-shell-context';

/**
 * Gives the tab screens the shell for the window as it is now: its size, its
 * left safe-area inset (which the rail and the sidebar run under) and whether
 * the person folded the sidebar. Drawn by `app/(tabs)/_layout.tsx` around the
 * tabs, so every tab screen and what it draws is inside it, and nothing pushed
 * over the tabs is. A fold, a turn or a fold of the sidebar gives the same
 * screens a new shell; nothing is mounted anew.
 */
export function AppShellProvider({ children }: { children: ReactNode }) {
  const { width, height } = useWindowDimensions();
  const { left } = useSafeAreaInsets();
  const sidebarFolded = useSidebarFolded();
  const shell = useMemo(
    () => appShellFor({ width, height }, { leftInset: left, sidebarFolded }),
    [width, height, left, sidebarFolded],
  );
  return <AppShellContext.Provider value={shell}>{children}</AppShellContext.Provider>;
}

/**
 * The shell around the screen being drawn. Inside the tabs, the tabs'. Outside
 * them (a pushed screen, the reel, a sheet, or a tab screen drawn alone in a
 * test), and under `CoversNavigation`, nothing is at the screen's side, and the
 * answer is the dock's: the whole window. A component drawn both inside and
 * outside the tabs gets the right answer from this alone.
 */
export function useAppShell(): AppShellLayout {
  const shell = useContext(AppShellContext);
  const { width, height } = useWindowDimensions();
  const outside = useMemo(() => dockShellFor({ width, height }), [width, height]);
  return shell ?? outside;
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
