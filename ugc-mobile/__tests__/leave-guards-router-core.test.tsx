(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import React, { useEffect, useRef, useState } from 'react';
import renderer from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { routerCore } from './fixtures/router-core';

/**
 * Every screen guard against leaving (`usePreventRemove`) on Expo Router 58's own core. Its reducer
 * stops every action that would remove a guarded route, a re-dispatch of the same one included;
 * React Navigation 7 let a re-dispatch through, and the creator's guard, written for that, could
 * never leave (REVIEW-1039, finding 1; `create-tool-leave-guard.test.tsx` renders that route).
 *
 * The other three drop their guard with a flag and dispatch the stopped action again. Each runs
 * here in its screen's own shape, and the screen is pinned to that shape below, so a change to
 * either the screen or the router fails here. A new guard joins the census at the end with a case
 * of its own.
 */
const {
  BaseNavigationContainer,
  createNavigationContainerRef,
  createNavigatorFactory,
  RemovalPreventionProvider,
  RoutingQueueProvider,
  StackRouter,
  useNavigation,
  useNavigationBuilder,
  usePreventRemove,
} = routerCore();

function StackNavigator(props: { children: React.ReactNode }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, props);
  return (
    <NavigationContent>
      {state.routes.map((route) => <React.Fragment key={route.key}>{descriptors[route.key].render()}</React.Fragment>)}
    </NavigationContent>
  );
}
const RootStack = createNavigatorFactory(StackNavigator)();
const Home = () => null;
const SEEDED_STATE = {
  stale: false as const,
  type: 'stack',
  key: 'root-stack',
  index: 0,
  routeKeySeq: 1,
  routeNames: ['home', 'guarded'],
  routes: [{ key: 'home-1', name: 'home' }],
};

let tree: renderer.ReactTestRenderer | undefined;
afterEach(() => {
  renderer.act(() => tree?.unmount());
  tree = undefined;
});

function open(Guarded: () => null) {
  const navigation = createNavigationContainerRef<Record<string, object | undefined>>();
  renderer.act(() => {
    tree = renderer.create(
      <RoutingQueueProvider>
        <RemovalPreventionProvider>
          <BaseNavigationContainer ref={navigation} initialState={SEEDED_STATE}>
            <RootStack.Navigator>
              <RootStack.Screen name="home" component={Home} />
              <RootStack.Screen name="guarded" component={Guarded} />
            </RootStack.Navigator>
          </BaseNavigationContainer>
        </RemovalPreventionProvider>
      </RoutingQueueProvider>,
    );
  });
  renderer.act(() => navigation.navigate('guarded'));
  return {
    routes: () => navigation.getRootState().routes.map((route) => route.name),
    back: () => renderer.act(() => navigation.goBack()),
  };
}

