import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as ReactNative from 'react-native';
import type { ScrollViewProps } from 'react-native';
import Animated, {
  KeyboardState,
  useAnimatedKeyboard,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { getKeyboardLift, isTrackerMotion, listenToReportedKeyboard, resolveKeyboardHeight } from '@/lib/keyboard';
import { correctWindowedKeyboardInset, insetsWithKeyboard, type VerticalEdges } from '@/lib/windowed-keyboard-inset';

/**
 * Keyboard avoidance that tracks the keyboard frame every frame.
 *
 * The pattern this replaces — `Keyboard.addListener('keyboardDidShow')` — only
 * fires once the keyboard has finished animating, so content snapped into place
 * after the fact. Apple's keyboard layout guide moves the interface *with* the
 * keyboard, and that difference is most of why a form feels native rather than
 * bolted on.
 *
 * `useAnimatedKeyboard` carries a deprecation notice pointing at
 * react-native-keyboard-controller. That library is a native module and would
 * force a dev-client rebuild; this hook is warning-free at runtime (the notice
 * is a JSDoc tag) and drives the same WindowInsetsAnimation on Android and
 * keyboard notifications on iOS. Revisit at the next native build.
 *
 * No Android translucency options are passed: this app renders edge-to-edge
 * (react-native-is-edge-to-edge is installed), and Reanimated ignores
 * `isStatusBarTranslucentAndroid` / `isNavigationBarTranslucentAndroid` in that
 * mode — it warns about them on every launch. Edge-to-edge already reports the
 * full inset, which is what the measurements on device confirmed.
 */

/** Matches the system keyboard closely enough that the two sources agree mid-flight. */
const FALLBACK_KEYBOARD_DURATION = 250;

/**
 * Focused component tests mock react-native down to the handful of exports they
 * render, and reading a missing one off the mock namespace throws rather than
 * yielding undefined — so these reads are guarded, same as `lib/motion`.
 */
function optionalNativeExport<T>(read: () => T) {
  try {
    return read();
  } catch {
    return undefined;
  }
}

const keyboardApi = optionalNativeExport(() => ReactNative.Keyboard);
const platformApi = optionalNativeExport(() => ReactNative.Platform);
const dimensionsApi = optionalNativeExport(() => ReactNative.Dimensions);

/**
 * What React Native's keyboard events say: a height, and whether the keyboard
 * was last reported hidden.
 *
 * The height is a back-stop for surfaces the animated tracker cannot see.
 * `useAnimatedKeyboard` reads the activity window's insets, which a few hosts
 * do not share. Callers take the larger of the two sources, so wherever the
 * animated tracker works it wins outright and this contributes nothing.
 *
 * The hidden flag covers the tracker's opposite failure: a keyboard that leaves
 * without a closing animation, which Android's tracker never notices (see
 * `resolveKeyboardHeight`). These events come from the window's own insets on
 * every layout, so they do. Measured on the Pixel 9a emulator with the model
 * picker, a Modal at the time, opened over the prompt's keyboard: the tracker
 * still read open at 336 while these events had already reported the hide.
 *
 * It is no rescue for an Android `Modal`. That window receives none of the
 * insets, and these JS events were first measured not arriving there either.
 * On the Pixel 9a emulator (API 36, 2026-10-05) they did arrive: an area
 * inside a Modal lifted, after the keyboard had stopped moving and 24dp short
 * (the navigation bar), where the tracker in the app's own window follows it
 * frame by frame by its whole height. See the note in comments-sheet for what
 * actually fixes that case.
 *
 * Deliberately not gated on Reduce Motion, unlike every other animation in the
 * app. That preference governs the app's own motion, not the system keyboard,
 * which slides in regardless; snapping the content while the keys animate
 * underneath would read as a glitch rather than as calm.
 */
function useReportedKeyboard() {
  // Whether the keyboard is down starts from what React Native's module last
  // heard, from any screen: an area that mounts with the keyboard already gone
  // hears no hide of its own, and the tracker may yet tell it an old height (see
  // `isTrackerMotion`). Only that flag is taken, never a height: one read now may
  // be a keyboard already leaving, whose hide this area may never hear. A module
  // mocked down to `addListener` answers undefined, which leaves the tracker to lead.
  const height = useSharedValue(0);
  const hidden = useSharedValue(keyboardApi?.isVisible?.() === false);

  useEffect(() => {
    if (!keyboardApi?.addListener) return;

    return listenToReportedKeyboard({
      keyboard: keyboardApi,
      ios: platformApi?.OS === 'ios',
      windowHeight: () => dimensionsApi?.get?.('window')?.height,
      onShow: (event) => {
        hidden.value = false;
        height.value = withTiming(event.endCoordinates.height, {
          duration: event.duration || FALLBACK_KEYBOARD_DURATION,
        });
      },
      onHide: (event) => {
        hidden.value = true;
        height.value = withTiming(0, {
          duration: event?.duration || FALLBACK_KEYBOARD_DURATION,
        });
      },
    });
  }, [height, hidden]);

  return { height, hidden };
}

/** The keyboard height a surface gives way to, resolved from both sources. */
function useKeyboardHeight() {
  const keyboard = useAnimatedKeyboard();
  const { height: reportedHeight, hidden: reportedHidden } = useReportedKeyboard();

  // Once the tracker moves again its frames are current, whatever the last event
  // said. Clearing on the UI thread means a show event that lands late (the JS thread
  // busy as the prompt takes focus) cannot drop the content behind the new keyboard.
  // "Moves" is a change of height in an animation's frame; an old height told again
  // outside one is not (`isTrackerMotion`). The state is asked only whether it is in
  // flight, never whether it has settled: it can be left unsettled for the rest of
  // the process (see `resolveKeyboardHeight`).
  useAnimatedReaction(
    () => ({
      height: keyboard.height.value,
      animating: keyboard.state.value === KeyboardState.OPENING || keyboard.state.value === KeyboardState.CLOSING,
    }),
    (now, before) => {
      if (isTrackerMotion({ height: now.height, previousHeight: before?.height ?? null, animating: now.animating })) {
        reportedHidden.value = false;
      }
    },
  );

  return useDerivedValue(() => resolveKeyboardHeight({
    trackedHeight: keyboard.height.value,
    reportedHeight: reportedHeight.value,
    reportedHidden: reportedHidden.value,
  }));
}

/**
 * Runs `onShown` each time the keyboard has finished coming up, while `enabled`:
 * for a surface that must bring more into view than the caret's line, which is
 * all iOS scrolls a scroll view to (the sign-in page's invite-code field, whose
 * Apply and lower edge stayed under the keys). With `useKeyboardHidden`, the
 * places outside the areas above that listen to the keyboard, kept here with them.
 */
export function useKeyboardShown(onShown: () => void, enabled = true) {
  const latest = useRef(onShown);
  useEffect(() => {
    latest.current = onShown;
  });
  useEffect(() => {
    if (!enabled || !keyboardApi?.addListener) return;
    const shown = keyboardApi.addListener('keyboardDidShow', () => latest.current());
    return () => shown.remove();
  }, [enabled]);
}

/**
 * Runs `onHidden` each time the keyboard has gone, while `enabled`: for what is
 * kept only while something is typed. On Android a field keeps the focus when
 * Back or the keyboard's own key puts the keyboard away, so its blur alone does
 * not say the typing is over (the result pane's held picture size, 2026-12-12).
 */
export function useKeyboardHidden(onHidden: () => void, enabled = true) {
  const latest = useRef(onHidden);
  useEffect(() => {
    latest.current = onHidden;
  });
  useEffect(() => {
    if (!enabled || !keyboardApi?.addListener) return;
    const hidden = keyboardApi.addListener('keyboardDidHide', () => latest.current());
    return () => hidden.remove();
  }, [enabled]);
}

export const KEYBOARD_AVOIDING_AREA_TEST_ID = 'keyboard-avoiding-area';

/**
 * Shrinks its own height by the keyboard, so whatever it wraps — usually a
 * ScrollView — ends above the keys rather than behind them.
 *
 * Shrinking the viewport rather than padding the content is the part that
 * matters. Extra bottom padding makes the covered region *reachable*, but
 * nothing *moves* the focused field, so a field near the end of a form stays
 * hidden while you type into it. A shorter viewport reproduces what
 * `android:windowSoftInputMode="adjustResize"` used to do for free: the
 * platform scrolls the focused input back into view. Android 15's forced
 * edge-to-edge stopped resizing the window, which is why forms began typing
 * blind, and iOS never resized the window in the first place.
 */
export function KeyboardAvoidingArea({
  children,
  reservedBottomInset = 0,
  iosScrollViewAdjustsInsets = false,
  followsKeyboard = true,
  style,
  testID = KEYBOARD_AVOIDING_AREA_TEST_ID,
}: {
  children: React.ReactNode;
  /** Bottom inset already excluded from this area, if it stops short of the screen edge. */
  reservedBottomInset?: number;
  /**
   * False while the surface in this area is arriving or leaving by a slide of
   * its own. The area then keeps the lift it has, none if it is mounted that
   * way, and takes the keyboard up again when this is true.
   *
   * A sheet that opens over the page's keyboard puts that keyboard away, and
   * so does one that closes with its own up: either way the keys are leaving
   * while the sheet slides. An area that follows them moves and resizes the
   * sheet at every frame of that slide, and the two do not add up to one
   * motion (Pixel 9a emulator films, 2026-10-05). Opened over a keyboard, a
   * plain panel came into view part-way up, sank 95dp and rose again; the
   * model picker did the same, and so did the Reference details sheet on
   * main (up, 55dp down, up). The same panel in a plain view, or in this area
   * held still, rose from behind the keys in one curve. Held still, a sheet
   * opens at its resting shape and leaves at the shape it had, as a Modal did.
   */
  followsKeyboard?: boolean;
  /**
   * Set when the wrapped scroll view is a `KeyboardInsetScrollView`, which
   * carries `automaticallyAdjustKeyboardInsets`: how iOS scrolls a focused
   * field back into view.
   *
   * The two mechanisms cancel rather than combine: that prop measures the
   * keyboard's overlap with the scroll view's *frame*, so a frame already
   * shrunk clear of the keyboard reports no overlap and iOS does nothing —
   * leaving the focused field hidden. Android is the reverse and needs the
   * shrink, so the platforms take different halves.
   */
  iosScrollViewAdjustsInsets?: boolean;
  style?: React.ComponentProps<typeof Animated.View>['style'];
  /** Stable handle for tests asserting a surface gives way to the keyboard. */
  testID?: string;
}) {
  const keyboardHeight = useKeyboardHeight();
  const deferToNativeInsets = iosScrollViewAdjustsInsets && platformApi?.OS === 'ios';

  const follows = useSharedValue(followsKeyboard);
  // The lift kept while the area is not following the keyboard; null while it is.
  const heldLift = useSharedValue<number | null>(followsKeyboard ? null : 0);
  useEffect(() => {
    follows.value = followsKeyboard;
  }, [follows, followsKeyboard]);
  // Taken on the UI thread, at the frame the surface starts to leave: the lift
  // it is kept at is the one the keyboard had given it by then.
  useAnimatedReaction(
    () => follows.value,
    (now, before) => {
      if (before === null || now === before) return;
      heldLift.value = now
        ? null
        : getKeyboardLift({ keyboardHeight: keyboardHeight.value, reservedBottomInset });
    },
  );

  const areaStyle = useAnimatedStyle(() => ({
    paddingBottom: deferToNativeInsets
      ? 0
      : heldLift.value ?? getKeyboardLift({ keyboardHeight: keyboardHeight.value, reservedBottomInset }),
  }));

  return (
    <Animated.View testID={testID} style={[{ flex: 1 }, style, areaStyle]}>
      {children}
    </Animated.View>
  );
}

/**
 * A host view as Fabric's element answers for it: React Native 0.88 makes every
 * one a DOM-like node, which the class typings this app reads do not declare.
 */
type HostElement = {
  measureInWindow?: (callback: (x: number, y: number, width: number, height: number) => void) => void;
  /** How far a scroll view is scrolled, from the shadow tree's copy of its offset. */
  scrollTop?: number;
  /** A scroll view's content height, and its own. */
  scrollHeight?: number;
  clientHeight?: number;
  contains?: (other: unknown) => boolean;
};

/**
 * A host view's edges in the window's coordinates. Fabric measures in the call
 * and answers a view it cannot measure (one no longer in the tree) with zeros,
 * so a view with no height counts as not measured, as does one a renderer would
 * answer later: nothing is corrected from either.
 */
function windowEdgesOf(view: HostElement | null | undefined) {
  let edges: VerticalEdges | undefined;
  view?.measureInWindow?.((_x, y, _width, height) => {
    if (height > 0) edges = { top: y, bottom: y + height };
  });
  return edges;
}

/**
 * The scroll view every form scrolls in, where `KeyboardAvoidingArea`'s
 * `iosScrollViewAdjustsInsets` leaves the keyboard to iOS: it carries
 * `automaticallyAdjustKeyboardInsets`, and puts back what that prop leaves
 * short in an iPad window below the screen's top (`lib/windowed-keyboard-inset.ts`):
 * the rest of the keyboard's room as its bottom inset, held until the keys have
 * gone, and the rest of the scroll to the focused field. On an iPhone, an iPad
 * app that fills the screen, in a native sheet and on Android it is that
 * ScrollView and nothing more.
 *
 * Use it in place of a ScrollView written with the prop, so every form gets the
 * correction (`__tests__/keyboard-avoidance-coverage.test.ts` holds it).
 */
export function KeyboardInsetScrollView({
  ref,
  contentInset,
  scrollIndicatorInsets,
  inNativeSheet = false,
  ...props
}: ScrollViewProps & {
  ref?: React.Ref<ReactNative.ScrollView>;
  /**
   * Drawn in a native sheet over part of the window (a route presented `modal`
   * or `formSheet`): Fabric measures inside it from the sheet's top, not the
   * window's, so the correction would be off by where the sheet stands. The
   * scroll view keeps iOS's own inset (PR 1065's review, finding 2).
   */
  inNativeSheet?: boolean;
}) {
  const scrollRef = useRef<ReactNative.ScrollView | null>(null);
  const [keyboardInset, setKeyboardInset] = useState(0);
  // The inset the correction last gave, the one on the view, and a scroll held until they agree.
  const givenInset = useRef(0);
  const mountedInset = useRef(0);
  const afterInset = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    if (inNativeSheet || platformApi?.OS !== 'ios' || !keyboardApi?.addListener) return;
    const host = () => scrollRef.current?.getNativeScrollRef?.() as HostElement | null | undefined;
    const stop = correctWindowedKeyboardInset({
      keyboard: keyboardApi,
      windowHeight: () => dimensionsApi?.get?.('window')?.height,
      screenHeight: () => dimensionsApi?.get?.('screen')?.height,
      scrollView: {
        frame: () => windowEdgesOf(host()),
        focusedField: () => {
          const field = optionalNativeExport(() => ReactNative.TextInput.State.currentlyFocusedInput()) as HostElement | null | undefined;
          return field && host()?.contains?.(field) ? windowEdgesOf(field) : undefined;
        },
        scrollOffset: () => host()?.scrollTop,
        extent: () => {
          const view = host();
          return view?.scrollHeight === undefined || view.clientHeight === undefined
            ? undefined
            : { content: view.scrollHeight, viewport: view.clientHeight };
        },
        scrollTo: (y, animated) => scrollRef.current?.scrollTo({ y, animated }),
        setKeyboardInset: (inset) => {
          givenInset.current = inset;
          setKeyboardInset(inset);
        },
        afterInset: (step) => {
          if (givenInset.current === mountedInset.current) step();
          else afterInset.current = step;
        },
        insetOnView: () => mountedInset.current,
      },
    });
    return () => {
      afterInset.current = undefined;
      stop();
    };
  }, [inNativeSheet]);

  // After the commit that carries the inset. Fabric queues that commit's mount
  // and a command sent from here in one queue, in that order
  // (`scheduleRenderingUpdate` in React Native's `Scheduler.cpp`), so the
  // scroll reaches a view that has the inset.
  useLayoutEffect(() => {
    mountedInset.current = keyboardInset;
    const step = afterInset.current;
    afterInset.current = undefined;
    step?.();
  }, [keyboardInset]);

  const attach = (node: ReactNative.ScrollView | null) => {
    scrollRef.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  };

  // Read here rather than at the top: tests mock react-native down to what they render.
  const ScrollView = ReactNative.ScrollView;
  return (
    <ScrollView
      {...props}
      // The caller's answer, or React Native's default written out (keyboard-taps-coverage.test.ts).
      keyboardShouldPersistTaps={props.keyboardShouldPersistTaps ?? 'never'}
      ref={attach}
      automaticallyAdjustKeyboardInsets
      contentInset={insetsWithKeyboard(contentInset, keyboardInset)}
      scrollIndicatorInsets={insetsWithKeyboard(scrollIndicatorInsets, keyboardInset)}
    />
  );
}

type LiftOptions = {
  /** Inset the bar already clears when the keyboard is closed. */
  reservedBottomInset?: number;
};

export function useKeyboardLiftStyle({ reservedBottomInset = 0 }: LiftOptions = {}) {
  const keyboardHeight = useKeyboardHeight();

  return useAnimatedStyle(() => ({
    transform: [
      {
        translateY: -getKeyboardLift({ keyboardHeight: keyboardHeight.value, reservedBottomInset }),
      },
    ],
  }));
}

/**
 * Wraps a bottom-pinned bar — a composer, a sticky submit — so it rides on top
 * of the keyboard instead of being buried by it. Use this rather than
 * `KeyboardAvoidingArea` when the element is absolutely positioned and so has
 * no height of its own to give up.
 */
export function KeyboardLift({
  children,
  reservedBottomInset = 0,
  style,
}: LiftOptions & {
  children: React.ReactNode;
  style?: React.ComponentProps<typeof Animated.View>['style'];
}) {
  const liftStyle = useKeyboardLiftStyle({ reservedBottomInset });

  return <Animated.View style={[style, liftStyle]}>{children}</Animated.View>;
}
