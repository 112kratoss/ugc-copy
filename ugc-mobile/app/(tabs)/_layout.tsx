import { useNavigation } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useEffect } from 'react';
import { Platform, StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { screenErrorLayout } from '@/components/app-error-boundary';
import { MagicTabBar } from '@/components/magic-tab-bar';
import { useReducedMotion } from '@/lib/motion';
import { tabRouteCoversNavigation, tabSceneMarginLeft, tabSceneMarginRight } from '@/lib/app-shell-layout';
import { AppShellProvider } from '@/lib/app-shell-provider';
import { useAppTheme } from '@/lib/theme-context';
import { useAppShell } from '@/lib/use-content-frame';
import { zoomUnderlayHidden } from '@/lib/zoom-underlay';

export default function TabLayout() {
  const navigation = useNavigation();
  // Not drawn while a settled reel covers it (see zoom-underlay), but only the
  // tabs the reel is covering. Tabs opened on top of a reel — a
  // tab route pushed from a screen the reel led to — are the focused screen,
  // and hiding them too would leave that screen blank.
  const covered = useSharedValue(navigation.isFocused() ? 0 : 1);
  useEffect(() => {
    const offFocus = navigation.addListener('focus', () => covered.set(0));
    const offBlur = navigation.addListener('blur', () => covered.set(1));
    return () => {
      offFocus();
      offBlur();
    };
  }, [covered, navigation]);
  // Opacity and nothing else: taken out of layout as well (`display`), a list
  // on these tabs came back from the reel at another offset (zoom-underlay).
  // The rail and the sidebar are inside it, as the dock is.
  const underlayStyle = useAnimatedStyle(() => ({
    opacity: 1 - zoomUnderlayHidden.value * covered.value,
  }));

  return (
    <Animated.View style={[styles.fill, underlayStyle]}>
      {/* The room the navigation leaves the tab screens (`lib/app-shell-layout.ts`):
          each one reads it with `useContentFrame()`, never the window. */}
      <AppShellProvider>
        <ShellTabs />
      </AppShellProvider>
    </Animated.View>
  );
}

/**
 * The tabs inside the shell. Apart from `TabLayout` so it reads the shell the
 * provider around it gives: each tab screen stands beside the rail or the
 * sidebar, and Create over them.
 */
function ShellTabs() {
  const theme = useAppTheme();
  const reducedMotion = useReducedMotion();
  const shell = useAppShell();

  return (
    <Tabs
      screenLayout={screenErrorLayout}
      backBehavior="history"
      tabBar={(props) => (
        // Keep one stable tab-bar tree across route fades; MagicTabBar owns
        // invisibility and inertness while a route that covers the navigation
        // (the creator workspace) is up.
        <MagicTabBar
          {...props}
          hidden={tabRouteCoversNavigation(props.state.routes[props.state.index]?.name)}
        />
      )}
      screenOptions={({ route }) => {
        // A tab screen beside the rail or the sidebar starts where they end, laid
        // out once for its frame at a fold, a turn or a fold of the sidebar, and
        // stops at the window's right inset (W8). A route that covers the
        // navigation (`TAB_ROUTES_COVERING_NAVIGATION`, Create) keeps the window,
        // and the dock takes nothing from the side. A phone held upright has
        // neither margin.
        const marginLeft = tabSceneMarginLeft(shell, route.name);
        const marginRight = tabSceneMarginRight(shell, route.name);
        return {
          // Android changes content immediately; the custom dock provides the
          // transition feedback without making the page wait for a fade.
          animation: reducedMotion ? 'none' : Platform.OS === 'android' ? 'none' : 'fade',
          headerShown: false,
          headerStyle: { backgroundColor: theme.colors.background },
          headerTintColor: theme.colors.text,
          sceneStyle: {
            backgroundColor: theme.colors.background,
            ...(marginLeft > 0 ? { marginLeft } : null),
            ...(marginRight > 0 ? { marginRight } : null),
          },
        };
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
        }}
      />
      <Tabs.Screen
        name="creator"
        options={{
          title: 'Create',
        }}
      />
      <Tabs.Screen
        name="studio"
        options={{
          title: 'Alerts',
        }}
      />
      {/* Never a null href on a tab the app goes to: Expo Router 58 makes such a
          tab hidden, leaves it out of the routes MagicTabBar is handed and sends
          it back to Home when it is focused. The dock draws only its own buttons,
          so Credits gets none (tabs-layout-routes-reachable.test.ts). */}
      <Tabs.Screen
        name="showcase"
        options={{
          title: 'Explore',
        }}
      />
      <Tabs.Screen
        name="pricing"
        options={{
          title: 'Credits',
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
