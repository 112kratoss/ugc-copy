/**
 * The keyboard room iOS leaves short in an iPad window that stands below the screen's top, put back
 * from JavaScript so it reaches phones by an update (fault C of the tablet checks, C7, 2026-12-05).
 *
 * A scroll view's `automaticallyAdjustKeyboardInsets` is native: `_keyboardWillChangeFrame` in React
 * Native 0.88's `RCTScrollViewComponentView.mm` takes the scroll view's lower edge in the window's
 * coordinates and the keyboard's top in the screen's, as UIKit reports it, and so does the scroll it
 * makes to bring the focused field above the keys. Where the two spaces agree (an iPhone, an iPad app
 * that fills the screen, a window at the screen's top) both are right. A window whose top stands below
 * the screen's (Stage Manager, iPadOS 26's windows) has the keyboard that much lower in the screen's
 * coordinates than in its own, so the inset and the scroll both come up short by the window's drop:
 * on the iPad Air simulator a window 90 pt down left the sign-in wall's Cancel and terms line under
 * the keys. The native fix needs React Native built from source, which only a store build carries.
 *
 * Free of react-native imports: `components/keyboard-aware.tsx` hands in the keyboard and the scroll
 * view (`KeyboardInsetScrollView`), and the rules are tested here in Node.
 */

import type { ReportedKeyboardApi } from './keyboard';

/** A keyboard as React Native's event reports it: its whole height, and its top in the window's coordinates. */
export type KeyboardFrame = { height: number; screenY?: number };

/**
 * How far the app's window stands below the screen's top, read from a keyboard event: 0 where it does not.
 *
 * A docked keyboard ends at the screen's bottom, so its top in the screen's coordinates is the screen's
 * height less its own, and React Native gives its top in the window's (`RCTKeyboardObserver` converts
 * it, see `keyboardOverlapOfWindow`). The difference is the window's drop: 90 pt in C7's 620 × 525
 * window, 0 full screen and in a window at the screen's top (Finding 6's three windows).
 *
 * Read only where the reading holds: under a point is a phone or a full-screen app, and a drop that
 * would take the window's bottom below the screen's is a keyboard that is not docked (iPad's floating
 * keyboard ends inside the window), which tells nothing of where the window is.
 */
export function windowDropBelowScreen(
  keyboard: KeyboardFrame,
  windowHeight: number | undefined,
  screenHeight: number | undefined,
) {
  const top = keyboard.screenY;
  if (top === undefined || !(keyboard.height > 0) || !windowHeight || !screenHeight) return 0;
  const drop = screenHeight - keyboard.height - top;
  if (!(drop >= 1) || drop + windowHeight > screenHeight + 1) return 0;
  return drop;
}

/** The bottom inset a scroll view needs for the keyboard: how far the keys reach up into its frame, both in the window's coordinates. */
export function keyboardOverlapOfFrame(frameBottom: number, keyboardTop: number) {
  return Math.max(0, frameBottom - keyboardTop);
}

/**
 * How much further to scroll a focused field iOS has brought short of the keyboard.
 *
 * iOS scrolls the caret's line (for a one-line field, the whole field) down to the keyboard's top
 * as it reads it, which is the window's drop below the real one: the field needs up to the drop
 * more, never more, and nothing once it ends above the keys. JavaScript has the field's frame and
 * not the caret's, so a field taller than the room it is given moves the drop at most, as the
 * caret would need.
 */
export function focusedFieldShortfall({ fieldBottom, keyboardTop, drop }: {
  /** The focused field's lower edge, in the window's coordinates, after iOS's own scroll. */
  fieldBottom: number;
  /** The keyboard's top in the window's coordinates. */
  keyboardTop: number;
  /** `windowDropBelowScreen`. */
  drop: number;
}) {
  if (!(drop > 0)) return 0;
  return Math.min(drop, Math.max(0, fieldBottom - keyboardTop));
}

/** Edge insets as a scroll view takes them. */
export type EdgeInsets = { top?: number; left?: number; bottom?: number; right?: number };

