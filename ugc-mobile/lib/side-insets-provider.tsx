import { useMemo, type ReactNode } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { sideInsetsFor } from './app-shell-layout';
import { SideInsetsContext } from './side-insets-context';

/**
 * Reads the window's side insets from the safe-area provider and gives them to
 * everything drawn under it (`useSideInsets`). Drawn once, by the root layout,
 * inside its `SafeAreaProvider`. The value changes only when an inset does (a
 * turn, a fold), so a screen reading it is drawn anew only then.
 */
export function SideInsetsProvider({ children }: { children: ReactNode }) {
  const { left, right } = useSafeAreaInsets();
  const sides = useMemo(() => sideInsetsFor({ left, right }), [left, right]);
  return <SideInsetsContext.Provider value={sides}>{children}</SideInsetsContext.Provider>;
}
