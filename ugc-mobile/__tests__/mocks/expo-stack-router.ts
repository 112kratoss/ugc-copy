import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { transformSync } from '@babel/core';
import { StackRouter, type ParamListBase, type StackNavigationState } from '@react-navigation/routers';

// The router the app's root `Stack` runs on, for tests that put an action
// through it (moved from `reel-leave.test.ts` for the rail's tab press, W7).

const mobileRoot = path.resolve(__dirname, '../..');
const requireFromMobile = createRequire(path.join(mobileRoot, 'package.json'));
const stackClientPath = path.join(mobileRoot, 'node_modules/expo-router/build/layouts/StackClient.js');

export type StackState = StackNavigationState<ParamListBase>;
export type StackRouterType = ReturnType<typeof StackRouter>;
export type StackRouterAction = Parameters<StackRouterType['getStateForAction']>[1];
type StackRouterOverride = (original: StackRouterType) => Partial<StackRouterType>;

/**
 * Expo Router's own stack router override, the file that ships, its JSX
 * compiled as the app's Babel compiles it, over stand-ins for the views and
 * navigators it builds and the real `StackRouter` that `@react-navigation/native`
 * hands it. Its router code is the module's own; only what draws is stood in.
 */
export function loadStackRouterOverride(): { source: string; stackRouterOverride: StackRouterOverride } {
  const source = readFileSync(stackClientPath, 'utf8');
  const { code } = transformSync(source, {
    babelrc: false,
    configFile: false,
    filename: stackClientPath,
    plugins: [[requireFromMobile.resolve('@babel/plugin-transform-react-jsx'), {
      pragma: 'react_1.default.createElement',
      pragmaFrag: 'react_1.default.Fragment',
    }]],
  })!;
  const requireFromStackClient = createRequire(stackClientPath);
  const standIns: Record<string, unknown> = {
    react: requireFromStackClient('react'),
    'nanoid/non-secure': requireFromStackClient('nanoid/non-secure'),
    '@react-navigation/native': { StackRouter },
    '../navigationParams': requireFromStackClient('../navigationParams'),
    '../fork/native-stack/createNativeStackNavigator': { createNativeStackNavigator: () => ({ Navigator: () => null }) },
    './withLayoutContext': { withLayoutContext: (navigator: unknown) => navigator },
    '../link/preview/LinkPreviewContext': {},
    '../useScreens': {},
    './stack-utils': {},
    '../utils/children': {},
    '../views/Protected': {},
  };
  const loaded = { exports: {} as { stackRouterOverride?: StackRouterOverride } };
  const load = (specifier: string) => {
    if (!(specifier in standIns)) throw new Error(`StackClient.js asked for ${specifier}, which this test has no stand-in for.`);
    return standIns[specifier];
  };
  new Function('require', 'module', 'exports', code!)(load, loaded, loaded.exports);
  if (!loaded.exports.stackRouterOverride) throw new Error('StackClient.js no longer exports stackRouterOverride.');
  return { source, stackRouterOverride: loaded.exports.stackRouterOverride };
}

/**
 * React Navigation's StackRouter with Expo Router's override laid over it, as
 * `useNavigationBuilder` lays the root `Stack`'s `UNSTABLE_router`.
 */
export function rootStackRouter(): { source: string; router: StackRouterType } {
  const { source, stackRouterOverride } = loadStackRouterOverride();
  const original = StackRouter({});
  return { source, router: { ...original, ...stackRouterOverride(original) } };
}
