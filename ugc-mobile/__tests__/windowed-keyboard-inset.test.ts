import { describe, expect, it, vi } from 'vitest';

import type { ReportedKeyboardApi, ReportedKeyboardEvent } from '../lib/keyboard';
import {
  correctWindowedKeyboardInset,
  focusedFieldShortfall,
  insetsWithKeyboard,
  keyboardOverlapOfFrame,
  windowDropBelowScreen,
} from '../lib/windowed-keyboard-inset';

// The iPad Air 11 (M3) simulator in landscape, iPadOS 26.4 (C7, 2026-12-05): a 1180 × 820 screen and
// a 422 pt keyboard, whose top React Native reported at 308 in a 620 × 525 window about 90 pt below
// the screen's top, and at 398 in a window at the top and full screen (Finding 6).
const SCREEN = 820;
const KEYBOARD = 422;
const WINDOWED = { height: 525, keyboardTop: 308 };

describe('windowDropBelowScreen', () => {
  it('reads the window’s drop from a docked keyboard', () => {
    expect(windowDropBelowScreen({ height: KEYBOARD, screenY: WINDOWED.keyboardTop }, WINDOWED.height, SCREEN)).toBe(90);
  });

  it('is nothing where the window starts at the screen’s top', () => {
    expect(windowDropBelowScreen({ height: KEYBOARD, screenY: 398 }, 777, SCREEN)).toBe(0); // a window at the top
    expect(windowDropBelowScreen({ height: KEYBOARD, screenY: 398 }, SCREEN, SCREEN)).toBe(0); // full screen
    expect(windowDropBelowScreen({ height: 336, screenY: 508 }, 844, 844)).toBe(0); // an iPhone
    expect(windowDropBelowScreen({ height: 336, screenY: 508.4 }, 844, 844)).toBe(0); // rounding
  });

  it('reads nothing from a keyboard that is not docked or not there', () => {
    // A floating keyboard ends inside the window: no drop puts it at the screen's bottom.
    expect(windowDropBelowScreen({ height: 260, screenY: 200 }, WINDOWED.height, SCREEN)).toBe(0);
    expect(windowDropBelowScreen({ height: 0, screenY: WINDOWED.keyboardTop }, WINDOWED.height, SCREEN)).toBe(0);
    expect(windowDropBelowScreen({ height: KEYBOARD }, WINDOWED.height, SCREEN)).toBe(0);
    expect(windowDropBelowScreen({ height: KEYBOARD, screenY: WINDOWED.keyboardTop }, undefined, SCREEN)).toBe(0);
    expect(windowDropBelowScreen({ height: KEYBOARD, screenY: WINDOWED.keyboardTop }, WINDOWED.height, undefined)).toBe(0);
  });
});

describe('keyboardOverlapOfFrame and focusedFieldShortfall', () => {
  it('gives a scroll view the overlap with its own frame', () => {
    // A scroll view to the window's bottom: iOS gave 525 − 398 = 127 where 217 was needed.
    expect(keyboardOverlapOfFrame(WINDOWED.height, WINDOWED.keyboardTop)).toBe(217);
    // One that stops above the keys needs none.
    expect(keyboardOverlapOfFrame(300, WINDOWED.keyboardTop)).toBe(0);
  });

  it('finishes iOS’s scroll to the focused field, by the drop at most', () => {
    // iOS left a one-line field ending at the keyboard's top as it read it, 90 pt down.
    expect(focusedFieldShortfall({ fieldBottom: 398, keyboardTop: 308, drop: 90 })).toBe(90);
    // A field iOS did not move, partly under the keys.
    expect(focusedFieldShortfall({ fieldBottom: 340, keyboardTop: 308, drop: 90 })).toBe(32);
    // A multi-line field taller than the room: the caret needed the drop, not the field's whole length.
    expect(focusedFieldShortfall({ fieldBottom: 900, keyboardTop: 308, drop: 90 })).toBe(90);
    // Already above the keys, or no drop at all.
    expect(focusedFieldShortfall({ fieldBottom: 280, keyboardTop: 308, drop: 90 })).toBe(0);
    expect(focusedFieldShortfall({ fieldBottom: 450, keyboardTop: 398, drop: 0 })).toBe(0);
  });
});

describe('insetsWithKeyboard', () => {
  it('adds the keyboard’s room as the native half does, and nothing without it', () => {
    expect(insetsWithKeyboard(undefined, 0)).toBeUndefined();
    const own = { top: 4, bottom: 12 };
    expect(insetsWithKeyboard(own, 0)).toBe(own);
    expect(insetsWithKeyboard(undefined, 217)).toEqual({ top: 0, left: 0, right: 0, bottom: 217 });
    expect(insetsWithKeyboard(own, 217)).toEqual({ top: 4, left: 0, right: 0, bottom: 217 });
    expect(insetsWithKeyboard({ bottom: 300 }, 217)).toEqual({ top: 0, left: 0, right: 0, bottom: 300 });
  });
});

function fakeKeyboard() {
  const listeners = new Map<string, Set<(event: ReportedKeyboardEvent) => void>>();
  const keyboard: ReportedKeyboardApi = {
    addListener: (name, listener) => {
      const named = listeners.get(name) ?? new Set();
      named.add(listener);
      listeners.set(name, named);
      return { remove: () => named.delete(listener) };
    },
  };
  const emit = (name: string, screenY?: number, height = KEYBOARD) => {
    for (const listener of listeners.get(name) ?? []) listener({ endCoordinates: { height, screenY } });
  };
  return { keyboard, emit, count: () => [...listeners.values()].reduce((sum, named) => sum + named.size, 0) };
}

