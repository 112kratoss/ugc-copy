import React, { useEffect, useLayoutEffect } from 'react';
import renderer from 'react-test-renderer';
import { describe, expect, it } from 'vitest';

import { existsSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import path from 'node:path';

/**
 * When Expo Router 58 tells a screen it has been removed (`removed`), on the
 * installed router's own core: lib/route-removal.ts and the reel's close
 * (components/media-zoom.tsx, components/apple-zoom.ios.tsx) are written
 * around it. Its documentation puts the event after the screen's effect
 * cleanups. On React Native the navigation container reports it from a layout
 * effect, so it comes between the screen's layout cleanups and its passive
 * ones, all in one commit. A router update that moves it fails here.
 */

// The router's core loads react-native, expo-constants and the like for things
// these renders never touch: stand-ins, for the load only.
const nativeStandIns: Record<string, unknown> = {
  'react-native': {
    Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
    StyleSheet: { create: <T,>(styles: T) => styles, flatten: (style: unknown) => style },
    View: ({ children }: { children?: React.ReactNode }) => children,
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
const originalLoad = moduleInternals._load;
const originalResolve = moduleInternals._resolveFilename;
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const originalDev = (globalThis as { __DEV__?: boolean }).__DEV__;
// Metro picks a module's iOS or native file over the plain one; Node does not.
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
// The router picks its layout effect when its module loads, where React Native says it runs.
Object.defineProperty(globalThis, 'navigator', { value: { product: 'ReactNative' }, configurable: true });
const requireFromMobile = createRequire(path.join(__dirname, '..', 'package.json'));
const core = 'expo-router/build/react-navigation/core';
const { BaseNavigationContainer } = requireFromMobile(`${core}/BaseNavigationContainer`);
const { createNavigationContainerRef } = requireFromMobile(`${core}/createNavigationContainerRef`);
const { useNavigation } = requireFromMobile(`${core}/useNavigation`);
const { useNavigationBuilder } = requireFromMobile(`${core}/useNavigationBuilder`);
const { Screen } = requireFromMobile(`${core}/Screen`);
const { StackRouter } = requireFromMobile('expo-router/build/react-navigation/routers/index.js');
const { RemovalPreventionProvider } = requireFromMobile('expo-router/build/global-state/removalPrevention');
const { RoutingQueueProvider } = requireFromMobile('expo-router/build/global-state/routingQueueContext');
moduleInternals._load = originalLoad;
moduleInternals._resolveFilename = originalResolve;
if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
else delete (globalThis as { navigator?: unknown }).navigator;
(globalThis as { __DEV__?: boolean }).__DEV__ = originalDev;

import { listenForRouteRemoval } from '@/lib/route-removal';

const log: string[] = [];

function Stack({ children }: { children: React.ReactNode }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, { children });
  return (
    <NavigationContent>
      {state.routes.map((route: { key: string }) => <React.Fragment key={route.key}>{descriptors[route.key].render()}</React.Fragment>)}
    </NavigationContent>
  );
}

function Reel() {
  const navigation = useNavigation();
  useEffect(() => listenForRouteRemoval(navigation, (action) => log.push(`removed:${action?.type}`)), [navigation]);
  useEffect(() => () => { log.push('passive cleanup'); }, []);
  useLayoutEffect(() => () => { log.push('layout cleanup'); }, []);
  return null;
}

function Home() {
  return null;
}

describe('Expo Router 58 telling a screen it has been removed', () => {
  it('does so on React Native between the screen\'s layout cleanups and its passive ones, in one commit', () => {
    const ref = createNavigationContainerRef();
    renderer.act(() => {
      renderer.create(
        <RoutingQueueProvider>
          <RemovalPreventionProvider>
            <BaseNavigationContainer
              ref={ref}
              initialState={{ stale: false, type: 'stack', key: 'stack-root', index: 0, routeKeySeq: 1, routeNames: ['home', 'reel'], routes: [{ key: 'home-1', name: 'home' }] }}
            >
              <Stack>
                <Screen name="home" component={Home} />
                <Screen name="reel" component={Reel} />
              </Stack>
            </BaseNavigationContainer>
          </RemovalPreventionProvider>
        </RoutingQueueProvider>,
      );
    });
    renderer.act(() => { ref.navigate('reel' as never); });
    log.length = 0;

    renderer.act(() => { ref.goBack(); });

    expect(log).toEqual(['layout cleanup', 'removed:GO_BACK', 'passive cleanup']);
  });
});

describe('listenForRouteRemoval', () => {
  function fakeNavigation() {
    const listeners = new Set<(event: { data: { action: { type: string } } }) => void>();
    return {
      listeners,
      addListener: (_type: 'removed', listener: (event: { data: { action: { type: string } } }) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      emit: (type: string) => listeners.forEach((listener) => listener({ data: { action: { type } } })),
    };
  }

  it('still hears a removal told after the cleanup that let it go, as Expo Router documents it, and nothing a microtask later', async () => {
    const navigation = fakeNavigation();
    const heard: (string | undefined)[] = [];
    const stop = listenForRouteRemoval(navigation, (action) => heard.push(action?.type));

    stop();
    navigation.emit('GO_BACK');
    expect(heard).toEqual(['GO_BACK']);

    await Promise.resolve();
    navigation.emit('POP');
    expect(heard).toEqual(['GO_BACK']);
    expect(navigation.listeners.size).toBe(0);
  });
});
