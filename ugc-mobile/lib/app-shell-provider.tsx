import { useMemo, type ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppShellContext } from './app-shell-context';
import { appShellFor } from './app-shell-layout';
import { useSidebarFolded } from './sidebar-preference';

/**
 * Gives the tab screens the shell for the window as it is now: its size, its
 * left safe-area inset (which the rail and the sidebar run under) and whether
 * the person folded the sidebar. Drawn by `app/(tabs)/_layout.tsx` around the
 * tabs, so every tab screen and what it draws is inside it, and nothing pushed
 * over the tabs is. A fold, a turn or a fold of the sidebar gives the same
 * screens a new shell; nothing is mounted anew.
 *
 * Apart from `lib/use-content-frame.tsx`, which the screens import to read the
 * shell: building it takes the safe-area insets and the stored sidebar choice,
 * and only the tabs layout needs those.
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
