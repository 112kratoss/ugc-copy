/**
 * Expo Router 58's own navigation over this app's routes, in Node: the route
 * tree `getRoutes` builds from `app/` (its files as Metro's `require.context`
 * lists them), the linking config built from that tree, the state the router
 * seeds at launch, and what one `router.push`, `router.navigate` or
 * `router.dismissTo` does to a state. For an href the router takes two steps
 * (`reduceTree` in `expo-router/build/global-state/useNavigationTreeReducer.js`,
 * `NAVIGATE_TO_HREF` then `ACTION`): `getNavigateAction` resolves the href into
 * the action dispatched (`resolveNavigationDestination`), and
 * `reduceNavigationTree` hands it to the navigator it targets. `afterHref`
 * takes the same two steps, with the options of the router's store
 * (`useRouterConfig` in `global-state/useStore.js`).
 *
 * The registry holds the routers of the app's two outer navigators, keyed by
 * their states as mounted navigators register them: the root `Stack`
 * (`app/_layout.tsx`, Expo Router's StackRouter, `fixtures/root-stack-router.ts`)
 * and the `Tabs` (`app/(tabs)/_layout.tsx`, `expo-router/js-tabs`, React
 * Navigation's TabRouter as it is). Removal prevention is not modelled: where an
 * action would take away a guarded route the reducer keeps the state as it was,
 * and `removedRouteKeys` names the routes an action takes away.
 *
 * Every screen module is a stand-in: no route is rendered here, only named.
 */
import { readdirSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import path from 'node:path';

import { rootStackResult, type RootStackState } from './root-stack-router';

export type TreeRoute = { key: string; name: string; params?: object; state?: TreeState };
export type TreeState = { key: string; index: number; routeNames: string[]; routes: TreeRoute[]; type?: string; stale?: false };
export type HrefEvent = 'NAVIGATE' | 'PUSH' | 'POP_TO';
export type ResolvedAction = { type: string; target?: string; payload: { name?: string; params?: object; state?: TreeState } };

type RouteNode = { route: string; children: RouteNode[] };
type RegistryEntry = { reduce: (state: TreeState, action: unknown) => unknown };
type TreeIndex = { rootNode: unknown; nodes: Map<string, unknown> };

const mobileRoot = path.resolve(__dirname, '../..');
const requireFromMobile = createRequire(path.join(mobileRoot, 'package.json'));
const routerFile = (file: string) => requireFromMobile.resolve(`expo-router/build/${file}`);
const routerModule = <T>(file: string) => requireFromMobile(routerFile(file)) as T;

/** `app/`'s files as Metro's `require.context` hands them to Expo Router: `./(tabs)/profile.tsx`. */
function routeFiles(dir: string, prefix = '.'): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return routeFiles(path.join(dir, entry.name), `${prefix}/${entry.name}`);
    return /\.[jt]sx?$/.test(entry.name) ? [`${prefix}/${entry.name}`] : [];
  });
}

const files = routeFiles(path.join(mobileRoot, 'app'));
const appContext = Object.assign(() => ({ default: () => null }), { keys: () => files, resolve: (key: string) => key, id: 'app' });

const routeNode = routerModule<{ getRoutes: (context: unknown, options: object) => RouteNode | null }>('getRoutes.js').getRoutes(appContext, {
  skipGenerated: true,
  ignoreEntryPoints: true,
  platform: 'ios',
  preserveRedirectAndRewrites: true,
});
if (!routeNode) throw new Error('Expo Router found no routes in app/');

// app.json lists `expo-router` with no options: no redirects, and the sitemap and not-found routes on.
const linking = routerModule<{ getLinkingConfig: (routes: RouteNode, context: unknown, options: object) => unknown }>('getLinkingConfig.js').getLinkingConfig(
  routeNode,
  appContext,
  { metaOnly: true, redirects: [], skipGenerated: false, sitemap: true, notFound: true },
);

type SeedModule = {
  createSeededRootState: (target: undefined, routes: RouteNode) => TreeState;
  completeNavigationState: (state: TreeState, routes: RouteNode) => TreeState;
};

/**
 * `global-state/utils.js` reads the router's settings from the app config as it
 * loads, and with the colour-scheme setting on it loads React Native for a hook.
 * Its `expo-constants` is answered with the settings app.json gives (none) and
 * that one off: it picks a hook, and nothing here reads it.
 */
