(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
};
function ask(screen: string): Promise<Choice> {
  person.asked[screen] = (person.asked[screen] ?? 0) + 1;
  return Promise.resolve(person.answers[screen]?.shift() ?? 'keep');
}
function answer(screen: string, ...choices: Choice[]) {
  person.answers[screen] = [...(person.answers[screen] ?? []), ...choices];
}
const asked = (screen: string) => person.asked[screen] ?? 0;
/** The press is over: an answer no question took is not carried to the next one. */
function forgetUnusedAnswers() {
  person.answers = {};
}

/** What the composer's sheet settles before it lets go: Discard rewrites the stored draft. */
const composerStore = { writes: [] as string[] };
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
    choice === 'keep' ? false : { settle: async () => { composerStore.writes.push(choice); } }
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
const lower = { arm: null as (() => void) | null };
/** The next question put to `upper`, when a case wants to hold its answer. */
const upperAsk = { next: null as (() => Promise<Choice>) | null };
function Upper() {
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
  useLeaveGuard(guarding, () => ask('lower').then((choice) => choice === 'discard'));
  return null;
}

const SEEDED_STATE = {
  stale: false as const,
  type: 'stack',
  key: 'root-stack',
  index: 0,
  routeKeySeq: 1,
  routeNames: ['(tabs)', 'create/[tool]', 'post/new', 'edit-profile', 'lower', 'upper'],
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
    composerStore.writes = [];
    composerPublish.publish = null;
    upperAsk.next = null;
    lower.arm = null;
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