/**
 * A scroll view's insets with the keyboard's room at the bottom: the larger of its own and the
 * keyboard's, as React Native's native half combines them. Its own come back unchanged (so `undefined`
 * stays `undefined`) while there is no room to add.
 */
export function insetsWithKeyboard(insets: EdgeInsets | undefined, keyboardInset: number): EdgeInsets | undefined {
  if (!(keyboardInset > 0)) return insets;
  return {
    top: insets?.top ?? 0,
    left: insets?.left ?? 0,
    right: insets?.right ?? 0,
    bottom: Math.max(insets?.bottom ?? 0, keyboardInset),
  };
}

/** What the correction reads of one scroll view and does to it, each at the moment it asks. */
export type WindowedKeyboardScrollView = {
  /** Its lower edge in the window's coordinates, when it can be measured. */
  frameBottom: () => number | undefined;
  /** The focused field's lower edge in the window's coordinates, when the field with the focus is inside this scroll view. */
  focusedFieldBottom: () => number | undefined;
  /** How far it is scrolled now. */
  scrollOffset: () => number | undefined;
  scrollTo: (offset: number) => void;
  /** The bottom inset it is given over iOS's own; 0 takes the correction away. */
  setKeyboardInset: (inset: number) => void;
};

/**
 * Hears React Native's keyboard events for one scroll view that carries
 * `automaticallyAdjustKeyboardInsets`, gives it the inset iOS leaves short, and finishes the scroll
 * to its focused field; returns what stops hearing them. iOS only: the prop does nothing on Android.
 *
 * `keyboardWillShow` sets the inset, early enough to be in place when the keys land. The focused field
 * waits for `keyboardDidShow`, once iOS's own scroll has been made and its offset has reached the
 * shadow tree that `scrollOffset` reads: the shortfall is measured from where iOS left it. It runs in
 * that event's listener with nothing deferred, so a surface that brings more into view at the same
 * event, the sign-in wall's `useKeyboardShown`, subscribes after and moves last. The `will` event is
 * read again at `did`, for a scroll view mounted between the two.
 *
 * Nothing changes where the window has no drop: an iPhone, an iPad app that fills the screen.
 */
export function correctWindowedKeyboardInset({ keyboard, windowHeight, screenHeight, scrollView }: {
  keyboard: ReportedKeyboardApi;
  /** The app window's height now, in points. */
  windowHeight: () => number | undefined;
  /** The screen's height now, in points, in the interface's orientation. */
  screenHeight: () => number | undefined;
  scrollView: WindowedKeyboardScrollView;
}) {
  let given = 0;
  const give = (inset: number) => {
    if (inset === given) return;
    given = inset;
    scrollView.setKeyboardInset(inset);
  };
  const dropOf = (frame: KeyboardFrame) => windowDropBelowScreen(frame, windowHeight(), screenHeight());
  const fit = (frame: KeyboardFrame) => {
    const drop = dropOf(frame);
    const bottom = drop > 0 && frame.screenY !== undefined ? scrollView.frameBottom() : undefined;
    give(bottom === undefined || frame.screenY === undefined ? 0 : keyboardOverlapOfFrame(bottom, frame.screenY));
    return drop;
  };

  const subscriptions = [
    keyboard.addListener('keyboardWillShow', (event) => {
      fit(event.endCoordinates);
    }),
    keyboard.addListener('keyboardDidShow', (event) => {
      const drop = fit(event.endCoordinates);
      const keyboardTop = event.endCoordinates.screenY;
      if (!(drop > 0) || keyboardTop === undefined) return;
      const fieldBottom = scrollView.focusedFieldBottom();
      const offset = scrollView.scrollOffset();
      if (fieldBottom === undefined || offset === undefined) return;
      const shortfall = focusedFieldShortfall({ fieldBottom, keyboardTop, drop });
      if (shortfall > 0) scrollView.scrollTo(offset + shortfall);
    }),
    keyboard.addListener('keyboardWillHide', () => give(0)),
  ];

  return () => {
    for (const subscription of subscriptions) subscription.remove();
  };
}