async function settle() {
  for (let turn = 0; turn < 10; turn += 1) {
    await renderer.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/** The screen's question, answered by the test: each ask takes the next answer. */
function answers(...replies: boolean[]) {
  return vi.fn(async () => replies.shift() ?? false);
}

const source = (file: string) => readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\s+/g, ' ');

describe('leave guards on Expo Router 58', () => {
  it("edit profile's: Discard drops the guard, and the stopped action goes on the next tick", async () => {
    const discard = answers(false, true);
    function EditProfile() {
      const navigation = useNavigation();
      const [isLeaveAllowed, setIsLeaveAllowed] = useState(false);
      // components/edit-profile-screen.tsx, the guard, with its dialog's answer from `discard`.
      usePreventRemove(!isLeaveAllowed, ({ data }) => {
        void discard().then((yes) => {
          if (!yes) return;
          setIsLeaveAllowed(true);
          setTimeout(() => navigation.dispatch(data.action), 0);
        });
      });
      return null;
    }
    const screen = open(EditProfile);

    screen.back(); // Keep editing
    await settle();
    expect(screen.routes()).toEqual(['home', 'guarded']);
    screen.back(); // Discard
    await settle();
    expect(discard).toHaveBeenCalledTimes(2);
    expect(screen.routes()).toEqual(['home']);
  });

  it("the post composer's: a choice on the sheet settles, drops the guard, and the action goes on", async () => {
    const asked = vi.fn();
    function Composer() {
      const navigation = useNavigation();
      const [isNavigationAllowed, setIsNavigationAllowed] = useState(false);
      // app/post/new.tsx, the guard; the sheet's Save draft is taken at once.
      usePreventRemove(!isNavigationAllowed, ({ data }) => {
        asked();
        const leave = (settleChoice: () => Promise<unknown>) => {
          void settleChoice().finally(() => {
            setIsNavigationAllowed(true);
            setTimeout(() => navigation.dispatch(data.action), 0);
          });
        };
        leave(() => Promise.resolve());
      });
      return null;
    }
    const screen = open(Composer);

    screen.back();
    await settle();
    expect(asked).toHaveBeenCalledOnce();
    expect(screen.routes()).toEqual(['home']);
  });

  it("the payout form's: held while the request is out, gone once it is in", async () => {
    let finishRequest!: () => void;
    function Payout() {
      const navigation = useNavigation();
      const [submitting, setSubmitting] = useState(true);
      const [requested, setRequested] = useState(false);
      const leaving = useRef(false);
      // app/payout-request.tsx: the guard, and the way out once the request is in.
      usePreventRemove(submitting, ({ data }) => {
        if (leaving.current) navigation.dispatch(data.action);
      });
      useEffect(() => {
        finishRequest = () => {
          setSubmitting(false);
          setRequested(true);
        };
      }, []);
      useEffect(() => {
        if (!requested) return;
        leaving.current = true;
        // `leaveWithdraw`: `router.back()`.
        const timer = setTimeout(() => navigation.goBack(), 0);
        return () => clearTimeout(timer);
      }, [requested, navigation]);
      return null;
    }
    const screen = open(Payout);

    screen.back();
    await settle();
    expect(screen.routes()).toEqual(['home', 'guarded']);
    await renderer.act(async () => finishRequest());
    await settle();
    expect(screen.routes()).toEqual(['home']);
  });

  it('pins each screen to the shape run above', () => {
    const editProfile = source('components/edit-profile-screen.tsx');
    expect(editProfile).toContain('usePreventRemove(hasProfileChanges && !isLeaveAllowed && !isSaving, ({ data }) => {');
    expect(editProfile).toContain('if (!discard) return; setIsLeaveAllowed(true);');
    expect(editProfile).toContain('setTimeout(() => navigation.dispatch(data.action), 0); }); });');

    const composer = source('app/post/new.tsx');
    expect(composer).toContain('const preventLeaveWithUnsavedChanges = hasUnsavedChanges && !isNavigationAllowed;');
    expect(composer).toContain('usePreventRemove(preventLeaveWithUnsavedChanges, ({ data }) => {');
    expect(composer).toContain('void settle().finally(() => { setIsNavigationAllowed(true); setTimeout(() => navigation.dispatch(data.action), 0); });');

    const payout = source('app/payout-request.tsx');
    expect(payout).toContain('usePreventRemove(submitting, ({ data }) => { if (leaving.current) navigation.dispatch(data.action); });');
    expect(payout).toContain('setSubmitting(false); setRequested(true);');
    expect(payout).toContain('leaving.current = true;');
    expect(payout).toContain('const timer = setTimeout(leaveWithdraw, 0);');

    const creator = source('app/create/[tool].tsx');
    expect(creator).toContain('usePreventRemove(dirty && !leaving, ({ repeat }) => {');
    expect(creator).toContain('if (!leave) return; setLeaving(true); repeat();');
  });

  it('knows every guard in the app', () => {
    const root = path.join(__dirname, '..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name)) files.push(path.relative(root, full));
      }
    };
    for (const dir of ['app', 'components', 'lib']) walk(path.join(root, dir));
    const guarded = files.filter((file) => /\busePreventRemove\(/.test(readFileSync(path.join(root, file), 'utf8'))).sort();
    expect(guarded).toEqual([
      'app/create/[tool].tsx',
      'app/payout-request.tsx',
      'app/post/new.tsx',
      'components/edit-profile-screen.tsx',
    ]);
  });
});
