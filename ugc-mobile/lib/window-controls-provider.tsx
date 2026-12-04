import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Dimensions, Platform } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { insetsClearOfWindowControls, showsWindowControls } from './window-controls-safe-area';

function readMetrics() {
  return { window: Dimensions.get('window'), screen: Dimensions.get('screen') };
}

/**
 * Gives every `useSafeAreaInsets()` reader under it a top clear of iPadOS 26's
 * window controls while they show (`lib/window-controls-safe-area.ts`), so the
 * rail, the side menu, the sign-in page, the tab bar's headers and every sheet
 * start under them in a window. Drawn once, by the root layout, just inside its
 * `SafeAreaProvider`. The window and the screen are heard from `Dimensions`'
 * change event, never read during render, where React Compiler would keep the
 * first answer.
 */
export function WindowControlsSafeArea({ children }: { children: ReactNode }) {
  const regular = useSafeAreaInsets();
  const cornerAdapted = useSafeAreaInsets({ cornerAdaptation: 'vertical' });
  const [metrics, setMetrics] = useState(readMetrics);
  useEffect(() => {
    const subscription = Dimensions.addEventListener('change', ({ window, screen }) => setMetrics({ window, screen }));
    return () => subscription.remove();
  }, []);
  const shows = showsWindowControls({ ios: Platform.OS === 'ios', window: metrics.window, screen: metrics.screen });
  const insets = useMemo(
    () => insetsClearOfWindowControls({ regular, cornerAdapted, shows }),
    [cornerAdapted, regular, shows],
  );
  return <SafeAreaInsetsContext.Provider value={insets}>{children}</SafeAreaInsetsContext.Provider>;
}
