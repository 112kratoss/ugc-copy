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
 * How the two halves meet, read in that file: iOS's handler runs at UIKit's notification, before
 * React Native tells JavaScript, and gives the larger of its own reading and the `contentInset` prop;
 * a change of the prop then replaces the scroll view's inset outright, with no animation and no
 * scroll (`updateProps`). So once the correction gives an inset it holds the inset until the keys
 * have gone: it gives the keys' true overlap at every event, also where the window has come to the
 * screen's top meanwhile, and it never hands back less while they are up without first scrolling
 * the content back to where the smaller inset leaves its end (PR 1065's review, findings 1 and 5).
 *
 * Measured in Fabric's shadow tree, which places a native sheet (`RNSModalScreen`) and a React Native
 * `Modal` at their own origin: inside a sheet presented over part of the window the frame reads from
 * the sheet's top, and the scroll view takes iOS's inset alone (`KeyboardInsetScrollView`'s
 * `inNativeSheet`, Edit profile).
 *
 * Free of react-native imports: `components/keyboard-aware.tsx` hands in the keyboard and the scroll
 * view (`KeyboardInsetScrollView`), and the rules are tested here in Node.
 */

import type { ReportedKeyboardEvent } from './keyboard';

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

/** A view's upper and lower edges, in the window's coordinates. */
export type VerticalEdges = { top: number; bottom: number };

/**
 * React Native's room under a one-line field it scrolls up to the keys (`kSingleLineKeyboardBottomOffset`
 * in `RCTTextInputComponentView.mm`), kept under every field this correction scrolls.
 */
export const FOCUSED_FIELD_MARGIN = 15;

/**
 * Where to scroll so the focused field iOS left under the keys stands above them, as a scroll offset;
 * undefined where it needs no scroll.
 *
 * Worked in the content's coordinates. Fabric measures the field and reads the offset from one copy of
 * the shadow tree, which can trail iOS's own scroll by a frame when the focus moves with the keys up
 * (finding 3): in the content the field's place is the same whichever copy, and iOS's own scroll stops
 * short of this target by the window's drop at most, never past it, so a stale copy still scrolls to
 * the right place and never back.
 *
 * Only a field that fits in the room above the keys: iOS scrolls a multi-line field by its caret, which
 * JavaScript does not see, and moving a taller field's whole frame into view jumped the content by far
 * more than the drop and again at every later event (finding 4). Such a field keeps iOS's scroll.
 */
export function focusedFieldTarget({ field, scrollView, keyboardTop, offset }: {
  field: VerticalEdges;
  scrollView: VerticalEdges;
  /** The keyboard's top in the window's coordinates. */
  keyboardTop: number;
  /** How far the scroll view is scrolled, from the copy the edges were measured in. */
  offset: number;
}) {
  const room = keyboardTop - scrollView.top;
  if (!(room > 0) || field.bottom - field.top + FOCUSED_FIELD_MARGIN > room) return undefined;
  const target = field.bottom - scrollView.top + offset + FOCUSED_FIELD_MARGIN - room;
  return target > offset + 0.5 ? target : undefined;
}

/** How far a scroll view of this content and height can scroll with `inset` under its end. */
export function endOffset({ content, viewport }: { content: number; viewport: number }, inset: number) {
  return Math.max(0, content - viewport + inset);
}

/** Edge insets as a scroll view takes them. */
export type EdgeInsets = { top?: number; left?: number; bottom?: number; right?: number };

/**
 * The `contentInset` (or `scrollIndicatorInsets`) to render: the caller's, with the keyboard's room at
 * the bottom where it is more. The caller's come back unchanged (so `undefined` stays `undefined`)
 * while there is no room to add, which hands the inset back to iOS's own reading at its next keyboard
 * change; the change itself sets the scroll view to the caller's at once (see the file's comment).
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

/** React Native's keyboard events the correction hears (all iOS's). */
type WindowedKeyboardEventName = 'keyboardWillShow' | 'keyboardDidShow' | 'keyboardDidChangeFrame' | 'keyboardWillHide';

export type WindowedKeyboardApi = {
  addListener: (
    eventName: WindowedKeyboardEventName,
    listener: (event: ReportedKeyboardEvent) => void,
  ) => { remove: () => void };
  /** Whether React Native counts the keys up, and their frame from its last `keyboardDidShow`. */
  isVisible?: () => boolean;
  metrics?: () => KeyboardFrame | undefined;
};

/** What the correction reads of one scroll view and does to it, each at the moment it asks. */
export type WindowedKeyboardScrollView = {
  /** Its edges in the window's coordinates, when it can be measured. */
  frame: () => VerticalEdges | undefined;
  /** The focused field's edges in the window's coordinates, when the field with the focus is inside this scroll view. */
  focusedField: () => VerticalEdges | undefined;
  /** How far it is scrolled, from the copy of the tree `frame` and `focusedField` measure in. */
  scrollOffset: () => number | undefined;
  /** Its content's height and its own. */
  extent: () => { content: number; viewport: number } | undefined;
  scrollTo: (offset: number, animated: boolean) => void;
  /** The bottom inset it is given over its own; 0 gives the inset back to iOS. */
  setKeyboardInset: (inset: number) => void;
  /**
   * Runs `step` once the inset last given is on the scroll view (React's commit, then Fabric's mount),
   * at once where it already is.
   */
  afterInset?: (step: () => void) => void;
  /** The keyboard inset last put on the scroll view (mounted), which a scroll sent now is bounded by. */
  insetOnView?: () => number;
};

/** A will-hide is acted on this long after, so the will-show of a rotation, which follows at once, cancels it. */
export const HIDE_SETTLE_MS = 34;
/** UIKit's animated scroll runs about 0.3 s; a smaller inset is given once it has. */
export const SCROLL_SETTLE_MS = 400;
/** A scroll view not yet laid out at a will-show is measured again on the next frames, this many times. */
const MEASURE_ATTEMPTS = 3;
const FRAME_MS = 16;

export type CorrectionTimers = {
  setTimeout: (step: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

/**
 * Hears React Native's keyboard events for one scroll view that carries
 * `automaticallyAdjustKeyboardInsets`, gives it the inset iOS leaves short, and finishes the scroll to
 * its focused field; returns what stops hearing them. iOS only: the prop does nothing on Android.
 *
 * Nothing happens where the window has no drop (an iPhone, an iPad app that fills the screen) until the
 * correction has given an inset; from then it holds the inset until the keys have gone:
 *
 * - `keyboardWillShow` gives the keys' overlap with the scroll view, early enough to be in place when
 *   the keys land; a scroll view not laid out yet is measured again on the next frames. A scroll view
 *   that mounts with the keys already up, which neither iOS nor this heard come up (the sign-in wall
 *   opened over them), takes React Native's last reading of them the same way (finding 6).
 * - `keyboardDidShow` gives it again and scrolls the focused field the rest of the way. It does so in
 *   that event's listener, so a surface that brings more into view at the same event (the sign-in
 *   wall's `useKeyboardShown`) subscribes after and moves last. An inset not yet on the scroll view (one
 *   given first at this event, by a scroll view that mounted during the keys' slide, or at a will-show
 *   heard in the same turn) stops that scroll where the inset on the view ends (finding 8): once the new
 *   one is on, a field that needs more is taken the rest of the way, and only past the furthest any
 *   scroll before could reach, so never back over a surface's own (the re-review's nit 2).
 * - `keyboardDidChangeFrame` gives the overlap of keys that changed while up.
 * - `keyboardWillHide` waits `HIDE_SETTLE_MS` for the will-show of a rotation, then scrolls the content
 *   back to where it ends without the keys, animated as iOS's own would have been, and gives the inset
 *   back to iOS once that scroll has run. Any smaller inset is given the same way.
 */
export function correctWindowedKeyboardInset({
  keyboard,
  windowHeight,
  screenHeight,
  scrollView,
  timers = { setTimeout: (step, ms) => setTimeout(step, ms), clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) },
}: {
  keyboard: WindowedKeyboardApi;
  /** The app window's height now, in points. */
  windowHeight: () => number | undefined;
  /** The screen's height now, in points, in the interface's orientation. */
  screenHeight: () => number | undefined;
  scrollView: WindowedKeyboardScrollView;
  timers?: CorrectionTimers;
}) {
  /** idle: iOS's inset alone. holding: the correction's, while the keys are up. leaving: the keys are going. */
  let phase: 'idle' | 'holding' | 'leaving' = 'idle';
  let given = 0;
  let cancelLater: (() => void) | undefined;

  const cancel = () => {
    cancelLater?.();
    cancelLater = undefined;
  };
  const later = (step: () => void, ms: number) => {
    cancel();
    const handle = timers.setTimeout(() => {
      cancelLater = undefined;
      step();
    }, ms);
    cancelLater = () => timers.clearTimeout(handle);
  };

  const give = (inset: number) => {
    if (inset === given) return;
    given = inset;
    scrollView.setKeyboardInset(inset);
  };

  /** Gives `inset`; a smaller one only once the content no longer scrolls past where it leaves the end. */
  const settle = (inset: number, then?: () => void) => {
    const offset = inset < given ? scrollView.scrollOffset() : undefined;
    const extent = offset === undefined ? undefined : scrollView.extent();
    const end = extent ? endOffset(extent, inset) : undefined;
    if (offset !== undefined && end !== undefined && offset > end + 0.5) {
      scrollView.scrollTo(end, true);
      later(() => {
        give(inset);
        then?.();
      }, SCROLL_SETTLE_MS);
      return;
    }
    give(inset);
    then?.();
  };

  /** Gives the keys' overlap with the scroll view; false where it cannot be measured yet. */
  const fit = (keyboardTop: number | undefined) => {
    const frame = scrollView.frame();
    if (keyboardTop === undefined || !frame) return false;
    phase = 'holding';
    settle(keyboardOverlapOfFrame(frame.bottom, keyboardTop));
    return true;
  };

  /** Where iOS reads no drop and the correction holds nothing, the event is iOS's alone. */
  const takes = (event: ReportedKeyboardEvent) => {
    cancel();
    if (phase === 'leaving') phase = 'holding';
    const drop = windowDropBelowScreen(event.endCoordinates, windowHeight(), screenHeight());
    return { drop, taken: phase !== 'idle' || drop > 0 };
  };

  const willShow = (event: ReportedKeyboardEvent) => {
    if (!takes(event).taken) return;
    let attempts = 0;
    const attempt = () => {
      if (fit(event.endCoordinates.screenY) || attempts >= MEASURE_ATTEMPTS) return;
      attempts += 1;
      later(attempt, FRAME_MS);
    };
    attempt();
  };

  const subscriptions = [
    keyboard.addListener('keyboardWillShow', willShow),
    keyboard.addListener('keyboardDidShow', (event) => {
      // Holding already: the correction heard these keys come up, so iOS's own handler ran for this
      // scroll view with them too. One that mounted during their slide heard neither (finding 8).
      const heardKeys = phase !== 'idle';
      const { drop, taken } = takes(event);
      const keyboardTop = event.endCoordinates.screenY;
      const before = given;
      if (!taken || !fit(keyboardTop)) return;
      // A smaller inset is waiting on its scroll back; the field is above the keys at that end.
      if (cancelLater || !(drop > 0) || keyboardTop === undefined) return;
      const frame = scrollView.frame();
      const field = scrollView.focusedField();
      const offset = scrollView.scrollOffset();
      if (!frame || !field || offset === undefined) return;
      const target = focusedFieldTarget({ field, scrollView: frame, keyboardTop, offset });
      if (target === undefined) return;
      // Sent now, ahead of any later listener's scroll; the view stops it where its inset ends.
      scrollView.scrollTo(target, true);
      const mounted = scrollView.insetOnView?.();
      if (mounted === undefined ? !(given > before) : !(mounted < given)) return;
      // The furthest this scroll, or any other sent at this event, can reach: the end with the inset
      // on the view, which is the prop's or iOS's own reading at the will event, whichever is more.
      const iosReading = heardKeys ? keyboardOverlapOfFrame(frame.bottom, keyboardTop + drop) : 0;
      const extent = scrollView.extent();
      const reach = extent ? endOffset(extent, Math.max(mounted ?? before, iosReading)) : undefined;
      if (reach === undefined || !(target > reach + 0.5)) return;
      const rest = () => {
        if (phase === 'holding') scrollView.scrollTo(target, true);
      };
      if (scrollView.afterInset) scrollView.afterInset(rest);
      else later(rest, 2 * FRAME_MS);
    }),
    keyboard.addListener('keyboardDidChangeFrame', (event) => {
      if (phase !== 'holding' || cancelLater || !(event.endCoordinates.height > 0)) return;
      fit(event.endCoordinates.screenY);
    }),
    keyboard.addListener('keyboardWillHide', () => {
      // A will-show still measuring its scroll view: the keys are going before it gave anything
      // (the re-review's nit 1).
      if (phase === 'idle') cancel();
      if (phase !== 'holding') return;
      phase = 'leaving';
      later(() => settle(0, () => {
        phase = 'idle';
      }), HIDE_SETTLE_MS);
    }),
  ];

  if (keyboard.isVisible?.()) {
    const frame = keyboard.metrics?.();
    if (frame) willShow({ endCoordinates: frame });
  }

  return () => {
    cancel();
    for (const subscription of subscriptions) subscription.remove();
    // A correction started again (Fast Refresh, a hidden `<Activity>`) begins from iOS's inset, as the
    // view must too (finding 13).
    if (given !== 0) scrollView.setKeyboardInset(0);
  };
}
