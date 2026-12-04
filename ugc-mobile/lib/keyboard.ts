/**
 * Shared keyboard-avoidance geometry.
 *
 * Apple's keyboard layout guide keeps "important parts of your interface
 * visible while the virtual keyboard is onscreen" — the focused field and its
 * submit control stay clear of the keyboard instead of being covered by it.
 * This is the maths behind that, kept free of react-native imports so it stays
 * unit-testable in Node.
 *
 * It carries the `'worklet'` directive so Reanimated can call it straight from
 * a UI-thread animated style; without it, calling an imported helper inside
 * `useAnimatedStyle` throws at runtime. The directive is an inert string
 * expression under vitest.
 */

/**
 * How far a surface gives way to the keyboard.
 *
 * Used two ways: a scroll area shrinks its height by this much so the platform
 * scrolls the focused field back into view, and a bottom-pinned bar travels
 * this far upward to ride on top of the keys.
 *
 * A surface that already clears the home indicator passes that inset as
 * `reservedBottomInset`. The keyboard covers that same region once open, so the
 * inset is subtracted rather than added — otherwise the surface overshoots by
 * the height of the indicator.
 */
export function getKeyboardLift({
  keyboardHeight,
  reservedBottomInset = 0,
}: {
  keyboardHeight: number;
  reservedBottomInset?: number;
}) {
  'worklet';

  // `!(x > 0)` rather than `x <= 0` so a NaN height collapses to no lift
  // instead of poisoning the layout with NaN.
  if (!(keyboardHeight > 0)) return 0;

  return Math.max(0, keyboardHeight - reservedBottomInset);
}

/**
 * The keyboard height to give way to, chosen between the two sources that track it.
 *
 * Reanimated's tracker follows the keyboard frame by frame, but on Android it
 * learns the keyboard has closed only from a closing animation. A keyboard that
 * leaves without one, because a native Modal (a dialog, the parameters sheet) or
 * another app's window took focus while it was open, leaves the tracker at the
 * old height until the next animation, and the screen keeps a keyboard-sized
 * black hole with no keyboard in it. React Native's keyboard events read the
 * window's insets on every layout, so they see that hide.
 *
 * So the tracker leads while the keyboard moves, keeping the surface in step with
 * the keys; a reported hide is believed for as long as the tracker has not moved
 * since (`isTrackerMotion`); and otherwise the larger source wins, which still
 * covers a keyboard the tracker never saw open.
 *
 * The tracker's own state is asked only whether a keyboard animation is in flight
 * (`isTrackerMotion`), never whether it has settled (OPEN, CLOSED). It is
 * settled by counting the starts and ends of keyboard animations, and
 * Reanimated stops listening when its last subscriber unmounts: a sheet that
 * closes with the keyboard up takes its area away before the keys have finished
 * leaving, the end is never counted, and from then on the state reads OPENING
 * or CLOSING for the rest of the process with the keyboard standing still
 * (Reanimated 4.2.1, Pixel 9a emulator, 2026-10-05). The rule used to wait for
 * a tracker "settled open", and after that it never fired again: under a dialog
 * the resource editor stayed shortened over an empty band.
 */
export function resolveKeyboardHeight({
  trackedHeight,
  reportedHeight,
  reportedHidden,
}: {
  /** `useAnimatedKeyboard().height`. */
  trackedHeight: number;
  /** The height from React Native's keyboard events, eased toward its target. */
  reportedHeight: number;
  /** Whether those events last said the keyboard is hidden, and the tracker has not moved since. */
  reportedHidden: boolean;
}) {
  'worklet';

  if (reportedHidden) return reportedHeight;

  return Math.max(trackedHeight, reportedHeight);
}

/**
 * Whether a tracker update is the keyboard moving, the one thing that overrules a
 * reported hide.
 *
 * Only an animation's frames count, and Reanimated reports those with the keyboard
 * OPENING or CLOSING (`animating`). It also tells its last height again, as OPEN,
 * whenever the window's insets are applied while it believes the keyboard is up:
 * as an area subscribes after none was listening, and as the app comes back to the
 * front. A keyboard that left while no area listened (the search screen closed
 * with its keys up takes the only area away before they have gone) leaves it
 * believing that for the rest of the process, and every screen with a field opened
 * after it drew a keyboard-sized band with no keyboard: the sign-in wall on the
 * Pixel 9a emulator, Withdraw on the owner's S24 (2026-11-14).
 *
 * A counter left unsettled (see `resolveKeyboardHeight`) keeps the state at OPENING
 * or CLOSING for good, and Reanimated tells nothing again from there, so on such a
 * tracker every change counts, as every change did before this rule.
 */