function scrollViewAt({ frameBottom = WINDOWED.height, fieldBottom, offset = 120 }: {
  frameBottom?: number;
  fieldBottom?: number;
  offset?: number;
} = {}) {
  return {
    frameBottom: vi.fn(() => frameBottom),
    focusedFieldBottom: vi.fn(() => fieldBottom),
    scrollOffset: vi.fn(() => offset),
    scrollTo: vi.fn(),
    setKeyboardInset: vi.fn(),
  };
}

describe('correctWindowedKeyboardInset', () => {
  const windowed = { windowHeight: () => WINDOWED.height, screenHeight: () => SCREEN };

  it('gives the window’s scroll views their whole overlap and finishes the field’s scroll', () => {
    const { keyboard, emit } = fakeKeyboard();
    const scrollView = scrollViewAt({ fieldBottom: 398 });
    correctWindowedKeyboardInset({ keyboard, ...windowed, scrollView });

    emit('keyboardWillShow', WINDOWED.keyboardTop);
    expect(scrollView.setKeyboardInset).toHaveBeenLastCalledWith(217);
    expect(scrollView.scrollTo).not.toHaveBeenCalled();

    emit('keyboardDidShow', WINDOWED.keyboardTop);
    expect(scrollView.scrollTo).toHaveBeenCalledWith(210);
    // The same inset heard again is not given again.
    expect(scrollView.setKeyboardInset).toHaveBeenCalledTimes(1);

    emit('keyboardWillHide', 820);
    expect(scrollView.setKeyboardInset).toHaveBeenLastCalledWith(0);
  });

  it('leaves a field already above the keys, and one in another scroll view, where it is', () => {
    const { keyboard, emit } = fakeKeyboard();
    const above = scrollViewAt({ fieldBottom: 280 });
    const elsewhere = scrollViewAt({ fieldBottom: undefined });
    correctWindowedKeyboardInset({ keyboard, ...windowed, scrollView: above });
    correctWindowedKeyboardInset({ keyboard, ...windowed, scrollView: elsewhere });

    emit('keyboardWillShow', WINDOWED.keyboardTop);
    emit('keyboardDidShow', WINDOWED.keyboardTop);
    expect(above.scrollTo).not.toHaveBeenCalled();
    expect(elsewhere.scrollTo).not.toHaveBeenCalled();
    // Both still get their room.
    expect(above.setKeyboardInset).toHaveBeenLastCalledWith(217);
    expect(elsewhere.setKeyboardInset).toHaveBeenLastCalledWith(217);
  });

  it('changes nothing on an iPhone or an iPad app that fills the screen', () => {
    for (const [windowHeight, screenHeight, keyboardTop, keyboardHeight] of [[844, 844, 508, 336], [SCREEN, SCREEN, 398, KEYBOARD], [777, SCREEN, 398, KEYBOARD]]) {
      const { keyboard, emit } = fakeKeyboard();
      const scrollView = scrollViewAt({ frameBottom: windowHeight, fieldBottom: windowHeight });
      correctWindowedKeyboardInset({ keyboard, windowHeight: () => windowHeight, screenHeight: () => screenHeight, scrollView });
      emit('keyboardWillShow', keyboardTop, keyboardHeight);
      emit('keyboardDidShow', keyboardTop, keyboardHeight);
      emit('keyboardWillHide', screenHeight, keyboardHeight);
      expect(scrollView.setKeyboardInset).not.toHaveBeenCalled();
      expect(scrollView.scrollTo).not.toHaveBeenCalled();
      expect(scrollView.frameBottom).not.toHaveBeenCalled();
    }
  });

  it('takes the room away when the window moves to the screen’s top with the keys up', () => {
    const { keyboard, emit } = fakeKeyboard();
    const scrollView = scrollViewAt();
    let windowHeight = WINDOWED.height;
    correctWindowedKeyboardInset({ keyboard, windowHeight: () => windowHeight, screenHeight: () => SCREEN, scrollView });
    emit('keyboardWillShow', WINDOWED.keyboardTop);
    expect(scrollView.setKeyboardInset).toHaveBeenLastCalledWith(217);
    windowHeight = SCREEN;
    emit('keyboardWillShow', 398);
    expect(scrollView.setKeyboardInset).toHaveBeenLastCalledWith(0);
  });

  it('gives a scroll view mounted between the will and did events its room at the second', () => {
    const { keyboard, emit } = fakeKeyboard();
    const scrollView = scrollViewAt({ fieldBottom: 300 });
    correctWindowedKeyboardInset({ keyboard, ...windowed, scrollView });
    emit('keyboardDidShow', WINDOWED.keyboardTop);
    expect(scrollView.setKeyboardInset).toHaveBeenCalledWith(217);
    expect(scrollView.scrollTo).not.toHaveBeenCalled();
  });

  it('skips what it cannot measure, and stops hearing the keyboard when asked', () => {
    const { keyboard, emit, count } = fakeKeyboard();
    const scrollView = { ...scrollViewAt({ fieldBottom: 398 }), frameBottom: vi.fn(() => undefined), scrollOffset: vi.fn(() => undefined) };
    const stop = correctWindowedKeyboardInset({ keyboard, ...windowed, scrollView });
    emit('keyboardWillShow', WINDOWED.keyboardTop);
    emit('keyboardDidShow', WINDOWED.keyboardTop);
    expect(scrollView.setKeyboardInset).not.toHaveBeenCalled();
    expect(scrollView.scrollTo).not.toHaveBeenCalled();
    expect(count()).toBe(3);
    stop();
    expect(count()).toBe(0);
  });
});
