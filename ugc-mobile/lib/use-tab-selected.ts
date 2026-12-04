import { useNavigationState, useRoute } from '@react-navigation/native';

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
