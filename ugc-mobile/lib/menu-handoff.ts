import { useNavigationContainerRef } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { rootScreenHasArrived, subscribeRootScreenArrivals } from './root-screen-arrivals';

/**
 * How long a menu waits for a screen that never takes over: a tab press a
 * screen prevented, a link that sent the person back to the screen under the
 * menu. A hand-off that does navigate is over long before this, inside the
 * tap's own JS task (see `useMenuHandoff`), so the timer never cuts one short.
 */
const HANDOFF_FALLBACK_MS = 400;

/**
 * How long a menu waits, once the route has moved, for the pushed screen to
 * appear on screen. A screen that arrives in place shows in a frame or two
 * (`lib/menu-screen-arrival.ts`); this only stops a menu waiting for an
 * appearance that is never reported.
 */
const ARRIVAL_FALLBACK_MS = 500;

type Handoff<Row extends string> = {
  row: Row;
  /** The focused route when the row was tapped. */
  from: string | undefined;
  /** Whether the menu waits for the pushed screen to appear on screen, not only for its route. */
  awaitArrival: boolean;
  /** The route that took over, once one has. */
  to?: string;
  /**
   * `waiting` until another route has taken over, then `leaving`: the menu
   * leaves over it. A push that arrives in place is `arriving` in between,
   * until the root Stack reports its screen shown (`lib/root-screen-arrivals.ts`).
   * A navigation that went nowhere, or one a fallback gave up on, leaves too,
   * with nothing under it.
   */
  phase: 'waiting' | 'arriving' | 'leaving';
};

export interface MenuHandoff<Row extends string> {
  /** The row whose screen is being built, drawn as pressed until the menu has left; null otherwise. */
  chosen: Row | null;
  /**
   * True from the render in which the next screen has taken over from the one
   * under the menu (or none is coming): the menu starts its exit then, over the
   * arriving screen, and stays closed until it is opened again. With
   * `awaitArrival`, taking over means shown on screen, not only routed to.
   */
  leaving: boolean;
  /**
   * Opens a row's screen and keeps the menu up until that screen has been
   * built. One per opening of the menu: a second tap, on any row, does
   * nothing. `navigate` returns `false` when it went nowhere (a prevented tab
   * press), and the menu then leaves at once. With `awaitArrival`, for a root
   * Stack screen pushed with no animation, the menu stays until that screen
   * is on screen, not only built.
   */
  handOff: (row: Row, navigate: () => boolean | void, options?: { awaitArrival?: boolean }) => void;
  /** Takes the opening's one choice for a row that opens no screen (Sign out); false once it is taken. */
  claim: () => boolean;
}

/**
 * A menu row that opens another screen keeps the menu where it is until that
 * screen has been built under it, then lets the menu leave over it: the screen
 * starts arriving on the frame the menu starts leaving, and the one the menu
 * was opened over is never uncovered on its own in between.
 *
 * Measured on the Pixel 9a emulator (dev build, 2026-11-03): Create → Generate
 * reached the creator ~560 ms after the tap, the menu sliding out and Profile
 * showing for ~0.3 s first, because the tab bar navigated only once the menu's
 * exit had played (or a 400 ms fallback had fired); ☰ → Settings took 450–860
 * ms, Home flashing between the drawer and Settings. The drawer did navigate at
 * the tap, but expo-router's `router.push` only queues the action
 * (`routingQueue.add`, expo-router 55 `build/global-state/routing.js`) and the
 * navigation container dispatches it from an effect (`useImperativeApiEmitter`,
 * `build/imperative-api.js`). The drawer's close was committed, and its exit
 * started, a render before Settings was even built (~210 ms of JS there).
 *
 * So the tap navigates and notes the focused route, and the menu stays, its row
 * drawn as pressed, until the app's focused route is another one. That is read
 * with `useSyncExternalStore`, whose updates React renders straight away: the
 * render that builds the next screen, the navigation container's `state` event
 * after it and the render that starts the menu's exit all run in the tap's own
 * JS task, so the UI thread gets the new screen's transition and the menu's
 * exit together. A plain `setState` from that event would have waited for a
 * later task. A jump to a tab (`jumpTo`) changes the route at the tap, and the
 * menu leaves in the same render as the tab arrives.
 *
 * A route change is not yet a screen on screen. The ☰ menu's rows push their
 * screens with no animation, under the menu (`lib/menu-screen-arrival.ts`),
 * and leaving at the route change still uncovered Home: the native screen was
 * drawn about 115 ms after the menu began to slide (Pixel 9a emulator,
 * 2026-11-29). Such a hand-off (`awaitArrival`) waits on until the root Stack
 * reports the screen shown, which it learns from the native side.
 *
 * `onClose` runs once the menu is leaving, so the owner's own state follows,
 * and runs as the menu unmounts if it goes while its hand-off still waits.
 */
