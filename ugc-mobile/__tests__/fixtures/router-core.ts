import { existsSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import path from 'node:path';

import type { BaseNavigationContainer } from 'expo-router/build/react-navigation/core/BaseNavigationContainer.js';
import type { createNavigationContainerRef } from 'expo-router/build/react-navigation/core/createNavigationContainerRef.js';
import type { createNavigatorFactory } from 'expo-router/build/react-navigation/core/createNavigatorFactory.js';
import type { useIsFocused } from 'expo-router/build/react-navigation/core/useIsFocused.js';
import type { useNavigation } from 'expo-router/build/react-navigation/core/useNavigation.js';
import type { useNavigationBuilder } from 'expo-router/build/react-navigation/core/useNavigationBuilder.js';
import type { useNavigationState } from 'expo-router/build/react-navigation/core/useNavigationState.js';
import type { usePreventRemove } from 'expo-router/build/react-navigation/core/usePreventRemove.js';
import type { useRoute } from 'expo-router/build/react-navigation/core/useRoute.js';
import type { StackActions, StackRouter, TabRouter } from 'expo-router/build/react-navigation/routers/index.js';
import type {
  appendMissingPlaceholderTabDescriptors,
  appendMissingPlaceholderTabRoutes,
} from 'expo-router/build/standard-navigation/appendMissingPlaceholderTabRoutes.js';
import type { ComponentType, ReactNode } from 'react';

/**
 * Expo Router 58's own React Navigation core, the one its navigators provide the contexts of, and
 * its routers, loaded in Node for a render under react-test-renderer, as
 * `__tests__/route-removal-order.test.tsx` loads its own. A hook handed to a suite from here reads
 * the same contexts as the navigators built here.
 *
 * The core loads react-native, expo-constants and the like for things these renders never touch:
 * they get stand-ins for the load only. Metro picks a module's iOS or native file over the plain
 * one, and so does this load. The router picks its layout effect when its module loads, where
 * React Native says it runs, so the load sees React Native's `navigator`. Node's module cache makes
 * every call after the first hand back the same modules.
 */
export interface RouterCore {
  BaseNavigationContainer: typeof BaseNavigationContainer;
  createNavigationContainerRef: typeof createNavigationContainerRef;
  createNavigatorFactory: typeof createNavigatorFactory;
  useIsFocused: typeof useIsFocused;
  useNavigation: typeof useNavigation;
  useNavigationBuilder: typeof useNavigationBuilder;
  useNavigationState: typeof useNavigationState;
  usePreventRemove: typeof usePreventRemove;
  useRoute: typeof useRoute;
  StackActions: typeof StackActions;
  StackRouter: typeof StackRouter;
  TabRouter: typeof TabRouter;
  /**
   * What `expo-router/js-tabs` runs over its state and descriptors before its bar gets them
   * (`processDescriptors`, `processState` in `layouts/TabsClient.js`): a tab not opened yet is a
   * placeholder route keyed by its name, with a descriptor of its own.
   */
  appendMissingPlaceholderTabDescriptors: typeof appendMissingPlaceholderTabDescriptors;
  appendMissingPlaceholderTabRoutes: typeof appendMissingPlaceholderTabRoutes;
  /** Router 58's navigators read these two at the root, as the app's root layout provides them. */
  RemovalPreventionProvider: ComponentType<{ children: ReactNode }>;
  RoutingQueueProvider: ComponentType<{ children: ReactNode }>;
}

const nativeStandIns: Record<string, unknown> = {
  'react-native': {
    Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
    StyleSheet: { create: <T,>(styles: T) => styles, flatten: (style: unknown) => style },
    View: ({ children }: { children?: ReactNode }) => children,
    Linking: { addEventListener: () => ({ remove: () => {} }), getInitialURL: async () => null },
    AppState: { addEventListener: () => ({ remove: () => {} }), currentState: 'active' },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  },
  'expo-constants': { default: { expoConfig: {} }, __esModule: true },
  'expo-modules-core': { Platform: { OS: 'ios' }, requireOptionalNativeModule: () => null, requireNativeModule: () => ({}) },
  'expo-linking': { createURL: (url: string) => url, parse: () => ({}) },
};

type Resolve = (request: string, parent: unknown, isMain: boolean, options?: unknown) => string;
const moduleInternals = Module as unknown as {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
  _resolveFilename: Resolve;
};

let loaded: RouterCore | undefined;

export function routerCore(): RouterCore {
  if (loaded) return loaded;
  const originalLoad = moduleInternals._load;
  const originalResolve = moduleInternals._resolveFilename;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalDev = (globalThis as { __DEV__?: boolean }).__DEV__;
  moduleInternals._resolveFilename = function resolve(request, parent, isMain, options) {
    const resolved = originalResolve.call(this, request, parent, isMain, options);
    if (!resolved.includes('/node_modules/expo-router/') || !resolved.endsWith('.js')) return resolved;
    for (const suffix of ['.ios.js', '.native.js']) {
      const candidate = `${resolved.slice(0, -'.js'.length)}${suffix}`;
      if (existsSync(candidate)) return candidate;
    }
    return resolved;
  };
  moduleInternals._load = function load(request, parent, isMain) {
    if (request in nativeStandIns) return nativeStandIns[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
  Object.defineProperty(globalThis, 'navigator', { value: { product: 'ReactNative' }, configurable: true });
  try {
    const requireFromMobile = createRequire(path.join(__dirname, '..', '..', 'package.json'));
    const core = 'expo-router/build/react-navigation/core';
    const routers = requireFromMobile('expo-router/build/react-navigation/routers/index.js');
    const tabPlaceholders = requireFromMobile('expo-router/build/standard-navigation/appendMissingPlaceholderTabRoutes.js');
    loaded = {
      BaseNavigationContainer: requireFromMobile(`${core}/BaseNavigationContainer`).BaseNavigationContainer,
      createNavigationContainerRef: requireFromMobile(`${core}/createNavigationContainerRef`).createNavigationContainerRef,
      createNavigatorFactory: requireFromMobile(`${core}/createNavigatorFactory`).createNavigatorFactory,
      useIsFocused: requireFromMobile(`${core}/useIsFocused`).useIsFocused,
      useNavigation: requireFromMobile(`${core}/useNavigation`).useNavigation,
      useNavigationBuilder: requireFromMobile(`${core}/useNavigationBuilder`).useNavigationBuilder,
      useNavigationState: requireFromMobile(`${core}/useNavigationState`).useNavigationState,
      usePreventRemove: requireFromMobile(`${core}/usePreventRemove`).usePreventRemove,
      useRoute: requireFromMobile(`${core}/useRoute`).useRoute,
      StackActions: routers.StackActions,
      StackRouter: routers.StackRouter,
      TabRouter: routers.TabRouter,
      appendMissingPlaceholderTabDescriptors: tabPlaceholders.appendMissingPlaceholderTabDescriptors,
      appendMissingPlaceholderTabRoutes: tabPlaceholders.appendMissingPlaceholderTabRoutes,
      RemovalPreventionProvider: requireFromMobile('expo-router/build/global-state/removalPrevention').RemovalPreventionProvider,
      RoutingQueueProvider: requireFromMobile('expo-router/build/global-state/routingQueueContext').RoutingQueueProvider,
    };
    return loaded;
  } finally {
    moduleInternals._load = originalLoad;
    moduleInternals._resolveFilename = originalResolve;
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete (globalThis as { navigator?: unknown }).navigator;
    (globalThis as { __DEV__?: boolean }).__DEV__ = originalDev;
  }
}
