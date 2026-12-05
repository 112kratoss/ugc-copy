(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { createRequire } from 'node:module';
import path from 'node:path';

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routerCore } from './fixtures/router-core';

/**
 * One action that removes several guarded screens at once, on Expo Router 58's own core
 * (`fixtures/router-core.ts`). On a wide Android window the rail stands beside the profile editor,
 * which the composer pushes over the creator: a tab press there is one `dismissTo` that pops all
 * three, and the router stops it and sends `removePrevented` to every guard it meets
 * (REVIEW-1039-DELTA, note 4 and follow-up 1).
 *
 * The creator is the real route (`app/create/[tool].tsx`, its creator screen a stand-in, as in
 * `create-tool-leave-guard.test.tsx`). The composer and the editor run in their screens' shapes on
 * the app's one guard (`lib/leave-guard.ts`), pinned to the screens by
 * `leave-guards-router-core.test.tsx`. Each question a guard puts to the
 * person is answered here from a list per screen; an empty list is Keep editing.
 */
vi.mock('@/lib/navigation-hooks', async () => {
  const { routerCore: core } = await import('./fixtures/router-core');
  const { useNavigation, usePreventRemove, useRoute } = core();
  return { useNavigation, usePreventRemove, useRoute };
});

type Container = { goBack(): void; canGoBack(): boolean; dispatch(action: object): void };
const app = vi.hoisted(() => ({ container: null as Container | null }));
vi.mock('expo-router', () => ({
  router: {
    back: () => app.container!.goBack(),
    canGoBack: () => app.container!.canGoBack(),
    replace: () => undefined,
  },
  Stack: { Screen: () => null },
}));

