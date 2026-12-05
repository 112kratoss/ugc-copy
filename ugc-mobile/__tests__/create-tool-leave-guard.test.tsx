(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routerCore } from './fixtures/router-core';

/**
 * The creator route's leave guard on Expo Router 58's own core (`fixtures/router-core.ts`): its
 * `usePreventRemove`, and its reducer, which stops every action that would remove a guarded route,
 * a re-dispatched one included (`useNavigationTreeReducer.js`; only `ROUTE_NAMES_CHANGED` passes).
 * React Navigation 7 let a re-dispatch of the same action through; Router 58 gives the guard
 * `repeat()` instead. A guard that saved and then dispatched `data.action` again was stopped again,
 * saved again, and never left (REVIEW-1039, finding 1).
 */
vi.mock('@/lib/navigation-hooks', async () => {
  const { routerCore: core } = await import('./fixtures/router-core');
  const { useNavigation, usePreventRemove, useRoute } = core();
  return { useNavigation, usePreventRemove, useRoute };
});

type Container = { goBack(): void; canGoBack(): boolean; dispatch(action: object): void };
const app = vi.hoisted(() => ({ container: null as Container | null, replacedWith: [] as string[] }));

// expo-router's `router` sends its actions to the root navigator: here, to the container this test
// mounts. A replace lands on the stack's `elsewhere` screen, whatever its link.
vi.mock('expo-router', async () => {
  const { routerCore: core } = await import('./fixtures/router-core');
  const { StackActions } = core();
  return {
    router: {
      back: () => app.container!.goBack(),
      canGoBack: () => app.container!.canGoBack(),
      replace: (href: string) => {
        app.replacedWith.push(href);
        app.container!.dispatch(StackActions.replace('elsewhere'));
      },
    },
    Stack: { Screen: () => null },
  };
});

