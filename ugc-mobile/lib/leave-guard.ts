import { useEffect, useLayoutEffect, useRef, useState } from 'react';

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
  /**
   * Router 58 hands every screen this beside `dispatch`: the action goes to the reducer at once,
   * not through the routing queue, whose drainer sends it from an effect of a later commit (inside
   * a transition when the router's transition mode says so).
   */
  dispatchSync(action: StoppedAction): void;
}

interface Guard {
  mounted: boolean;
  guarding: boolean;
  ask: () => Promise<LeaveAnswer>;
  /**
   * Drops the guard for the action every screen agreed to. It comes back by itself a turn after
   * the action, if its screen is still there.
   */
  release: () => void;
  dispatch: (action: StoppedAction) => void;
  question: Question | null;
}

/** One stopped action, put to every guard it met, one at a time from the top. */
interface Question {
  action: StoppedAction;
  guards: Guard[];
  dropped: boolean;
  /** Every screen asked has agreed, and the composer's draft write is running. */
  settling: boolean;
  /** The screens whose yes to this same action stands: they are not asked again. */
  agreed: Set<Guard>;
}

let gathering: Question | null = null;

/**
 * An agreed action is sent again carrying the screens that agreed to it. If that send is stopped
 * again, by a screen that had no work at the press and has some now, their answers stand: only the
 * new screen is asked, and if it agrees all go together (REVIEW-1041, finding 1). A screen sends
 * an action as `{ source, ...action }` (`useNavigationCache.js`), which copies a symbol key, so the
 * stop the router reports carries it; a later press never does, and is asked afresh.
 */
const AGREED = Symbol('leave-guard-agreed');
type AgreedAction = StoppedAction & { [AGREED]?: Set<Guard> };

/**
 * Expo Router 58 stops an action that would remove any guarded route and sends `removePrevented`
 * to every guarded route it would remove, one after another in the same turn. They are gathered
 * into one question, then asked from the top screen down, each once: the first that keeps its
 * screen ends it and nothing goes; once every one has agreed, every guard is dropped and the
 * action is sent again, once.
 *
 * A screen whose answer is in and whose draft write is running does not take a newer action: the
 * one it agreed to goes when the write ends (REVIEW-1041, finding 2). So a write that never ends
 * holds the screen, and nothing shows why (REVIEW-1041, N2, accepted: the composer's writes are
 * AsyncStorage calls that resolve or reject).
 */
function stopped(guard: Guard, action: StoppedAction) {
  if (guard.question?.settling && !guard.question.dropped) return;
  const current = gathering;
  if (current?.action === action) {
    if (!current.guards.includes(guard)) current.guards.push(guard);
  } else {
    const question: Question = {
      action,
      guards: [guard],
      dropped: false,
      settling: false,
      agreed: new Set((action as AgreedAction)[AGREED]),
    };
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
  const { agreed } = question;
  const agreeing: Guard[] = [];
  const settles: (() => Promise<unknown>)[] = [];
  for (const guard of guards) {
    if (question.dropped) return;
    if (!guard.mounted || !guard.guarding || agreed.has(guard)) continue;
    const answer = await guard.ask();
    if (question.dropped) return;
    if (answer === false) {
      // The screens that agreed earlier are already guarding again (`useLeaveGuard`'s effect).
      close(question);
      return;
    }
    agreeing.push(guard);
    if (answer !== true) settles.push(answer.settle);
  }
  question.settling = true;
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
  for (const guard of agreeing) agreed.add(guard);
  // Every screen that agreed to this action lets go together, the ones that agreed to it before it
  // was stopped again included (their guards came back meanwhile), so it goes in one dispatch.
  const leaving = [...new Set([...guards, ...agreed])].filter((guard) => guard.mounted);
  for (const guard of leaving) guard.release();
  const sent: AgreedAction = { ...question.action, [AGREED]: new Set(leaving) };
  leaving[0]?.dispatch(sent);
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
    // Sent straight to the reducer, so it is reduced in the same batch as the release above
    // (REVIEW-1041, N1): through the routing queue it was reduced a commit later, and in the
    // router's transition mode after this guard had come back, which stopped it for ever.
    guard.dispatch = (action) => navigation.dispatchSync(action);
  });

  // The action it was let go for has been reduced by now: it was let go and sent to the reducer in
  // one batch (`dispatchSync`), and this runs after that commit. A screen still here was not taken (the action took a
  // screen opened over it, or went nowhere), so it guards again (REVIEW-1041, finding 3).
  useEffect(() => {
    if (leaving) setLeaving(false);
  }, [leaving]);

  useLayoutEffect(() => () => {
    const guard = guardRef.current;
    if (!guard) return;
    guard.mounted = false;
  }, []);
}