type CreatorProps = {
  registerBeforeClose: (guard: (() => Promise<boolean>) | null) => void;
  onDirtyChange: (dirty: boolean) => void;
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
import { useLeaveGuard, type LeaveAnswer } from '../lib/leave-guard';

const {
  BaseNavigationContainer,
  createNavigationContainerRef,
  createNavigatorFactory,
  RemovalPreventionProvider,
  RoutingQueueProvider,
  StackActions,
  StackRouter,
  useNavigation,
  useNavigationBuilder,
} = routerCore();

// A stack that keeps every screen mounted, as the app's native stack keeps the ones under the top.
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

/** What the person answers, per screen, in order. An empty list is Keep editing. */
type Choice = 'keep' | 'discard' | 'save';
const person = {
  answers: {} as Record<string, Choice[]>,
  asked: {} as Record<string, number>,
  /** A question whose answer a case gives later: the next one put to that screen waits on it. */
  held: {} as Record<string, Promise<Choice>>,
};
function ask(screen: string): Promise<Choice> {
  person.asked[screen] = (person.asked[screen] ?? 0) + 1;
  const held = person.held[screen];
  if (held) {
    delete person.held[screen];
    return held;
  }
  return Promise.resolve(person.answers[screen]?.shift() ?? 'keep');
}
/** The next question put to `screen` waits until the case answers it. */
function hold(screen: string) {
  let give!: (choice: Choice) => void;
  person.held[screen] = new Promise<Choice>((resolve) => { give = resolve; });
  return (choice: Choice) => renderer.act(async () => give(choice));
}
/** A promise the case settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function answer(screen: string, ...choices: Choice[]) {
  person.answers[screen] = [...(person.answers[screen] ?? []), ...choices];
}
const asked = (screen: string) => person.asked[screen] ?? 0;
/** The press is over: an answer no question took is not carried to the next one. */
function forgetUnusedAnswers() {
  person.answers = {};
}

/**
 * What the composer's sheet settles before it lets go: Discard rewrites the stored draft. A case
 * can hold the next write (`hold`) or make it fail (`fail`).
 */
const composerStore = {
  writes: [] as string[],
  hold: null as Promise<void> | null,
  fail: null as Error | null,
};
/** The composer's publish: the post is made, so nothing is left to keep. */
const composerPublish = { publish: null as (() => void) | null };

// app/post/new.tsx, the guard: the sheet's Discard and Save draft each answer with the write of the
// stored draft, which runs only if the screen goes; Cancel keeps it.
function Composer() {
  const navigation = useNavigation();
  const [isNavigationAllowed, setIsNavigationAllowed] = React.useState(false);
  const hasUnsavedChanges = true;
  composerPublish.publish = () => {
    setIsNavigationAllowed(true);
    setTimeout(() => navigation.goBack(), 0);
  };
  const preventLeaveWithUnsavedChanges = hasUnsavedChanges && !isNavigationAllowed;
  useLeaveGuard(preventLeaveWithUnsavedChanges, () => ask('composer').then((choice): LeaveAnswer => (
    choice === 'keep' ? false : {
      settle: async () => {
        composerStore.writes.push(choice);
        const held = composerStore.hold;
        composerStore.hold = null;
        if (held) await held;
        const failure = composerStore.fail;
        composerStore.fail = null;
        if (failure) throw failure;
      },
    }
  )));
  return null;
}

// components/edit-profile-screen.tsx, the guard: the dialog's Discard is the answer.
function EditProfile() {
  const [isLeaveAllowed] = React.useState(false);
  const hasProfileChanges = true;
  const isSaving = false;
  useLeaveGuard(hasProfileChanges && !isLeaveAllowed && !isSaving, () => ask('editor').then((choice) => choice === 'discard'));
  return null;
}

/**
 * Two plain guarded screens for the guard's own rule: `lower` holds no work when the press comes
 * and takes some on while `upper`'s question is open, so the action `upper` agreed to is stopped
 * again, below it.
 */
const lower = { arm: null as (() => void) | null, disarm: null as (() => void) | null };
/** The next question put to `upper`, when a case wants to hold its answer. */
const upperAsk = { next: null as (() => Promise<Choice>) | null, renders: 0 };
function Upper() {
  upperAsk.renders += 1;
  useLeaveGuard(true, () => {
    const held = upperAsk.next;
    upperAsk.next = null;
    return (held ? held() : ask('upper')).then((choice) => choice === 'discard');
  });
  return null;
}
function Lower() {
  const [guarding, setGuarding] = React.useState(false);
  lower.arm = () => setGuarding(true);
  lower.disarm = () => setGuarding(false);
  useLeaveGuard(guarding, () => ask('lower').then((choice) => choice === 'discard'));
  return null;
}

const SEEDED_STATE = {
  stale: false as const,
  type: 'stack',
  key: 'root-stack',
  index: 0,
  routeKeySeq: 1,
  routeNames: ['(tabs)', 'create/[tool]', 'post/new', 'edit-profile', 'lower', 'upper', 'plain'],
  routes: [{ key: 'tabs-1', name: '(tabs)' }],
};

let tree: renderer.ReactTestRenderer | undefined;

function mount() {
  const navigation = createNavigationContainerRef<Record<string, object | undefined>>();
  app.container = navigation as unknown as Container;
  renderer.act(() => {
    tree = renderer.create(
      <RoutingQueueProvider>
        <RemovalPreventionProvider>
          <BaseNavigationContainer ref={navigation} initialState={SEEDED_STATE}>
            <RootStack.Navigator>
              <RootStack.Screen name="(tabs)" component={Home} />
              <RootStack.Screen name="create/[tool]" component={CreateToolScreen} />
              <RootStack.Screen name="post/new" component={Composer} />
              <RootStack.Screen name="edit-profile" component={EditProfile} />
              <RootStack.Screen name="lower" component={Lower} />
              <RootStack.Screen name="upper" component={Upper} />
              <RootStack.Screen name="plain" component={Home} />
            </RootStack.Navigator>
          </BaseNavigationContainer>
        </RemovalPreventionProvider>
      </RoutingQueueProvider>,
    );
  });
  return {
    routes: () => navigation.getRootState().routes.map((route) => route.name),
    open: (name: string, params?: object) => renderer.act(() => navigation.navigate(name, params)),
    back: () => renderer.act(() => navigation.goBack()),
    /** A tab pressed on the rail: `router.dismissTo` of a tab, a pop to the tabs. */
    railPress: () => renderer.act(() => navigation.dispatch(StackActions.popTo('(tabs)'))),
  };
}

/** The creator, edited (its save answers `save`), then Post, then Edit profile from the composer. */
function railFlow(save: () => Promise<boolean> = vi.fn(async () => true)) {
  const app1 = mount();
  app1.open('create/[tool]', { tool: 'image' });
  renderer.act(() => {
    creator.props!.registerBeforeClose(save);
    creator.props!.onDirtyChange(true);
  });
  app1.open('post/new');
  app1.open('edit-profile');
  expect(app1.routes()).toEqual(['(tabs)', 'create/[tool]', 'post/new', 'edit-profile']);
  return app1;
}

async function settle() {
  for (let turn = 0; turn < 12; turn += 1) {
    await renderer.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const STALE_PREVENTION = '`repeat` or `disablePrevention` from `usePreventRemove` was called';

describe('stacked guarded screens, one action, on Expo Router 58', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    creator.props = null;
    person.answers = {};
    person.asked = {};
    person.held = {};
    composerStore.writes = [];
    composerStore.hold = null;
    composerStore.fail = null;
    composerPublish.publish = null;
    upperAsk.next = null;
    upperAsk.renders = 0;
    lower.arm = null;
    lower.disarm = null;
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    expect(warn.mock.calls.filter(([message]: unknown[]) => String(message).includes(STALE_PREVENTION))).toEqual([]);
    warn.mockRestore();
    renderer.act(() => tree?.unmount());
    tree = undefined;
  });

  describe('a rail press beside the profile editor, over the composer, over the creator', () => {
    it('(a) Discard on the composer, Keep editing on the editor: all stay, and the composer still asks', async () => {
      const save = vi.fn(async () => true);
      const app1 = railFlow(save);
      answer('composer', 'discard');
      answer('editor', 'keep');

      app1.railPress();
      await settle();
      expect(app1.routes()).toEqual(['(tabs)', 'create/[tool]', 'post/new', 'edit-profile']);
      // (c) One question per guard for one press.
      expect(asked('editor')).toBe(1);
      // Asked from the top: the editor's Keep editing ends the press before the composer is asked.
      expect(asked('composer')).toBe(0);
      // Nothing is thrown away while the composer stays.
      expect(composerStore.writes).toEqual([]);
      forgetUnusedAnswers();

      // The editor's own Back, Discard there: the composer is in front again.
      answer('editor', 'discard');
      app1.back();
      await settle();
      expect(app1.routes()).toEqual(['(tabs)', 'create/[tool]', 'post/new']);

      // The composer's Back asks again; Keep editing keeps it.
      const before = asked('composer');
      app1.back();
      await settle();
      expect(asked('composer')).toBe(before + 1);
      expect(app1.routes()).toEqual(['(tabs)', 'create/[tool]', 'post/new']);
    });

    it('(b) Discard on the editor, Keep editing on the composer: the editor stays and still asks', async () => {
      const app1 = railFlow();
      answer('editor', 'discard');
      answer('composer', 'keep');

      app1.railPress();
      await settle();
      expect(app1.routes()).toEqual(['(tabs)', 'create/[tool]', 'post/new', 'edit-profile']);
      expect(asked('editor')).toBe(1);
      expect(asked('composer')).toBe(1);

      // The editor is still in front with the person's edits: its next Back asks again.
      app1.back();
      await settle();
      expect(asked('editor')).toBe(2);
      expect(app1.routes()).toEqual(['(tabs)', 'create/[tool]', 'post/new', 'edit-profile']);
    });

    it('(c) Discard on both: one question each, one save, and all three go', async () => {
      const save = vi.fn(async () => true);
      const app1 = railFlow(save);
      answer('editor', 'discard');
      answer('composer', 'discard');

      app1.railPress();
      await settle();
      expect(asked('editor')).toBe(1);
      expect(asked('composer')).toBe(1);
      expect(save).toHaveBeenCalledOnce();
      expect(composerStore.writes).toEqual(['discard']);
      expect(app1.routes()).toEqual(['(tabs)']);
    });

    it('(c) the creator cannot save: every screen stays, each still guarded', async () => {
      const save = vi.fn(async () => false);
      const app1 = railFlow(save);
      answer('editor', 'discard');
      answer('composer', 'save');

      app1.railPress();
      await settle();
      expect(app1.routes()).toEqual(['(tabs)', 'create/[tool]', 'post/new', 'edit-profile']);
      expect(asked('editor')).toBe(1);
      expect(asked('composer')).toBe(1);
      expect(save).toHaveBeenCalledOnce();

      app1.back();
      await settle();
      expect(asked('editor')).toBe(2);
      expect(app1.routes()).toEqual(['(tabs)', 'create/[tool]', 'post/new', 'edit-profile']);
    });
  });

  // (d) A phone has no rail: each guard meets its own Back alone, as it always has.
  describe('one guarded screen at a time, as on a phone', () => {
    it('the composer: Back, Discard, leaves once', async () => {
      const app1 = mount();
      app1.open('post/new');
      answer('composer', 'discard');
      app1.back();
      await settle();
      expect(asked('composer')).toBe(1);
      expect(composerStore.writes).toEqual(['discard']);
      expect(app1.routes()).toEqual(['(tabs)']);
    });

    it('the composer: Back, Keep editing, stays and asks on the next Back', async () => {
      const app1 = mount();
      app1.open('post/new');
      app1.back();
      await settle();
      expect(app1.routes()).toEqual(['(tabs)', 'post/new']);
      answer('composer', 'save');
      app1.back();
      await settle();
      expect(asked('composer')).toBe(2);
      expect(composerStore.writes).toEqual(['save']);
      expect(app1.routes()).toEqual(['(tabs)']);
    });

    it('the composer: a publish leaves without asking', async () => {
      const app1 = mount();
      app1.open('post/new');
      renderer.act(() => composerPublish.publish!());
      await settle();
      expect(asked('composer')).toBe(0);
      expect(app1.routes()).toEqual(['(tabs)']);
    });

    it('the editor: Back, Discard, leaves once', async () => {
      const app1 = mount();
      app1.open('edit-profile');
      answer('editor', 'discard');
      app1.back();
      await settle();
      expect(asked('editor')).toBe(1);
      expect(app1.routes()).toEqual(['(tabs)']);
    });

    it('the editor: Back, Keep editing, stays and asks on the next Back', async () => {
      const app1 = mount();
      app1.open('edit-profile');
      app1.back();
      await settle();
      expect(app1.routes()).toEqual(['(tabs)', 'edit-profile']);
      app1.back();
      await settle();
      expect(asked('editor')).toBe(2);
      expect(app1.routes()).toEqual(['(tabs)', 'edit-profile']);
    });
  });

  // REVIEW-1041, finding 1: a screen that held no work at the press takes some on while the
  // question is open, so the action every asked screen agreed to is stopped again, by it alone.
  describe('a guard that arms while the question is open', () => {
    it('is asked alone; when it agrees, all go, and nobody is asked or saved twice', async () => {
      const save = vi.fn(async () => true);
      const app1 = mount();
      app1.open('create/[tool]', { tool: 'image' });
      renderer.act(() => {
        creator.props!.registerBeforeClose(save);
        creator.props!.onDirtyChange(true);
      });
      app1.open('post/new');
      app1.open('lower');
      const answerComposer = hold('composer');

      app1.railPress();
      await settle();
      expect(asked('composer')).toBe(1);
      // The top screen takes on work while the composer's sheet is up (the editor's save fails).
      renderer.act(() => lower.arm!());
      answer('lower', 'discard');
      await answerComposer('discard');
      await settle();

      expect(asked('lower')).toBe(1);
      expect(asked('composer')).toBe(1);
      expect(save).toHaveBeenCalledOnce();
      expect(composerStore.writes).toEqual(['discard']);
      expect(app1.routes()).toEqual(['(tabs)']);
    });
  });

  // REVIEW-1041, finding 2: a second action while a screen's answer is still on its way.
  describe('a second Back before the first is answered', () => {
    it("the creator: Back twice during its draft save leaves once the save is in, saving once", async () => {
      // The creator's `prepareClose` (components/media-creation-screen.tsx) refuses a second
      // close while one is running.
      const saved = deferred<boolean>();
      let closing = false;
      const save = vi.fn(async () => {
        if (closing) return false;
        closing = true;
        try {
          return await saved.promise;
        } finally {
          closing = false;
        }
      });
      const app1 = mount();
      app1.open('create/[tool]', { tool: 'image' });
      renderer.act(() => {
        creator.props!.registerBeforeClose(save);
        creator.props!.onDirtyChange(true);
      });

      app1.back();
      await settle();
      app1.back();
      await settle();
      await renderer.act(async () => saved.resolve(true));
      await settle();

      expect(save).toHaveBeenCalledOnce();
      expect(app1.routes()).toEqual(['(tabs)']);
    });

    it("the composer: Back during its draft write leaves once the write is in, asking once", async () => {
      const app1 = mount();
      app1.open('post/new');
      const written = deferred<void>();
      composerStore.hold = written.promise;
      answer('composer', 'discard');

      app1.back();
      await settle();
      expect(composerStore.writes).toEqual(['discard']);
      app1.back();
      await settle();
      await renderer.act(async () => written.resolve());
      await settle();

      expect(asked('composer')).toBe(1);
      expect(composerStore.writes).toEqual(['discard']);
      expect(app1.routes()).toEqual(['(tabs)']);
    });
  });

  // REVIEW-1041, finding 3: the agreed action takes away some other screen, not this one.
  describe('a screen opened over a guarded one while its question is up', () => {
    it('the editor: Discard pops the newer screen, and the editor still asks on its next Back', async () => {
      const app1 = mount();
      app1.open('edit-profile');
      const answerEditor = hold('editor');
      app1.back();
      await settle();
      // A notification opens a post while "Discard your changes?" is up.
      app1.open('plain');
      await answerEditor('discard');
      await settle();
      expect(app1.routes()).toEqual(['(tabs)', 'edit-profile']);

      app1.back();
      await settle();
      expect(asked('editor')).toBe(2);
      expect(app1.routes()).toEqual(['(tabs)', 'edit-profile']);
    });

    it("the creator: its save lets go, a newer screen is popped instead, and the creator still asks", async () => {
      const saved = deferred<boolean>();
      const save = vi.fn().mockReturnValueOnce(saved.promise).mockResolvedValue(false);
      const app1 = mount();
      app1.open('create/[tool]', { tool: 'image' });
      renderer.act(() => {
        creator.props!.registerBeforeClose(save);
        creator.props!.onDirtyChange(true);
      });
      app1.back();
      await settle();
      app1.open('plain');
      await renderer.act(async () => saved.resolve(true));
      await settle();
      expect(app1.routes()).toEqual(['(tabs)', 'create/[tool]']);

      app1.back();
      await settle();
      expect(save).toHaveBeenCalledTimes(2);
      expect(app1.routes()).toEqual(['(tabs)', 'create/[tool]']);
    });
  });

  // REVIEW-1041, N1: in the router's transition mode a queued action is reduced in a later render
  // than the release, after the guard is back. The re-send goes to the reducer in the release's own
  // batch (`dispatchSync`), so the mode cannot matter. The app does not set a mode today.
  describe("in the router's transition mode", () => {
    it('a guarded screen whose question agrees leaves, in a bounded number of renders', async () => {
      // The router module the core above was loaded with (`fixtures/router-core.ts`).
      const load = createRequire(path.join(__dirname, '..', 'package.json'));
      const { router } = load('expo-router/build/global-state/router') as {
        router: { setTransitionMode(mode: 'always' | 'preload-only'): void };
      };
      router.setTransitionMode('always');
      try {
        const app1 = mount();
        app1.open('upper');
        await settle();
        expect(app1.routes()).toEqual(['(tabs)', 'upper']);
        answer('upper', 'discard');
        const before = upperAsk.renders;

        app1.back();
        // On a spin the twelve turns of `settle` take seconds; the race keeps the case short.
        await Promise.race([settle(), new Promise((resolve) => setTimeout(resolve, 1500))]);

        expect(asked('upper')).toBe(1);
        expect(app1.routes()).toEqual(['(tabs)']);
        expect(upperAsk.renders - before).toBeLessThan(20);
      } finally {
        // A screen that cannot leave renders without end: stop it here, so a failure stays here.
        renderer.act(() => tree?.unmount());
        tree = undefined;
        router.setTransitionMode('preload-only');
      }
    }, 10_000);
  });

  // REVIEW-1041, finding 4: the cases its probes ran that no test held.
  describe('failures and departures while asked', () => {
    it("a draft write that fails still lets the composer go, and the error reaches the app's reporting", async () => {
      const seen: unknown[] = [];
      const vitestListeners = process.listeners('unhandledRejection');
      process.removeAllListeners('unhandledRejection');
      process.on('unhandledRejection', (error) => { seen.push(error); });
      try {
        const app1 = mount();
        app1.open('post/new');
        const failure = new Error('disk full');
        composerStore.fail = failure;
        answer('composer', 'discard');
        app1.back();
        await settle();
        expect(app1.routes()).toEqual(['(tabs)']);
        expect(seen).toEqual([failure]);
      } finally {
        process.removeAllListeners('unhandledRejection');
        for (const listener of vitestListeners) process.on('unhandledRejection', listener);
      }
    });

    it('a screen that leaves by its own Back while asked is never dispatched from; the press goes on below it', async () => {
      const save = vi.fn(async () => true);
      const app1 = mount();
      app1.open('create/[tool]', { tool: 'image' });
      renderer.act(() => {
        creator.props!.registerBeforeClose(save);
        creator.props!.onDirtyChange(true);
      });
      app1.open('lower');
      renderer.act(() => lower.arm!());
      const answerLower = hold('lower');

      app1.railPress();
      await settle();
      expect(asked('lower')).toBe(1);
      expect(save).not.toHaveBeenCalled();
      // Its work is dropped some other way, and its Back takes it away while its question is up.
      renderer.act(() => lower.disarm!());
      app1.back();
      await settle();
      expect(app1.routes()).toEqual(['(tabs)', 'create/[tool]']);

      await answerLower('discard');
      await settle();
      expect(save).toHaveBeenCalledOnce();
      expect(app1.routes()).toEqual(['(tabs)']);
    });
  });

  describe("the guard's own rule", () => {
    it('puts a guard back when the action it agreed to is stopped again by another screen', async () => {
      const app1 = mount();
      app1.open('lower');
      app1.open('upper');
      // `upper` is asked and its answer waits; meanwhile `lower` takes on work of its own.
      let release!: (choice: Choice) => void;
      const asking = new Promise<Choice>((resolve) => { release = resolve; });
      const askUpper = vi.fn(() => asking);
      upperAsk.next = askUpper;

      app1.railPress();
      await settle();
      expect(askUpper).toHaveBeenCalledOnce();
      renderer.act(() => lower.arm!());
      await renderer.act(async () => release('discard'));
      await settle();
      // `lower` stopped the repeat and was asked; it keeps its screen, so both stay.
      expect(asked('lower')).toBe(1);
      expect(app1.routes()).toEqual(['(tabs)', 'lower', 'upper']);

      // `upper` guards again: its own Back asks.
      app1.back();
      await settle();
      expect(asked('upper')).toBe(1);
      expect(app1.routes()).toEqual(['(tabs)', 'lower', 'upper']);
    });
  });
});
