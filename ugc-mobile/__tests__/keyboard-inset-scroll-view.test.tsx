import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The windowed iPad of PR 1065's check (2026-12-11): a 931 pt window 67 pt below the top of a 1180 pt
// screen, whose 337 pt keyboard React Native reports with its top at 776 in the window.
const native = vi.hoisted(() => ({
  os: 'ios',
  listeners: new Map<string, Set<(event: unknown) => void>>(),
  focused: undefined as unknown,
  host: undefined as Record<string, unknown> | undefined,
  /** Each scroll asked of the view, with the bottom inset it had when asked. */
  scrolls: [] as Array<{ y: number; animated: boolean; inset?: number }>,
}));

vi.mock('react-native', async () => {
  const { Component, createElement } = await import('react');
  /** React Native's ScrollView as Fabric hands it out: the class, whose native ref is a DOM-like element. */
  class ScrollView extends Component<Record<string, unknown>> {
    getNativeScrollRef() {
      return native.host;
    }
    scrollTo(options: { y: number; animated: boolean }) {
      native.scrolls.push({ ...options, inset: (this.props.contentInset as { bottom?: number } | undefined)?.bottom });
    }
    render() {
      return createElement('RCTScrollView', this.props);
    }
  }
  return {
    Platform: {
      get OS() {
        return native.os;
      },
    },
    Keyboard: {
      addListener: (name: string, listener: (event: unknown) => void) => {
        const named = native.listeners.get(name) ?? new Set();
        named.add(listener);
        native.listeners.set(name, named);
        return { remove: () => named.delete(listener) };
      },
    },
    Dimensions: { get: (which: string) => ({ height: which === 'window' ? 931 : 1180 }) },
    ScrollView,
    TextInput: { State: { currentlyFocusedInput: () => native.focused } },
  };
});

import { KeyboardInsetScrollView } from '../components/keyboard-aware';

type Measure = (callback: (x: number, y: number, width: number, height: number) => void) => void;

/** A Fabric element: measured in the call, with the shadow tree's copy of the offset and sizes; `inside` answers `contains`. */
function fabricElement({ y, height, scrollTop = 0, scrollHeight = 1200, inside = true }: {
  y: number;
  height: number;
  scrollTop?: number;
  scrollHeight?: number;
  inside?: boolean;
}) {
  const measureInWindow: Measure = (callback) => callback(0, y, 492, height);
  return { measureInWindow, scrollTop, scrollHeight, clientHeight: height, contains: () => inside };
}

function emit(name: string, screenY?: number, height = 337) {
  renderer.act(() => {
    for (const listener of native.listeners.get(name) ?? []) listener({ endCoordinates: { height, screenY } });
  });
}

function listening() {
  return [...native.listeners.values()].reduce((sum, named) => sum + named.size, 0);
}

function draw(element: React.ReactElement) {
  let tree: renderer.ReactTestRenderer | undefined;
  renderer.act(() => {
    tree = renderer.create(element);
  });
  const scrollView = () => tree!.root.findByType('RCTScrollView' as unknown as React.ElementType);
  return { tree: tree!, scrollView };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  native.os = 'ios';
  native.listeners.clear();
  native.focused = undefined;
  native.host = undefined;
  native.scrolls = [];
});

describe('KeyboardInsetScrollView', () => {
  it('carries the keys’ whole room as its insets and scrolls the focused field above them', () => {
    const { scrollView } = draw(<KeyboardInsetScrollView contentInset={{ top: 4 }} />);
    expect(scrollView().props.automaticallyAdjustKeyboardInsets).toBe(true);
    expect(scrollView().props.contentInset).toEqual({ top: 4 });
    native.host = fabricElement({ y: 0, height: 931 });
    native.focused = fabricElement({ y: 800, height: 44 });

    emit('keyboardWillShow', 776);
    // iOS reads 931 − 843 = 88; the keys reach 155 into the frame.
    expect(scrollView().props.contentInset).toEqual({ top: 4, left: 0, right: 0, bottom: 155 });
    expect(scrollView().props.scrollIndicatorInsets).toEqual({ top: 0, left: 0, right: 0, bottom: 155 });

    emit('keyboardDidShow', 776);
    // The field's bottom 15 pt above the keys' top: 800 + 44 + 15 − 776.
    expect(native.scrolls).toEqual([{ y: 83, animated: true, inset: 155 }]);

    emit('keyboardWillHide', 931);
    renderer.act(() => {
      vi.advanceTimersByTime(34);
    });
    expect(scrollView().props.contentInset).toEqual({ top: 4 });
    expect(scrollView().props.scrollIndicatorInsets).toBeUndefined();
  });

  it('scrolls a form mounted during the keys’ slide at once, and the rest of the way once its inset is on it', () => {
    const { scrollView } = draw(<KeyboardInsetScrollView />);
    native.host = fabricElement({ y: 0, height: 931 });
    native.focused = fabricElement({ y: 1100, height: 44 });
    // Only the did event reaches it, which gives the inset. The scroll sent with the event stops at
    // the end the view allows without it (1200 − 931 = 269), short of 1100 + 44 + 15 − 776 = 383.
    emit('keyboardDidShow', 776);
    expect(scrollView().props.contentInset).toEqual({ top: 0, left: 0, right: 0, bottom: 155 });
    expect(native.scrolls).toEqual([
      { y: 383, animated: true, inset: undefined },
      { y: 383, animated: true, inset: 155 },
    ]);
  });

  it('leaves a field in another scroll view alone, and takes nothing from a view Fabric cannot measure', () => {
    const { scrollView } = draw(<KeyboardInsetScrollView />);
    // The scroll view says the focused field is not among its own.
    native.host = fabricElement({ y: 0, height: 931, inside: false });
    native.focused = fabricElement({ y: 800, height: 44 });
    emit('keyboardWillShow', 776);
    emit('keyboardDidShow', 776);
    expect(native.scrolls).toEqual([]);
    expect(scrollView().props.contentInset).toEqual({ top: 0, left: 0, right: 0, bottom: 155 });

    // Fabric answers a view it cannot measure with zeros, at once.
    const unmeasured = draw(<KeyboardInsetScrollView />);
    const zeros: Measure = (callback) => callback(0, 0, 0, 0);
    native.host = { ...fabricElement({ y: 0, height: 931 }), measureInWindow: zeros };
    emit('keyboardWillShow', 776);
    emit('keyboardDidShow', 776);
    expect(unmeasured.scrollView().props.contentInset).toBeUndefined();
  });

  it('keeps iOS’s own inset in a native sheet and on Android, and hands its ref on', () => {
    const ref = vi.fn();
    draw(<KeyboardInsetScrollView inNativeSheet ref={ref} />);
    expect(listening()).toBe(0);
    expect(ref).toHaveBeenCalledWith(expect.objectContaining({ scrollTo: expect.any(Function) }));

    native.os = 'android';
    const { tree } = draw(<KeyboardInsetScrollView />);
    expect(listening()).toBe(0);
    renderer.act(() => tree.unmount());
  });

  it('stops hearing the keyboard once it is gone', () => {
    const { tree } = draw(<KeyboardInsetScrollView />);
    expect(listening()).toBe(4);
    renderer.act(() => tree.unmount());
    expect(listening()).toBe(0);
  });
});