type CreatorProps = {
  registerBeforeClose: (guard: (() => Promise<boolean>) | null) => void;
  onDirtyChange: (dirty: boolean) => void;
  onClose: () => void;
};
const creator = vi.hoisted(() => ({ props: null as CreatorProps | null }));
vi.mock('@/components/media-creation-screen', () => ({
  MediaCreationScreen: (props: CreatorProps) => {
    creator.props = props;
    return null;
  },
}));
vi.mock('@/components/content-policy-gate', () => ({ ContentPolicyGate: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/ai-data-consent-on-open', () => ({ AiDataConsentOnOpen: () => null }));
vi.mock('@/components/ui', () => ({
  Screen: ({ children }: { children: React.ReactNode }) => children,
  SectionTitle: () => null,
  PrimaryButton: () => null,
  SecondaryButton: () => null,
}));

import CreateToolScreen from '../app/create/[tool]';
import { useLeaveGuard } from '../lib/leave-guard';
import { buildImmersiveShowcaseItems } from '../lib/immersive-preview-view-model';
import { launchShowcaseRemix } from '../lib/remix-start';
import type { ShowcaseFeedItem } from '../lib/types';

const {
  BaseNavigationContainer,
  createNavigationContainerRef,
  createNavigatorFactory,
  RemovalPreventionProvider,
  RoutingQueueProvider,
  StackActions,
  StackRouter,
  useNavigationBuilder,
} = routerCore();

// A stack that keeps every screen mounted, as the app's native stack keeps the ones under the top.
function StackNavigator(props: { children: React.ReactNode; initialRouteName?: string }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, props);
  return (
    <NavigationContent>
      {state.routes.map((route) => <React.Fragment key={route.key}>{descriptors[route.key].render()}</React.Fragment>)}
    </NavigationContent>
  );
}
const RootStack = createNavigatorFactory(StackNavigator)();
const Home = () => null;
const Elsewhere = () => null;

/**
 * A screen over the creator with a draft of its own, as the composer the creator pushes has, on the
 * app's one guard (`lib/leave-guard.ts`): asked, it waits for the test's answer.
 */
const above = { asked: 0, keepEditing: null as (() => void) | null, discard: null as (() => void) | null };
function GuardedAbove() {
  useLeaveGuard(true, () => new Promise<boolean>((answer) => {
    above.asked += 1;
    above.keepEditing = () => answer(false);
    above.discard = () => answer(true);
  }));
  return null;
}

// Expo Router 58 seeds every mounted navigator's state before it draws them.
const SEEDED_STATE = {
  stale: false as const,
  type: 'stack',
  key: 'root-stack',
  index: 0,
  routeKeySeq: 1,
  routeNames: ['home', 'create/[tool]', 'elsewhere', 'above'],
  routes: [{ key: 'home-1', name: 'home' }],
};

let tree: renderer.ReactTestRenderer | undefined;

/** Home, with the creator pushed over it on `params`. */
function openCreator(params: Record<string, string>) {
  const navigation = createNavigationContainerRef<Record<string, object | undefined>>();
  app.container = navigation as unknown as Container;
  renderer.act(() => {
    tree = renderer.create(
      <RoutingQueueProvider>
        <RemovalPreventionProvider>
          <BaseNavigationContainer ref={navigation} initialState={SEEDED_STATE}>
            <RootStack.Navigator>
              <RootStack.Screen name="home" component={Home} />
              <RootStack.Screen name="create/[tool]" component={CreateToolScreen} />
              <RootStack.Screen name="elsewhere" component={Elsewhere} />
              <RootStack.Screen name="above" component={GuardedAbove} />
            </RootStack.Navigator>
          </BaseNavigationContainer>
        </RemovalPreventionProvider>
      </RoutingQueueProvider>,
    );
  });
  renderer.act(() => navigation.navigate('create/[tool]', params));
  return {
    routes: () => navigation.getRootState().routes.map((route) => route.name),
    back: () => navigation.goBack(),
    open: (name: string) => navigation.navigate(name),
    dispatch: (action: object) => navigation.dispatch(action as Parameters<typeof navigation.dispatch>[0]),
  };
}

/** Something typed: the creator says it has an edit to lose, and hands the route its save. */
function edit(save: () => Promise<boolean>) {
  renderer.act(() => {
    creator.props!.registerBeforeClose(save);
    creator.props!.onDirtyChange(true);
  });
}

/** Lets the guard's save answer and whatever it dispatches run, in as many turns as it takes. */
async function settle() {
  for (let turn = 0; turn < 10; turn += 1) {
    await renderer.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/** A save that saves once. Asked again, it keeps the creator, so a guard that loops stops here. */
function saveOnce() {
  let saved = false;
  return vi.fn(async () => {
    if (saved) return false;
    saved = true;
    return true;
  });
}

const STALE_PREVENTION = '`repeat` or `disablePrevention` from `usePreventRemove` was called';

describe('the creator route leaves after one save, on Expo Router 58', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    creator.props = null;
    app.replacedWith = [];
    above.asked = 0;
    above.keepEditing = null;
    above.discard = null;
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    // Router 58 warns when the guard is let go while the screen still says it is guarded.
    expect(warn.mock.calls.filter(([message]: unknown[]) => String(message).includes(STALE_PREVENTION))).toEqual([]);
    warn.mockRestore();
    renderer.act(() => tree?.unmount());
    tree = undefined;
  });

  it('closes an edited creator on one Back, after one save', async () => {
    const creatorRoute = openCreator({ tool: 'image' });
    const save = saveOnce();
    edit(save);

    renderer.act(() => creatorRoute.back());
    await settle();

    expect(save).toHaveBeenCalledOnce();
    expect(creatorRoute.routes()).toEqual(['home']);
  });

  it('closes an edited creator on ✕, after one save', async () => {
    const creatorRoute = openCreator({ tool: 'video' });
    const save = saveOnce();
    edit(save);

    // ✕ asks the route to close (`closeCreateRoute`: `router.back()`), and the guard holds it.
    renderer.act(() => creator.props!.onClose());
    await settle();

    expect(save).toHaveBeenCalledOnce();
    expect(creatorRoute.routes()).toEqual(['home']);
  });

  it('keeps the creator when the save is refused, and asks again on the next Back', async () => {
    const creatorRoute = openCreator({ tool: 'image' });
    // "Could not save your draft": Keep editing, then Close without saving.
    const answers = [false, true];
    const save = vi.fn(async () => answers.shift() ?? false);
    edit(save);

    renderer.act(() => creatorRoute.back());
    await settle();
    expect(save).toHaveBeenCalledOnce();
    expect(creatorRoute.routes()).toEqual(['home', 'create/[tool]']);

    renderer.act(() => creatorRoute.back());
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
    expect(creatorRoute.routes()).toEqual(['home']);
  });

  it('closes an untouched creator at once, with nothing to save', async () => {
    const creatorRoute = openCreator({ tool: 'image' });
    const save = vi.fn(async () => true);
    renderer.act(() => creator.props!.registerBeforeClose(save));

    renderer.act(() => creatorRoute.back());
    await settle();

    expect(save).not.toHaveBeenCalled();
    expect(creatorRoute.routes()).toEqual(['home']);
  });

  // The route replaces itself when a Remix tap's start answers with another link (`land`). In the
  // app that answer comes while the start is held, and a creator whose start is held never says it
  // is dirty (`media-creation-screen.tsx`, the draft effect), so the guard is off then. The guard's
  // rule is the same for a replace as for Back all the same: one save, then the action it stopped.
  it("follows a remix answer's replace past the guard, after one save", async () => {
    const navigate = vi.fn();
    const [item] = buildImmersiveShowcaseItems('showcase-feed', [{
      id: 'post-1', generationId: 'gen-1', title: 'Night run', prompt: 'A night run', body: '', mediaUrl: null, mediaKind: 'video', mediaItems: [],
      category: 'video', postFormat: 'media', model: 'seedance-2', saveCount: 0, remixCount: 0, commentCount: 0,
      createdAt: '2026-11-01T09:00:00.000Z', creator: { id: 'creator-1', username: 'ana', name: 'Ana', avatar: null }, asset: null, canRemix: true,
    } as unknown as ShowcaseFeedItem]);
    const launch = launchShowcaseRemix({ api: { getRemixSourceBundle: vi.fn(() => new Promise<never>(() => undefined)) }, item, navigate });
    const href = navigate.mock.calls[0][0] as string;
    const creatorRoute = openCreator({
      tool: href.split('?', 1)[0].split('/').pop()!,
      ...Object.fromEntries(new URLSearchParams(href.split('?')[1] ?? '')),
    });
    const save = saveOnce();
    edit(save);

    await renderer.act(async () => launch.land('/create/video?prompt=Another%20start'));
    await settle();

    expect(app.replacedWith).toEqual(['/create/video?prompt=Another%20start']);
    expect(save).toHaveBeenCalledOnce();
    expect(creatorRoute.routes()).toEqual(['home', 'elsewhere']);
  });

  // One action can remove the creator and a guarded screen over it: on a wide Android window the
  // rail stands beside the profile editor the composer pushes, and a tab press pops the editor, the
  // composer and the creator at once (`goToTab` in `components/pushed-screen-shell.tsx`, a pop to
  // the tabs). Router 58 stops it at every guard it meets; the shared guard asks them from the
  // top, each once (REVIEW-1039-DELTA, note 4; `leave-guards-stacked-pop.test.tsx`).
  it('is not asked when the screen over it keeps the press, and saves on its own Back later', async () => {
    const creatorRoute = openCreator({ tool: 'image' });
    const save = vi.fn(async () => true);
    edit(save);
    renderer.act(() => creatorRoute.open('above'));

    renderer.act(() => creatorRoute.dispatch(StackActions.popTo('home')));
    await settle();
    expect(above.asked).toBe(1);
    expect(save).not.toHaveBeenCalled();

    // Keep editing there: nothing goes, nothing is saved.
    renderer.act(() => above.keepEditing!());
    await settle();
    expect(save).not.toHaveBeenCalled();
    expect(creatorRoute.routes()).toEqual(['home', 'create/[tool]', 'above']);

    // Later that screen's own Back, Discard: the creator is in front again.
    renderer.act(() => creatorRoute.back());
    await settle();
    renderer.act(() => above.discard!());
    await settle();
    expect(creatorRoute.routes()).toEqual(['home', 'create/[tool]']);

    // Its own Back saves, once, before it leaves.
    renderer.act(() => creatorRoute.back());
    await settle();
    expect(save).toHaveBeenCalledOnce();
    expect(creatorRoute.routes()).toEqual(['home']);
  });

  // The other answer to the same press: Discard there, then the creator saves, and both go together.
  it("leaves with the other screen's Discard, after one save", async () => {
    const creatorRoute = openCreator({ tool: 'image' });
    const save = vi.fn(async () => true);
    edit(save);
    renderer.act(() => creatorRoute.open('above'));

    renderer.act(() => creatorRoute.dispatch(StackActions.popTo('home')));
    await settle();
    renderer.act(() => above.discard!());
    await settle();
    expect(above.asked).toBe(1);
    expect(save).toHaveBeenCalledOnce();
    expect(creatorRoute.routes()).toEqual(['home']);
  });

  // The creator's save fails with the other screen agreed: neither goes, and both still guard.
  it('keeps both when its save is refused after the other screen agreed', async () => {
    const creatorRoute = openCreator({ tool: 'image' });
    const answers = [false, true];
    const save = vi.fn(async () => answers.shift() ?? false);
    edit(save);
    renderer.act(() => creatorRoute.open('above'));

    renderer.act(() => creatorRoute.dispatch(StackActions.popTo('home')));
    await settle();
    renderer.act(() => above.discard!());
    await settle();
    expect(save).toHaveBeenCalledOnce();
    expect(creatorRoute.routes()).toEqual(['home', 'create/[tool]', 'above']);

    // The same press again: asked once more each, and this time all go.
    renderer.act(() => creatorRoute.dispatch(StackActions.popTo('home')));
    await settle();
    renderer.act(() => above.discard!());
    await settle();
    expect(above.asked).toBe(2);
    expect(save).toHaveBeenCalledTimes(2);
    expect(creatorRoute.routes()).toEqual(['home']);
  });
});
