import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { getHeaderTitle, Header, HeaderBackButton } from '@react-navigation/elements';
import type { NativeStackHeaderProps } from '@react-navigation/native-stack';
import { router, Stack, useNavigationContainerRef } from 'expo-router';
import { useContext, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { MagicTabBar } from '@/components/magic-tab-bar';
import { AppShellContext } from '@/lib/app-shell-context';
import {
  rootRailState,
  rootRouteStandsBeside,
  tabRouteCoversNavigation,
  tabRouteHref,
  type RootRailState,
} from '@/lib/app-shell-layout';
import { WindowShellContext } from '@/lib/app-shell-provider';
import { useZoomReelClosing, ZOOM_UNDERLAY_HIDES } from '@/lib/zoom-underlay';

/**
 * The rail or the sidebar beside pushed screens (W7 of the foldables and
 * tablets plan; the owner's W1b decision, 2026-12-03). Where the tabs have the
 * rail or the sidebar, a screen pushed over them (a creator's page, a post's
 * page, Settings, search) opens beside it, in the room the tab screens have,
 * and the full-screen surfaces, the composer among them, cover it as they
 * cover the dock (`rootRouteStandsBeside`, `lib/app-shell-layout.ts`). A phone
 * keeps every screen as it always has.
 *
 * Three parts, each at the root: the navigator (`ShellStack`), which lays each
 * such screen out in the room (`BesideScreenFrame`) and gives it a header
 * drawn in the room (`BesideHeader`), the native header spanning the window;
 * and the rail itself (`PushedScreenRail`), drawn over the navigator, since a
 * native screen spans the window and takes every touch below it.
 */

/** iOS presents a modal route as a sheet of its own, which no rail stands beside. */
function presentsSheets() {
  return Platform.OS === 'ios';
}

/**
 * The longest the rail over the navigator waits, after a pop back to the tabs
 * began, for the tabs to say they are in view. Until then it covers the tabs'
 * own rail, drawn in the same place, so the pop shows one rail throughout.
 */
const POP_HOLD_FALLBACK_MS = 700;

type StackProps = ComponentProps<typeof Stack>;
type ScreenLayout = NonNullable<StackProps['screenLayout']>;

/**
 * The root navigator: expo-router's `Stack`, with each pushed screen laid out
 * beside the rail or the sidebar where the window has one. Drawn inside
 * `WindowShellProvider`, whose shell it reads.
 */
export function ShellStack({ screenOptions, screenLayout, ...props }: StackProps) {
  const shell = useContext(WindowShellContext);
  const layout: ScreenLayout = (args) => (
    <BesideScreenFrame route={args.route.name}>{screenLayout ? screenLayout(args) : args.children}</BesideScreenFrame>
  );
  const options: StackProps['screenOptions'] = (args) => {
    const base = typeof screenOptions === 'function' ? screenOptions(args) : (screenOptions ?? {});
    // The native header spans the window, under the rail: beside it the
    // screen gets a header drawn in the room. A screen without a header keeps
    // none (`headerShown: false` outranks `header`).
    return shell && rootRouteStandsBeside(shell, args.route.name, presentsSheets())
      ? { ...base, header: renderBesideHeader }
      : base;
  };
  return <Stack {...props} screenLayout={layout} screenOptions={options} />;
}

/**
 * A pushed screen laid out in the room beside the rail or the sidebar, and
 * told so: inside it `useAppShell()` is the window's shell, so its frame is the
 * room, its readable column is centred there, and `useScreenSideInsets()`
 * answers none (the margins have taken them). The screen's ground runs under
 * the rail and the right inset. Elsewhere, and on every phone, the same view
 * with nothing but `flex: 1`, which Fabric flattens away, so a fold or a turn
 * never mounts the screen anew.
 */
export function BesideScreenFrame({ route, children }: { route: string; children: ReactNode }) {
  const shell = useContext(WindowShellContext);
  const beside = shell !== null && rootRouteStandsBeside(shell, route, presentsSheets()) ? shell : null;
  return (
    <AppShellContext.Provider value={beside}>
      <View style={beside ? { flex: 1, marginLeft: beside.frameLeft, marginRight: beside.frameRight } : styles.fill}>
        {children}
      </View>
    </AppShellContext.Provider>
  );
}

function renderBesideHeader(props: NativeStackHeaderProps) {
  return <BesideHeader {...props} />;
}

/**
 * A pushed screen's header beside the rail or the sidebar: the navigator's
 * own JS header (`@react-navigation/elements`, which native-stack draws on the
 * web), with the screen's title, tint, title style and buttons, laid out in
 * the room. Its back button goes back as the native one does, through the
 * screen's leave guards.
 *
 * Only those options are forwarded: `headerBackground`, `headerTransparent`,
 * `headerLargeTitle`, `headerSearchBarOptions` and `headerBackVisible` are
 * dropped (no screen beside the rail sets them, 2026-12-04; review of #1035,
 * finding 9). A screen that comes to need one forwards it here.
 */
function BesideHeader({ navigation, route, options, back }: NativeStackHeaderProps) {
  const shell = useContext(WindowShellContext);
  const insets = useSafeAreaInsets();
  // The room already stands inside the side insets: the header takes none again.
  const roomInsets = useMemo(() => ({ ...insets, left: 0, right: 0 }), [insets]);
  if (!shell) return null;
  const { headerLeft, headerRight } = options;
  return (
    <View style={{ marginLeft: shell.frameLeft, marginRight: shell.frameRight }}>
      <SafeAreaInsetsContext.Provider value={roomInsets}>
        <Header
          title={getHeaderTitle(options, route.name)}
          headerTitle={options.headerTitle}
          headerTitleAlign={options.headerTitleAlign}
          headerTitleStyle={options.headerTitleStyle}
          headerTintColor={options.headerTintColor}
          headerStyle={options.headerStyle}
          headerShadowVisible={options.headerShadowVisible}
          headerLeft={
            headerLeft
              ? ({ tintColor }) => headerLeft({ tintColor, canGoBack: back !== undefined })
              : back
                ? ({ tintColor }) => (
                  <HeaderBackButton tintColor={tintColor} displayMode="minimal" onPress={() => navigation.goBack()} />
                )
                : undefined
          }
          headerRight={
            headerRight ? ({ tintColor, canGoBack }) => headerRight({ tintColor, canGoBack }) : undefined
          }
          layout={{ width: shell.frame.width, height: shell.window.height }}
        />
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

type RouteState = {
  index?: number;
  routes: readonly { key?: string; name: string; state?: RouteState }[];
};

/** The root navigator's routes, bottom to top, the focused one, and the tabs' own state where they have one. */
export interface RootStackSnapshot {
  routes: string[];
  index: number;
  tabs: { index: number; routes: { key: string; name: string }[] } | null;
}

const NO_ROOT_STACK: RootStackSnapshot = { routes: [], index: 0, tabs: null };

/**
 * Reads the root navigator out of the navigation container's state.
 * expo-router's container holds the root layout as its one route (`__root`),
 * whose state is the root navigator's.
 */
export function rootStackSnapshot(container: RouteState | undefined): RootStackSnapshot {
  let stack = container;
  while (stack && stack.routes.length === 1 && stack.routes[0].name.startsWith('__') && stack.routes[0].state) {
    stack = stack.routes[0].state;
  }
  if (!stack || stack.routes.length === 0) return NO_ROOT_STACK;
  const routes = stack.routes.map((route) => route.name);
  const index = Math.min(Math.max(stack.index ?? routes.length - 1, 0), routes.length - 1);
  let tabsState: RouteState | undefined;
  for (let at = index; at >= 0 && !tabsState; at -= 1) {
    if (stack.routes[at].name === '(tabs)') tabsState = stack.routes[at].state;
  }
  return {
    routes,
    index,
    tabs: tabsState
      ? {
        index: tabsState.index ?? 0,
        routes: tabsState.routes.map((route) => ({ key: route.key ?? route.name, name: route.name })),
      }
      : null,
  };
}

/** Whether two readings of the root navigator have the same routes, focus and tabs. */
function sameRootStack(a: RootStackSnapshot, b: RootStackSnapshot): boolean {
  if (a.index !== b.index || a.routes.length !== b.routes.length) return false;
  if (a.routes.some((name, at) => name !== b.routes[at])) return false;
  if (a.tabs === null || b.tabs === null) return a.tabs === b.tabs;
  const bTabs = b.tabs.routes;
  return a.tabs.index === b.tabs.index
    && a.tabs.routes.length === bTabs.length
    && a.tabs.routes.every((route, at) => route.key === bTabs[at].key && route.name === bTabs[at].name);
}

/**
 * The root navigator, read at each of the container's state events. A reading
 * the same as the last keeps the last, so the rail, a second tab bar with its
 * own menu, badge and generation hooks, is drawn again only when its routes,
 * focus or tabs change, not at every navigation in a screen below (review of
 * #1035, finding 8).
 */
function useRootStack(): RootStackSnapshot {
  const container = useNavigationContainerRef();
  const [snapshot, setSnapshot] = useState(NO_ROOT_STACK);
  useEffect(() => {
    const read = () => {
      const next = container.isReady()
        ? rootStackSnapshot(container.getRootState() as unknown as RouteState)
        : NO_ROOT_STACK;
      setSnapshot((previous) => (sameRootStack(previous, next) ? previous : next));
    };
    read();
    return container.addListener('state', read);
  }, [container]);
  return snapshot;
}

const settledListeners = new Set<(route: string) => void>();

/**
 * For the root navigator's `screenListeners`: a screen of it has finished
 * coming into view (`transitionEnd`, not closing). The rail over the navigator
 * waits for the tabs' before it leaves a pop back to them.
 */
export function noteRootScreenSettled(event: { data?: { closing?: boolean } }, route: string) {
  if (event.data?.closing !== false) return;
  for (const listener of settledListeners) listener(route);
}

/**
 * Leaves the pushed screens for the tabs, at this tab, in one action, so a
 * screen's leave guard (edit profile's unsaved changes, a payout request being
 * sent) stops the press whole and asks; its Discard sends the same action
 * again. The pop to the tabs names the tab as their nested screen, which the
 * tabs then select. A `navigate` after a pop the guard stopped pushed a second
 * tabs navigator over the guarded screen (review of #1035, finding 1;
 * `pushed-screen-rail-tab-press.test.ts`). A link opened with no tabs under it
 * has nothing to pop to, and the tab takes its place.
 */
function goToTab(name: string) {
  const href = tabRouteHref(name);
  if (router.canDismiss()) router.dismissTo(href as never);
  else router.replace(href as never);
}

/**
 * What the tab bar asks of its navigator, for the rail drawn over a pushed
 * screen: a tab is pressed by leaving the pushed screens for it. Nothing
 * listens for its presses there.
 */
const pushedScreenTabs = {
  emit: () => ({ defaultPrevented: false }),
  navigate: goToTab,
  jumpTo: goToTab,
} as unknown as BottomTabBarProps['navigation'];

/**
 * The rail or the sidebar over the root navigator, beside a pushed screen
 * (`rootRailState`). It is the tab bar itself (`MagicTabBar`), with the tabs'
 * own state, so it draws what the tabs' own rail draws under it, in the same
 * place: the tab the pushed screen came from, the Alerts badge, Create and its
 * menu. A press on a tab leaves the pushed screens for it. Over the tabs it is
 * hidden and the tabs' own rail is seen, except while a pop back to them plays,
 * which it covers until they are in view. Under a sheet iOS presents over a
 * pushed screen it stays in view, beneath the sheet, and takes no touches.
 * Under a reel opened from a pushed screen it takes no touches and, on
 * Android, where it would be drawn over the reel, is hidden from the push
 * until the reel's close begins (`useZoomReelClosing`).
 */
export function PushedScreenRail() {
  const shell = useContext(WindowShellContext);
  const insets = useSafeAreaInsets();
  const stack = useRootStack();
  const computed: RootRailState = shell ? rootRailState(shell, stack.routes, stack.index, presentsSheets()) : 'hidden';
  const focused = stack.routes[stack.index];
  const focusedTab = stack.tabs?.routes[stack.tabs.index]?.name;
  // A pop from a pushed screen back to the tabs: kept until the tabs are in
  // view. Not onto a tab that covers the navigation (Create): the tabs draw no
  // rail there for it to cover, and it would stand over the tab's left edge,
  // taking its touches (review of #1035, finding 5).
  const [last, setLast] = useState(computed);
  const [holding, setHolding] = useState(false);
  if (last !== computed) {
    setLast(computed);
    setHolding(
      last === 'beside' && computed === 'hidden' && focused === '(tabs)' && !tabRouteCoversNavigation(focusedTab),
    );
  }
  useEffect(() => {
    if (!holding) return;
    const release = () => setHolding(false);
    const listener = (route: string) => {
      if (route === '(tabs)') release();
    };
    settledListeners.add(listener);
    const timer = setTimeout(release, POP_HOLD_FALLBACK_MS);
    return () => {
      settledListeners.delete(listener);
      clearTimeout(timer);
    };
  }, [holding]);
  const held: RootRailState = holding ? 'beside' : computed;
  // iOS pushes the reel as a card that nothing is drawn beneath.
  const state: RootRailState = held === 'under-reel' && !ZOOM_UNDERLAY_HIDES ? 'hidden' : held;
  // Drawn over the navigator, so over the reel too: shown there only once the
  // reel's close has begun, as the screen it closes into comes back. Set in
  // this render: an opacity set on the UI thread was put back by a later
  // commit elsewhere in the tree (`useZoomReelClosing`).
  const closing = useZoomReelClosing();
  const seen = state !== 'under-reel' || closing;
  if (!shell || shell.navigation === 'dock') return null;
  const tabsState = (stack.tabs ?? { index: 0, routes: [] }) as unknown as BottomTabBarProps['state'];
  const beside = state === 'beside';
  return (
    <View
      pointerEvents={beside ? 'box-none' : 'none'}
      accessibilityElementsHidden={!beside}
      importantForAccessibility={beside ? 'auto' : 'no-hide-descendants'}
      style={[StyleSheet.absoluteFill, !seen && styles.unseen]}
    >
      <AppShellContext.Provider value={shell}>
        <MagicTabBar
          state={tabsState}
          navigation={pushedScreenTabs}
          descriptors={{}}
          insets={insets}
          hidden={state === 'hidden'}
        />
      </AppShellContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  unseen: { opacity: 0 },
});
