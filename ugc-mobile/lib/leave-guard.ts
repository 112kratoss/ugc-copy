import { useLayoutEffect, useRef, useState } from 'react';

import { useNavigation, usePreventRemove } from '@/lib/navigation-hooks';

/**
 * What a screen answers when something would take it away with work on it: `false` keeps it,
 * `true` lets it go, and `{ settle }` lets it go once `settle` has run (the composer's Discard and
 * Save draft write the stored draft). `settle` runs only if every screen the action removes agrees,
 * so nothing is thrown away on a screen that stays.
 */
export type LeaveAnswer = boolean | { settle: () => Promise<unknown> };

type PreventRemoveCallback = NonNullable<Parameters<typeof usePreventRemove>[1]>;
type StoppedAction = Parameters<PreventRemoveCallback>[0]['data']['action'];

/** The part of the screen's navigation the guard uses. */
interface GuardNavigation {
  dispatch(action: StoppedAction): void;
}

interface Guard {
  mounted: boolean;
  guarding: boolean;
  ask: () => Promise<LeaveAnswer>;
  /** Drops the guard for the action every screen agreed to. */
  release: () => void;
  /** Puts it back: the action it was dropped for did not take the screen away. */
  rearm: () => void;
  dispatch: (action: StoppedAction) => void;
  question: Question | null;
}

/** One stopped action, put to every guard it met, one at a time from the top. */
interface Question {
  action: StoppedAction;
  guards: Guard[];
  dropped: boolean;
}

let gathering: Question | null = null;
const released = new Set<Guard>();

/**
 * Expo Router 58 stops an action that would remove any guarded route and sends `removePrevented`
 * to every guarded route it would remove, one after another in the same turn. They are gathered
 * into one question, then asked from the top screen down, each once: the first that keeps its
 * screen ends it and nothing goes; once every one has agreed, every guard is dropped and the
 * action is sent again, once.
 *
 * A guard dropped for an action stays dropped only until that action removes the screen. Any
 * later stop is proof it did not (the action went nowhere, so the screens it would have removed
 * are all still there), and every guard still dropped is put back first.
 */
function stopped(guard: Guard, action: StoppedAction) {
  for (const other of released) {
    released.delete(other);
    if (other.mounted) other.rearm();
  }
  const current = gathering;
  if (current?.action === action) {
    if (!current.guards.includes(guard)) current.guards.push(guard);
  } else {
    const question: Question = { action, guards: [guard], dropped: false };
    gathering = question;
    // The router sends the event to each route in one synchronous loop: the question is put once
    // that loop is done and every guard it met has joined.
    void Promise.resolve().then(() => {
      if (gathering === question) gathering = null;
      return put(question);
    });
  }
  // A newer action asks again; the older question's answer, still to come, is let go.
  if (guard.question && guard.question !== gathering) guard.question.dropped = true;
  guard.question = gathering;
}

function close(question: Question) {
  for (const guard of question.guards) if (guard.question === question) guard.question = null;
}

async function put(question: Question) {
  // In the order the router sent them, which is from the top: it visits a stack from its last
  // route down, a nested navigator's routes before the route holding them (`getRemovedRouteKeys`
  // in `useNavigationTreeReducer.js`). `leave-guards-stacked-pop.test.tsx`, case (a), holds it.
  const guards = [...question.guards];
  const settles: (() => Promise<unknown>)[] = [];
  for (const guard of guards) {
    if (question.dropped) return;
    if (!guard.mounted || !guard.guarding) continue;
    const answer = await guard.ask();
    if (question.dropped) return;
    if (answer === false) {
      close(question);
      return;
    }
    if (answer !== true) settles.push(answer.settle);
  }
  // A settle that fails still lets the screens go, as the composer's sheet always has; the error
  // is thrown once they have, so the app's error reporting still sees it.
  let failure: { error: unknown } | null = null;
  for (const settle of settles) {
    try {
      await settle();
    } catch (error) {
      failure ??= { error };
    }
  }
  if (question.dropped) return;
  close(question);
  const leaving = guards.filter((guard) => guard.mounted);
  for (const guard of leaving) {
    guard.release();
    released.add(guard);
  }
  leaving[0]?.dispatch(question.action);
  if (failure) throw failure.error;
}

/**
 * Keeps the screen from being taken away while `guarding`, asking `ask` first. The one leave guard
 * of the app (`__tests__/leave-guards-router-core.test.tsx` fails a `usePreventRemove` anywhere
 * else): on a wide window one tab press beside a pushed screen can remove several guarded screens
 * at once, and each must be asked once, and still guard afterwards if it stays
 * (`__tests__/leave-guards-stacked-pop.test.tsx`).
 */
export function useLeaveGuard(guarding: boolean, ask: () => Promise<LeaveAnswer>): void {
  const navigation = useNavigation<GuardNavigation>();
  const [leaving, setLeaving] = useState(false);
  const guardRef = useRef<Guard | null>(null);
  const preventing = guarding && !leaving;
  // Router 58 stops every action that would remove the route while this is true, a repeat of the
  // same one included, so the guard is dropped (`release`) before the agreed action goes again.
  const disablePrevention = usePreventRemove(preventing, ({ data }) => {
    if (guardRef.current) stopped(guardRef.current, data.action);
  });

  useLayoutEffect(() => {
    const guard: Guard = guardRef.current ?? {
      mounted: true,
      guarding: false,
      ask: async () => false,
      release: () => undefined,
      rearm: () => undefined,
      dispatch: () => undefined,
      question: null,
    };
    guardRef.current = guard;
    guard.mounted = true;
    guard.guarding = preventing;
    guard.ask = ask;
    guard.release = () => {
      setLeaving(true);
      disablePrevention?.();
    };
    guard.rearm = () => setLeaving(false);
    guard.dispatch = (action) => navigation.dispatch(action);
  });

  useLayoutEffect(() => () => {
    const guard = guardRef.current;
    if (!guard) return;
    guard.mounted = false;
    released.delete(guard);
  }, []);
}
