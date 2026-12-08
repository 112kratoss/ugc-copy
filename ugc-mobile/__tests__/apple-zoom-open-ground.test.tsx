(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The reel's black on a reel UIKit's zoom opened (`AppleZoomOpenGround`,
 * components/apple-zoom-progress.ios.tsx): clear as the push begins, so the
 * picture is seen growing out of its tile, coming in between 0.5 and 0.85 of
 * the push's progress, and whole from the end of the push on, through a close
 * begun before then, and at a 700 ms deadline whatever the transition reports.
 * On Expo SDK 58 the black had come up solid with the reel's first frames,
 * round a picture still the tile's size (2026-12-09).
 */

type TransitionEvent = { data?: { closing?: boolean } };
type Interpolation = { inputRange: number[]; outputRange: number[]; extrapolate?: string };
type FakeNode = { __getValue: () => number; interpolate: (config: Interpolation) => FakeNode };
type FakeValue = FakeNode & { setValue: (value: number) => void; config?: { useNativeDriver?: boolean } };

// React Native's Animated, reduced to what the ground uses: values, their sum
// and their interpolations, each read back as the native driver works it out
// every frame, with no render in between.
const animated = vi.hoisted(() => {
  function node(read: () => number): FakeNode {
    return {
      __getValue: read,
      interpolate: ({ inputRange: [x0, x1], outputRange: [y0, y1], extrapolate }) => node(() => {
        const share = (read() - x0) / (x1 - x0);
        return y0 + (y1 - y0) * (extrapolate === 'clamp' ? Math.min(1, Math.max(0, share)) : share);
      }),
    };
  }
  function value(initial: number, config?: { useNativeDriver?: boolean }): FakeValue {
    let current = initial;
    return { ...node(() => current), config, setValue: (next: number) => { current = next; } };
  }
  return {
    node,
    value,
    /** The values the ground made itself. */
    made: [] as FakeValue[],
    /** What each render of its `Animated.View` was given. */
    drawn: [] as Array<{ style: unknown; pointerEvents?: string }>,
    /** The push's progress and whether it is a close, which react-native-screens drives from UIKit's transition. */
    transition: { progress: value(0), closing: value(0), goingForward: value(1) },
  };
});

// The navigator, as the reel sees it: its events fired from the test.
const navigation = vi.hoisted(() => {
  const listeners = new Map<string, Set<(event: TransitionEvent) => void>>();
  return {
    listeners,
    addListener(type: string, listener: (event: TransitionEvent) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
      return () => listeners.get(type)?.delete(listener);
    },
    emit(type: string, data?: TransitionEvent['data']) {
      listeners.get(type)?.forEach((listener) => listener({ data }));
    },
    listening: () => [...listeners.values()].reduce((count, set) => count + set.size, 0),
  };
});

vi.mock('expo-router', () => ({ useNavigation: () => navigation }));
vi.mock('react-native', () => ({
  Animated: {
    Value: function Value(initial: number, config?: { useNativeDriver?: boolean }) {
      const made = animated.value(initial, config);
      animated.made.push(made);
      return made;
    },
    add: (a: FakeNode, b: FakeNode) => animated.node(() => a.__getValue() + b.__getValue()),
    View: ({ style, pointerEvents, children }: { style: unknown; pointerEvents?: string; children?: React.ReactNode }) => {
      animated.drawn.push({ style, pointerEvents });
      return children;
    },
  },
  StyleSheet: { absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } },
}));
vi.mock('react-native-screens', () => ({ useTransitionProgress: () => animated.transition }));

import {
  AppleZoomOpenGround,
  OPEN_GROUND_DEADLINE_MS,
  OPEN_GROUND_FROM,
  OPEN_GROUND_TO,
} from '../components/apple-zoom-progress.ios';

const mounted: renderer.ReactTestRenderer[] = [];

afterEach(() => {
  mounted.splice(0).forEach((tree) => renderer.act(() => tree.unmount()));
  navigation.listeners.clear();
  animated.made.length = 0;
  animated.drawn.length = 0;
  animated.transition.progress.setValue(0);
  animated.transition.closing.setValue(0);
  vi.useRealTimers();
});

function mountGround() {
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(<AppleZoomOpenGround>black</AppleZoomOpenGround>);
  });
  mounted.push(tree);
  return tree;
}

function drawn() {
  const last = animated.drawn.at(-1);
  if (!last) throw new Error('The ground drew nothing.');
  return last;
}