function loadSeedModule(): SeedModule {
  const utilsPath = routerFile('global-state/utils.js');
  const seedPath = routerFile('global-state/createSeededNavigationState.js');
  const internals = Module as unknown as {
    _load: (request: string, parent: { filename?: string } | null, isMain: boolean) => unknown;
  };
  const originalLoad = internals._load;
  internals._load = function load(request, parent, isMain) {
    if (request === 'expo-constants' && parent?.filename === utilsPath) return { expoConfig: { extra: { router: { adaptiveColors: false } } } };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return requireFromMobile(seedPath) as SeedModule;
  } finally {
    internals._load = originalLoad;
    // Loaded over a stand-in: no later require is handed these copies.
    delete requireFromMobile.cache[utilsPath];
    delete requireFromMobile.cache[seedPath];
  }
}

const { createSeededRootState, completeNavigationState } = loadSeedModule();
const { getNavigateAction } = routerModule<{
  getNavigateAction: (
    href: string,
    options: object,
    config: object,
    type: HrefEvent,
    withAnchor: undefined,
    singular: undefined,
    previewKey: undefined,
    state: TreeState,
  ) => { status: 'action'; action: ResolvedAction } | { status: 'invalid'; href: string };
}>('global-state/getNavigationAction.js');
const { indexNavigationTree, resolveOrigin, reduceNavigationTree } = routerModule<{
  indexNavigationTree: (state: TreeState) => TreeIndex;
  resolveOrigin: (rootNode: unknown, nodes: Map<string, unknown>, registry: Map<string, RegistryEntry>) => unknown;
  reduceNavigationTree: (
    action: ResolvedAction,
    registry: Map<string, RegistryEntry>,
    at: { origin: unknown; tree: TreeIndex },
  ) => { handled: false } | { handled: true; nextState: TreeState };
}>('global-state/reduceNavigationTree.js');
const { TabRouter } = routerModule<{
  TabRouter: (options: object) => { getStateForAction: (state: TreeState, action: unknown, options: object) => unknown };
}>('react-navigation/routers/index.js');
const tabRouter = TabRouter({});

/** The routers the app's mounted navigators register, keyed by their states: the root stack's and the tabs'. */
function registryOf(state: TreeState, registry = new Map<string, RegistryEntry>(), heldBy?: string) {
  if (heldBy === '__root') registry.set(state.key, { reduce: (stack, action) => rootStackResult(stack as unknown as RootStackState, action) });
  if (heldBy === '(tabs)') {
    registry.set(state.key, {
      reduce: (tabs, action) => tabRouter.getStateForAction(tabs, action, { routeNames: tabs.routeNames, routeGetIdList: {} }),
    });
  }
  for (const route of state.routes) if (route.state) registryOf(route.state, registry, route.name);
  return registry;
}

/** The state the router seeds at launch: Home, nothing pushed. */
export function launchState(): TreeState {
  return createSeededRootState(undefined, routeNode!);
}

/**
 * What `router.dismissTo(href)` (`POP_TO`), `router.push(href)` (`PUSH`) or
 * `router.navigate(href)` (`NAVIGATE`) does to `state`: the action Expo Router
 * resolves the href into, and the state after it.
 */
export function afterHref(state: TreeState, href: string, event: HrefEvent): { action: ResolvedAction; state: TreeState } {
  const registry = registryOf(state);
  const resolution = getNavigateAction(href, { event }, { linking, routeNode, registry }, event, undefined, undefined, undefined, state);
  if (resolution.status !== 'action') throw new Error(`Expo Router found no route for ${href}`);
  const tree = indexNavigationTree(state);
  const origin = resolveOrigin(tree.rootNode, tree.nodes, registry);
  const reduction = origin ? reduceNavigationTree(resolution.action, registry, { origin, tree }) : { handled: false as const };
  if (!reduction.handled) throw new Error(`No navigator took ${resolution.action.type} ${href}`);
  return { action: resolution.action, state: completeNavigationState(reduction.nextState, routeNode!) };
}

/** The root `Stack`'s state: the one in the router's `__root` slot. */
export function rootStackIn(state: TreeState): TreeState {
  return state.routes[state.index].state!;
}

/** The root stack's routes up to the one in front, by name. */
export function stackNames(state: TreeState): string[] {
  const stack = rootStackIn(state);
  return stack.routes.slice(0, stack.index + 1).map((route) => route.name);
}

/** The tabs' state in the root stack's route at `at` (the first, by default). */
export function tabsIn(state: TreeState, at = 0): TreeState {
  return rootStackIn(state).routes[at].state!;
}

/** The tab in front. */
export function focusedTab(state: TreeState, at = 0): string {
  const tabs = tabsIn(state, at);
  return tabs.routes[tabs.index].name;
}

/** The keys of the routes `previous` has and `next` does not: what the reducer asks removal prevention about. */
export function removedRouteKeys(previous: TreeState, next: TreeState): string[] {
  const keys = (state: TreeState): string[] => state.routes.flatMap((route) => [route.key, ...(route.state ? keys(route.state) : [])]);
  const kept = new Set(keys(next));
  return keys(previous).filter((key) => !kept.has(key));
}
