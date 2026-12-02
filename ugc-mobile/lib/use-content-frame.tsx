import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';

import { appShellFor, dockShellFor, type AppShellLayout, type ContentFrame } from './app-shell-layout';

/**
 * The tabs' shell (`lib/app-shell-layout.ts`), from the tabs layout down to
 * every tab screen. Null outside the tabs. Exported for tests, which give a
 * screen a frame narrower than its window; the app sets it only through
 * `AppShellProvider`.
 */
export const AppShellContext = createContext<AppShellLayout | null>(null);

/**
 * Gives the tab screens the shell for the window as it is now. Drawn by
 * `app/(tabs)/_layout.tsx` around the tabs, so every tab screen and what it
 * draws is inside it, and nothing pushed over the tabs is.
 */
export function AppShellProvider({ children }: { children: ReactNode }) {
  const { width, height } = useWindowDimensions();
  const shell = useMemo(() => appShellFor({ width, height }), [width, height]);
  return <AppShellContext.Provider value={shell}>{children}</AppShellContext.Provider>;
}

/**
 * Says that what it draws covers the tabs' navigation, as Create does: the
 * plan's decision D3 has the reel, Create, the composer and every pushed screen
 * cover the rail and the sidebar as they cover the dock. Everything under it is
 * laid out in the window, as outside the tabs: `useContentFrame()` answers the
 * window and `useAppShell()` the dock's shell of it. So a screen drawn both on a
 * tab and on a pushed route (Create's creators, also at `create/[tool]`) lays
 * out the same in both, and none of it is centred in room the rail would leave.
 * `app/(tabs)/_layout.tsx` keeps a covering route's scene the whole window and
 * hides the navigation over it; `__tests__/tab-screens-read-content-frame.test.ts`
 * holds the Create route to drawing this.
 */
export function CoversNavigation({ children }: { children: ReactNode }) {
  return <AppShellContext.Provider value={null}>{children}</AppShellContext.Provider>;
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
 * the navigation takes at its side; outside them, the window. Tab screens read
 * this where they read `useWindowDimensions` for a size
 * (`__tests__/tab-screens-read-content-frame.test.ts` holds them to it), and
 * keep reading the window for the text size and the pixel density.
 */
export function useContentFrame(): ContentFrame {
  return useAppShell().frame;
}
