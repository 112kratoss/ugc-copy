import { createContext, type ReactNode } from 'react';

import type { AppShellLayout } from './app-shell-layout';

/**
 * The tabs' shell (`lib/app-shell-layout.ts`), from the tabs layout down to
 * every tab screen. Null outside the tabs and under `CoversNavigation`.
 * Exported for tests, which give a screen a frame narrower than its window; the
 * app sets it only through `AppShellProvider` (`lib/app-shell-provider.tsx`).
 *
 * Kept apart from the hooks that read it, with nothing but React, so a route
 * that only says it covers the navigation (Create's) imports no more than that.
 */
export const AppShellContext = createContext<AppShellLayout | null>(null);

/**
 * Says that what it draws covers the tabs' navigation, as Create does: the
 * plan's decision D3 has the reel and Create cover the rail and the sidebar as
 * they cover the dock (since W7 the other pushed screens stand beside them,
 * `components/pushed-screen-shell.tsx`). Everything under it is
 * laid out in the window, as outside the tabs: `useContentFrame()` answers the
 * window and `useAppShell()` the dock's shell of it. So a screen drawn both on a
 * tab and on a pushed route (Create's creators, also at `create/[tool]`) lays
 * out the same in both, and none of it is centred in room the rail would leave.
 * A tab route that draws this is on `TAB_ROUTES_COVERING_NAVIGATION`
 * (`lib/app-shell-layout.ts`), the list `app/(tabs)/_layout.tsx` reads to keep
 * the route's scene the whole window and hide the navigation over it;
 * `__tests__/tab-screens-read-content-frame.test.ts` holds the routes that draw
 * this and the list to each other.
 */
export function CoversNavigation({ children }: { children: ReactNode }) {
  return <AppShellContext.Provider value={null}>{children}</AppShellContext.Provider>;
}
