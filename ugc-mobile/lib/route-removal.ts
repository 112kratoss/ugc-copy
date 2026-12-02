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
 * committed (`removed`), after the screen's effects have been cleaned up. So a listener here runs
 * later than its `beforeRemove` did, with the screen already out of React. Its other way to hear of
 * a removal first, `usePreventRemove`, stops the removal, and on iOS it also turns off a screen's
 * interactive dismissal (`preventNativeDismiss`), which the reel's zoom close is.
 *
 * The listener stays subscribed for a microtask after the screen lets go of it, as Expo Router's
 * documentation asks: the effect cleanup that unsubscribes runs before the event is delivered.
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