/** The black's opacity this frame. */
function opacity() {
  const styles = drawn().style as Array<Record<string, unknown>>;
  const entry = styles.find((style) => 'opacity' in style);
  if (!entry) throw new Error('The ground has no opacity.');
  return (entry.opacity as FakeNode).__getValue();
}

const push = (value: number) => animated.transition.progress.setValue(value);
const fire = (type: string, data?: TransitionEvent['data']) => renderer.act(() => navigation.emit(type, data));
const wait = (ms: number) => renderer.act(() => { vi.advanceTimersByTime(ms); });

describe('the reel\'s black under UIKit\'s zoom', () => {
  // Tuned on film on the iPhone 17 Pro simulator, 2026-12-09: 0.5 is some 65 ms
  // into the push, 0.85 about 130 ms, when the picture is nearly full size.
  it('comes in over the push\'s middle, once the picture has grown', () => {
    expect([OPEN_GROUND_FROM, OPEN_GROUND_TO, OPEN_GROUND_DEADLINE_MS]).toEqual([0.5, 0.85, 700]);
  });

  it('draws the black it is given over the whole screen, taking no touch', () => {
    const tree = mountGround();
    expect(tree.toJSON()).toBe('black');
    expect(drawn().pointerEvents).toBe('none');
    expect(drawn().style).toContainEqual({ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 });
  });

  // React Native's `Animated.View` keys its animated props on every prop it is
  // given, children included: a child element it had not seen made it swap the
  // view's animated props for new ones, which puts the opacity back to its
  // default for a frame, mid-push (review of #1054).
  it('draws a new black without drawing the view that fades it again', () => {
    const tree = mountGround();
    renderer.act(() => tree.update(<AppleZoomOpenGround>grey</AppleZoomOpenGround>));
    expect(tree.toJSON()).toBe('grey');
    expect(animated.drawn).toHaveLength(1);
  });

  it('is clear as the push begins, so the picture is seen growing out of its tile', () => {
    mountGround();
    expect(opacity()).toBe(0);
    push(OPEN_GROUND_FROM);
    expect(opacity()).toBe(0);
  });

  it('comes in between the two shares of the push\'s progress', () => {
    mountGround();
    push((OPEN_GROUND_FROM + OPEN_GROUND_TO) / 2);
    expect(opacity()).toBeCloseTo(0.5);
    push(OPEN_GROUND_TO);
    expect(opacity()).toBe(1);
    push(1);
    expect(opacity()).toBe(1);
  });

  it('is not brought in by the push\'s own start', () => {
    mountGround();
    fire('transitionStart', { closing: false });
    expect(opacity()).toBe(0);
  });

  it('is whole once the push is over, through every later transition, whose progress starts again at 0', () => {
    mountGround();
    push(1);
    fire('transitionEnd', { closing: false });
    push(0);
    expect(opacity()).toBe(1);
    // A screen pushed over the reel, and popped off it.
    fire('transitionStart', { closing: true });
    fire('transitionEnd', { closing: true });
    fire('transitionStart', { closing: false });
    push(0.2);
    expect(opacity()).toBe(1);
  });

  it('is whole through a close, however little of the push had run', () => {
    mountGround();
    push(0.2);
    animated.transition.closing.setValue(1);
    expect(opacity()).toBe(1);
  });

  it('stays whole once a close has begun before the push was over, the close let go of included', () => {
    mountGround();
    push(0.3);
    fire('transitionStart', { closing: true });
    expect(opacity()).toBe(1);
    push(0);
    fire('gestureCancel');
    expect(opacity()).toBe(1);
  });

  it('is whole at the deadline when the transition reports nothing', () => {
    vi.useFakeTimers();
    mountGround();
    wait(OPEN_GROUND_DEADLINE_MS - 1);
    expect(opacity()).toBe(0);
    wait(1);
    expect(opacity()).toBe(1);
  });

  // A value changed from JS before it is native reaches the view through
  // `setNativeProps` on Fabric, and is put back over what the native driver
  // draws at every later layout (.claude/rules/mobile-runtime.md).
  it('makes its own value native from the start', () => {
    mountGround();
    expect(animated.made).toHaveLength(1);
    expect(animated.made[0].config).toEqual({ useNativeDriver: true });
  });

  it('stops listening, and drops its deadline, when the reel goes', () => {
    vi.useFakeTimers();
    mountGround();
    const tree = mounted.pop()!;
    expect(navigation.listening()).toBe(2);
    renderer.act(() => tree.unmount());
    expect(navigation.listening()).toBe(0);
    wait(OPEN_GROUND_DEADLINE_MS);
    expect(animated.made[0].__getValue()).toBe(0);
  });
});
