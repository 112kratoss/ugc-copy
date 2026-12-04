// `useNavigationState` is not on Expo Router's main entry, which `lib/navigation-hooks.ts`
// re-exports: it is its React Navigation fork's own, the same core its navigators provide.
import { useNavigationState } from 'expo-router/react-navigation';

import { useRoute } from '@/lib/navigation-hooks';

/**
 * Whether this tab screen is the tab its navigator has chosen. False once
 * another tab is chosen; still true while a screen is pushed over the tabs,
 * which goes on the root stack and leaves the tabs' choice as it was. Focus
 * (`useIsFocused`) is false in both, which is what this tells apart: Home's
 * thread beside the feed closes when its tab is left, and waits under a post's
 * page opened from the feed.
 */
export function useTabSelected(): boolean {
  const { key } = useRoute();
  return useNavigationState((state) => state.routes[state.index]?.key === key);
}
