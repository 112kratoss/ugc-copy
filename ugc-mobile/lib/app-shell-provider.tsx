import { createContext, useMemo, type ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppShellContext } from './app-shell-context';
import { appShellFor, type AppShellLayout } from './app-shell-layout';
import { useSidebarFolded } from './sidebar-preference';

/**
 * The shell for the window as it is now: its size, its side safe-area insets
 * (the rail and the sidebar run under the left one, and the frame keeps clear
 * of both) and whether the person folded the sidebar. A fold, a turn or a fold
 * of the sidebar gives a new shell; nothing is mounted anew.
 */
export function useWindowShell(): AppShellLayout {
  const { width, height } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const sidebarFolded = useSidebarFolded();
  return useMemo(
    () => appShellFor({ width, height }, { leftInset: left, rightInset: right, sidebarFolded }),
    [width, height, left, right, sidebarFolded],
  );
}

/**
 * Gives the tab screens the window's shell (`useWindowShell`). Drawn by
 * `app/(tabs)/_layout.tsx` around the tabs, so every tab screen and what it
 * draws is inside it; a screen pushed over the tabs gets it from the root
 * (`WindowShellProvider`, `components/pushed-screen-shell.tsx`) where it stands
 * beside the rail or the sidebar.
 *
 * Apart from `lib/use-content-frame.tsx`, which the screens import to read the
 * shell: building it takes the safe-area insets and the stored sidebar choice,
 * and only the layouts need those.
 */
export function AppShellProvider({ children }: { children: ReactNode }) {
  const shell = useWindowShell();
  return <AppShellContext.Provider value={shell}>{children}</AppShellContext.Provider>;
}

/**
 * The window's shell at the root (W7): what the root navigator's screens, the
 * rail drawn over them and their headers read to stand a pushed screen beside
 * the rail or the sidebar. Null outside `WindowShellProvider`.
 */
export const WindowShellContext = createContext<AppShellLayout | null>(null);

/** Gives the root the window's shell (`WindowShellContext`). */
export function WindowShellProvider({ children }: { children: ReactNode }) {
  const shell = useWindowShell();
  return <WindowShellContext.Provider value={shell}>{children}</WindowShellContext.Provider>;
}