export function isTrackerMotion({
  height,
  previousHeight,
  animating,
}: {
  /** `useAnimatedKeyboard().height`. */
  height: number;
  /** The height before this update; null for the first value an area hears. */
  previousHeight: number | null;
  /** Whether the tracker's state is OPENING or CLOSING. */
  animating: boolean;
}) {
  'worklet';

  return animating && previousHeight !== null && height !== previousHeight;
}

/** A React Native keyboard event, as far as a surface reads one. */
export type ReportedKeyboardEvent = { endCoordinates: { height: number; screenY?: number }; duration?: number };

/**
 * How much of the app's window an iOS keyboard covers, from React Native's event.
 *
 * React Native reports the keyboard's whole height, never clipped to the window, and where its top
 * is in the window's coordinates: `RCTKeyboardObserver` converts the frame from the screen's,
 * whatever the name `screenY` says. Reanimated's tracker reports the overlap with the window. On an
 * iPhone, and an iPad app that fills the screen, the window ends where the screen does and the two
 * agree. An iPad window that stops above the screen's bottom (Stage Manager, iPadOS 26's windows)
 * is covered by less of the keyboard or none of it, and the whole height lifted fields 300 to 400 pt
 * over keys that covered nothing (REVIEW-1039, finding 6).
 *
 * The window's height less the keyboard's top is so the overlap wherever the window sits. On the
 * iPad Air simulator (iPadOS 26.4, C7, 2026-12-05) it equalled the tracker's height in a window
 * 90 pt below the screen's top, in one at the top and full screen: 217, 379 and 422 pt. A keyboard
 * or a window with no place reads whole.
 */
export function keyboardOverlapOfWindow(keyboard: { height: number; screenY?: number }, windowHeight: number | undefined) {
  if (keyboard.screenY === undefined || !windowHeight) return keyboard.height;
  return Math.max(0, Math.min(keyboard.height, windowHeight - keyboard.screenY));
}

type ReportedKeyboardEventName = 'keyboardWillShow' | 'keyboardDidShow' | 'keyboardWillHide' | 'keyboardDidHide';

/** React Native's `Keyboard`, as far as a surface uses it. */
export type ReportedKeyboardApi = {
  addListener: (
    eventName: ReportedKeyboardEventName,
    listener: (event: ReportedKeyboardEvent) => void,
  ) => { remove: () => void };
  isVisible?: () => boolean;
};

/**
 * Hears React Native's own keyboard events for one surface, and returns what stops
 * hearing them.
 *
 * iOS reports `will` events ahead of the animation with a matching duration, and
 * those lead. Its `did` events are heard as well: React Native counts the keyboard
 * up or down only from them, so a surface that mounts between a `will` and its
 * `did` reads the old answer from `isVisible()` and would otherwise never hear the
 * change. Android offers only `did`, as the keys start to move.
 *
 * Once listening, a keyboard React Native already counts as down is reported hidden
 * at once: a hide that landed between the render that read `isVisible()` and these
 * listeners would otherwise be lost.
 */
export function listenToReportedKeyboard({
  keyboard,
  ios,
  windowHeight,
  onShow,
  onHide,
}: {
  keyboard: ReportedKeyboardApi;
  ios: boolean;
  /** The app window's height now, in points: an iOS show is clipped to it (`keyboardOverlapOfWindow`). */
  windowHeight?: () => number | undefined;
  onShow: (event: ReportedKeyboardEvent) => void;
  /** Called with no event for a keyboard found already down. */
  onHide: (event?: ReportedKeyboardEvent) => void;
}) {
  const showEvents: ReportedKeyboardEventName[] = ios ? ['keyboardWillShow', 'keyboardDidShow'] : ['keyboardDidShow'];
  const hideEvents: ReportedKeyboardEventName[] = ios ? ['keyboardWillHide', 'keyboardDidHide'] : ['keyboardDidHide'];
  const show = ios && windowHeight
    ? (event: ReportedKeyboardEvent) => onShow({
      ...event,
      endCoordinates: { ...event.endCoordinates, height: keyboardOverlapOfWindow(event.endCoordinates, windowHeight()) },
    })
    : onShow;
  const subscriptions = [
    ...showEvents.map((name) => keyboard.addListener(name, show)),
    ...hideEvents.map((name) => keyboard.addListener(name, onHide)),
  ];

  if (keyboard.isVisible?.() === false) onHide();

  return () => {
    for (const subscription of subscriptions) subscription.remove();
  };
}