export function useMenuHandoff<Row extends string>({
  visible,
  onClose,
  closeOnNavigationAway = false,
}: {
  visible: boolean;
  onClose: () => void;
  /**
   * Close the menu when the focused route changes while it is open and none of
   * its own rows navigated: a forced-update redirect, a notification tap, a
   * deep link. For a menu drawn outside every screen (the ☰ menu, drawn at the
   * root), which no navigation takes down by itself.
   */
  closeOnNavigationAway?: boolean;
}): MenuHandoff<Row> {
  const navigation = useNavigationContainerRef();
  const [handoff, setHandoff] = useState<Handoff<Row> | null>(null);
  // Taken at the tap itself, ahead of the render `handoff` waits for: a second
  // touch that landed while the next screen was being built reaches JS after
  // it and must not open a second screen.
  const claimedRef = useRef(false);
  // The hand-off `onClose` was last run for: once each.
  const closedForRef = useRef<Handoff<Row> | null>(null);

  // Forgotten as the menu opens again, not as it closes: the chosen row stays
  // drawn as pressed while the menu leaves.
  const [openedFor, setOpenedFor] = useState(visible);
  if (visible !== openedFor) {
    setOpenedFor(visible);
    if (visible && handoff !== null) setHandoff(null);
  }

  const waiting = handoff?.phase === 'waiting';
  // Subscribed only while a hand-off waits: the menus are mounted all the
  // time, and every navigation in the app would otherwise render them.
  const subscribe = useCallback(
    (onChange: () => void) => (waiting ? navigation.addListener('state', onChange) : nothingToRemove),
    [navigation, waiting],
  );
  const readFocusedRoute = useCallback(
    () => (waiting ? focusedRouteKey(navigation) : undefined),
    [navigation, waiting],
  );
  const focusedRoute = useSyncExternalStore(subscribe, readFocusedRoute, readFocusedRoute);
  // Kept from the render that sees the new route, so a Back that returns to
  // the old one before the menu has closed cannot bring the menu back.
  if (handoff?.phase === 'waiting' && focusedRoute !== handoff.from) {
    setHandoff({ ...handoff, to: focusedRoute, phase: handoff.awaitArrival ? 'arriving' : 'leaving' });
  }

  // The pushed screen on screen, read the same way as the route above, and
  // only while a hand-off waits for it.
  const arrivingTo = handoff?.phase === 'arriving' ? handoff.to : undefined;
  const arriving = handoff?.phase === 'arriving';
  const subscribeArrivals = useCallback(
    (onChange: () => void) => (arriving ? subscribeRootScreenArrivals(onChange) : nothingToRemove),
    [arriving],
  );
  const readArrived = useCallback(() => rootScreenHasArrived(arrivingTo), [arrivingTo]);
  const arrived = useSyncExternalStore(subscribeArrivals, readArrived, readArrived);
  if (handoff?.phase === 'arriving' && arrived) {
    setHandoff({ ...handoff, phase: 'leaving' });
  }
  const leaving = handoff?.phase === 'leaving';

  useEffect(() => {
    if (!waiting && !arriving) return;
    const timer = setTimeout(() => {
      setHandoff((current) => (current === handoff ? { ...current, phase: 'leaving' } : current));
    }, waiting ? HANDOFF_FALLBACK_MS : ARRIVAL_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [arriving, handoff, waiting]);

  useEffect(() => {
    if (!leaving || closedForRef.current === handoff) return;
    closedForRef.current = handoff;
    onClose();
  }, [handoff, leaving, onClose]);

  // A menu can go while its hand-off waits: the reel keys its comments sheet
  // by post, so a reel that moves on to another post, or loses this one,
  // unmounts it. It never leaves then, and the owner would go on holding it
  // open: the reel's video blocked, the sheet back when the post returns. The
  // unmount tells the owner instead, once, with its latest `onClose`.
  const lastHandoffRef = useRef<{ handoff: Handoff<Row>; onClose: () => void } | null>(null);
  useEffect(() => {
    lastHandoffRef.current = handoff === null ? null : { handoff, onClose };
  }, [handoff, onClose]);
  useEffect(() => () => {
    const last = lastHandoffRef.current;
    if (last === null || closedForRef.current === last.handoff) return;
    closedForRef.current = last.handoff;
    last.onClose();
  }, []);

  // Freed when the menu opens again, not when it closes: a touch that reached
  // a row before the menu's exit was drawn can arrive after the close.
  useEffect(() => {
    if (visible) claimedRef.current = false;
  }, [visible]);

  // Navigation the menu did not start, while it is open. Drawn by a screen, the
  // menu went with that screen; drawn at the root it stayed over an
  // update-required redirect (which its own profile read can set off), with
  // rows that led away from a screen meant to hold (review of #977). A row's
  // own navigation is told apart by the claim, taken at the tap, before any
  // route can move.
  const latestCloseRef = useRef(onClose);
  useEffect(() => {
    latestCloseRef.current = onClose;
  }, [onClose]);
  // Not listened to once a row is chosen: the hand-off's own subscription takes
  // over. The claim covers the moment before this one is removed.
  const rowChosen = handoff !== null;
  useEffect(() => {
    if (!closeOnNavigationAway || !visible || rowChosen) return;
    const openedOn = focusedRouteKey(navigation);
    return navigation.addListener('state', () => {
      if (claimedRef.current) return;
      if (focusedRouteKey(navigation) !== openedOn) latestCloseRef.current();
    });
  }, [closeOnNavigationAway, navigation, rowChosen, visible]);

  // Stable for the menu's life by hand, not only where the compiler memoizes
  // this hook: the comments sheet, which the compiler skips, lists `handOff`
  // among its own callbacks' dependencies, and each new one rebuilt them.
  const claim = useCallback(() => {
    if (claimedRef.current) return false;
    claimedRef.current = true;
    return true;
  }, []);

  const handOff = useCallback((row: Row, navigate: () => boolean | void, options?: { awaitArrival?: boolean }) => {
    if (!claim()) return;
    const awaitArrival = options?.awaitArrival === true;
    // Read before navigating: a jump to a tab changes the route at once.
    const from = focusedRouteKey(navigation);
    // Set before navigating, so a navigation that throws still ends in the
    // fallback's exit rather than in a menu whose rows no longer answer.
    setHandoff({ row, from, awaitArrival, phase: 'waiting' });
    if (navigate() === false) setHandoff({ row, from, awaitArrival, phase: 'leaving' });
  }, [claim, navigation]);

  return { chosen: handoff?.row ?? null, leaving, handOff, claim };
}

/**
 * The focused route at the bottom of the tree: a tab as well as a pushed
 * screen. Typed by shape: the app declares no root param list, which leaves
 * the container's own route type empty.
 */
function focusedRouteKey(navigation: { isReady(): boolean; getCurrentRoute(): { key: string } | undefined }) {
  return navigation.isReady() ? navigation.getCurrentRoute()?.key : undefined;
}

function nothingToRemove() {}
