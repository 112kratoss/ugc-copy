/**
 * The router the app's root stack is built with since Expo Router 58: React
 * Navigation's StackRouter extended with Expo Router's override, the file that
 * ships (`expo-router/build/layouts/stack-router.js`, which `StackClient.js`
 * hands to `integrateWithRouterInternal`).
 *
 * That file reaches the router functions through Expo Router's whole
 * `react-navigation/native`, which draws with React Native. That one require
 * is answered with the routers module the functions come from, so everything
 * the router runs is the module's own.
 *
 * Since Router 58 a router answers an action with `{ state, affectedRouteKey }`,
 * or with `RouterActionHandling.Unhandled`; an action addressed to its own
 * stack that it leaves unhandled changes nothing and goes no further
 * (`findActionHandler` in `expo-router/build/global-state/reduceNavigationTree.js`).
 * The stack's options are its route names and `getId`s only, and the routes
 * past `index` are preloaded ones (Router 55 kept those in `preloadedRoutes`).
 */
import Module, { createRequire } from 'node:module';
import path from 'node:path';

import type { ParamListBase, StackNavigationState, StackRouter } from 'expo-router/build/react-navigation/routers/index.js';

export type RootStackState = StackNavigationState<ParamListBase>;
type Router = ReturnType<typeof StackRouter>;
export type RootStackAction = Parameters<Router['getStateForAction']>[1];

const mobileRoot = path.resolve(__dirname, '../..');
const requireFromMobile = createRequire(path.join(mobileRoot, 'package.json'));
const stackRouterPath = path.join(mobileRoot, 'node_modules/expo-router/build/layouts/stack-router.js');

function loadRootStackRouter() {
  const routers = requireFromMobile('expo-router/build/react-navigation/routers/index.js') as {
    isActionHandled: (result: unknown) => boolean;
  };
  const internals = Module as unknown as {
    _load: (request: string, parent: { filename?: string } | null, isMain: boolean) => unknown;
  };
  const originalLoad = internals._load;
  internals._load = function load(request, parent, isMain) {
    if (request === '../react-navigation/native' && parent?.filename === stackRouterPath) return routers;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const { StackRouter: RootStackRouter } = requireFromMobile(stackRouterPath) as { StackRouter: typeof StackRouter };
    return { router: RootStackRouter({}), isActionHandled: routers.isActionHandled };
  } finally {
    internals._load = originalLoad;
    // Loaded over a stand-in: no later require is handed this copy.
    delete requireFromMobile.cache[stackRouterPath];
  }
}

const { router, isActionHandled } = loadRootStackRouter();

/**
 * The router's own answer to `action`, `{ state, affectedRouteKey }` or its
 * unhandled mark: what a navigator registers with Expo Router's registry as
 * `reduce` (`useNavigationBuilder`), and what its destination resolver reads.
 */
export function rootStackResult(state: RootStackState, action: unknown): unknown {
  return router.getStateForAction(state, action as RootStackAction, { routeNames: state.routeNames, routeGetIdList: {} });
}

/** The root stack after `action`, or null where the router leaves it unhandled. */
export function rootStackAfter(state: RootStackState, action: unknown): RootStackState | null {
  const result = router.getStateForAction(state, action as RootStackAction, {
    routeNames: state.routeNames,
    routeGetIdList: {},
  });
  return isActionHandled(result) ? (result as { state: RootStackState }).state : null;
}

/**
 * A root stack with these routes, the last in front and none preloaded. The
 * stack mints the key of a route it adds from `routeKeySeq`, which counts the
 * routes it has keyed: one each here.
 */
export function rootStackOf(
  key: string,
  routeNames: string[],
  routes: RootStackState['routes'],
): RootStackState {
  return { stale: false, type: 'stack', key, index: routes.length - 1, routeNames, routes, routeKeySeq: routes.length };
}
