/** The action that took a route out of its navigator; null when the navigator did not say. */
export type RemovalAction = { type: string } | null;

type RemovalNavigation = {
  addListener: (
    type: 'removed',
    listener: (event: { data?: { action?: { type: string } } } | undefined) => void,
  ) => () => void;
};

/**
 * Calls `listener` once this screen's route has left its navigator: Back, `router.back()`, a
 * dismiss, a replace, a reset, or anything else that removes it. It is given the action that did.
 *
 * React Navigation announced a removal before it happened (`beforeRemove`). Expo Router 58 runs its
 * own fork of React Navigation, which has no such event: it reports a removal once it has been
 * committed (`removed`), with the screen already out of React. Its other way to hear of a removal
 * first, `usePreventRemove`, stops the removal, and on iOS it also turns off a screen's interactive
 * dismissal (`preventNativeDismiss`), which the reel's zoom close is.
 *
 * When it comes: Expo Router documents the event as coming after the screen's effect cleanups, and
 * in a test or on the web it does. On React Native it comes in the same commit, from a layout effect
 * of the navigation container (`useClientLayoutEffect`): after the screen's layout-effect cleanups,
 * before its `useEffect` cleanups. `__tests__/route-removal-order.test.tsx` pins that order on the
 * installed router. Code here holds to the documented order, which is the later one:
 *
 * - The subscription outlives the cleanup that ends it by a microtask, as that documentation asks.
 * - A cleanup that needs to know how its screen left reads what its listener set a microtask later
 *   (`useAppleZoomRetarget`).
 * - A screen that must act before a removal it asks for itself does so where it asks (the reel's
 *   Back hands its player to its tile in `useMediaZoomStage`'s `leave`).
 */
export function listenForRouteRemoval(
  navigation: unknown,
  listener: (action: RemovalAction) => void,
): () => void {
  const unsubscribe = (navigation as RemovalNavigation).addListener('removed', (event) => {
    listener(event?.data?.action ?? null);
  });
  return () => {
    queueMicrotask(unsubscribe);
  };
}
