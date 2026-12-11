import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReportedKeyboardEvent } from '../lib/keyboard';
import {
  correctWindowedKeyboardInset,
  endOffset,
  FOCUSED_FIELD_MARGIN,
  focusedFieldTarget,
  HIDE_SETTLE_MS,
  insetsWithKeyboard,
  keyboardOverlapOfFrame,
  SCROLL_SETTLE_MS,
  type WindowedKeyboardApi,
  type WindowedKeyboardScrollView,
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

describe('keyboardOverlapOfFrame, focusedFieldTarget and endOffset', () => {
  it('gives a scroll view the overlap with its own frame', () => {
    // A scroll view to the window's bottom: iOS gave 525 − 398 = 127 where 217 was needed.
    expect(keyboardOverlapOfFrame(WINDOWED.height, WINDOWED.keyboardTop)).toBe(217);
    // One that stops above the keys needs none.
    expect(keyboardOverlapOfFrame(300, WINDOWED.keyboardTop)).toBe(0);
  });

  it('scrolls a field to the keys’ top less React Native’s margin, from any copy of the offset', () => {
    const scrollView = { top: 0, bottom: WINDOWED.height };
    // iOS left a one-line field 15 pt above the keyboard's top as it read it, 90 pt down.
    const field = { top: 339, bottom: 383 };
    expect(focusedFieldTarget({ field, scrollView, keyboardTop: WINDOWED.keyboardTop, offset: 200 })).toBe(200 + 90);
    // The same field read from a copy taken before iOS scrolled 60 pt: the same target in the content.
    expect(focusedFieldTarget({ field: { top: 399, bottom: 443 }, scrollView, keyboardTop: WINDOWED.keyboardTop, offset: 140 })).toBe(290);
    // Already clear of the keys, by the margin.
    expect(focusedFieldTarget({ field: { top: 200, bottom: 244 }, scrollView, keyboardTop: WINDOWED.keyboardTop, offset: 0 })).toBeUndefined();
    expect(focusedFieldTarget({ field: { top: 249, bottom: 293 }, scrollView, keyboardTop: WINDOWED.keyboardTop, offset: 0 })).toBeUndefined();
  });

  it('leaves a field taller than the room above the keys to iOS’s caret', () => {
    const scrollView = { top: 0, bottom: WINDOWED.height };
    expect(focusedFieldTarget({ field: { top: 100, bottom: 100 + 308 - FOCUSED_FIELD_MARGIN + 1 }, scrollView, keyboardTop: 308, offset: 0 })).toBeUndefined();
    expect(focusedFieldTarget({ field: { top: 100, bottom: 100 + 308 - FOCUSED_FIELD_MARGIN }, scrollView, keyboardTop: 308, offset: 0 })).toBe(100);
    // No room at all: the keys reach above the scroll view's top.
    expect(focusedFieldTarget({ field: { top: 10, bottom: 20 }, scrollView: { top: 400, bottom: 525 }, keyboardTop: 308, offset: 0 })).toBeUndefined();
  });

  it('knows where the content ends with and without the keyboard’s room', () => {
    expect(endOffset({ content: 1400, viewport: 931 }, 155)).toBe(624);
    expect(endOffset({ content: 1400, viewport: 931 }, 0)).toBe(469);
    expect(endOffset({ content: 600, viewport: 931 }, 0)).toBe(0);
  });
});

describe('insetsWithKeyboard', () => {
  it('adds the keyboard’s room to the caller’s inset, and hands back the caller’s without it', () => {
    expect(insetsWithKeyboard(undefined, 0)).toBeUndefined();
    const own = { top: 4, bottom: 12 };
    expect(insetsWithKeyboard(own, 0)).toBe(own);
    expect(insetsWithKeyboard(undefined, 217)).toEqual({ top: 0, left: 0, right: 0, bottom: 217 });
    expect(insetsWithKeyboard(own, 217)).toEqual({ top: 4, left: 0, right: 0, bottom: 217 });
    expect(insetsWithKeyboard({ bottom: 300 }, 217)).toEqual({ top: 0, left: 0, right: 0, bottom: 300 });
  });
});

// The windowed iPad of the PR's check (2026-12-11): a 492 × 931 window 67 pt below the top of a 1180 pt
// screen, and a 337 pt keyboard, so its top at 843 on the screen and 776 in the window.
const IPAD = { screen: 1180, keyboard: 337, drop: 67, window: 931 };

type Field = { top: number; height: number; multiline?: boolean };

/**
 * One scroll view filling the window, as React Native 0.88's iOS half treats it
 * (`RCTScrollViewComponentView.mm`): iOS's handler at each keyboard frame change takes the larger of its
 * own reading, made in mixed coordinates, and the mounted `contentInset` prop, and scrolls the focused
 * field's focus rect to the keyboard's top on the screen; a mounted change of the prop replaces the inset
 * and scrolls nothing; a `scrollTo` is clamped against the inset of the moment. JavaScript reads a copy
 * of the offset that catches up only when `sync` says so, and a step held for the inset runs after the
 * mount, as `KeyboardInsetScrollView`'s layout effect does. The earlier tests' scroll view could not
 * show the review's findings 1 to 5; this one does, against the code before them.
 */
class FabricScrollView {
  inset = 0;
  offset = 0;
  copiedOffset = 0;
  mountedProp = 0;
  waitingProp: number | undefined;
  heldForMount: (() => void) | undefined;
  field: Field | undefined;
  keyboardUp = false;
  drop = IPAD.drop;
  window = IPAD.window;

  constructor(readonly content: number, field?: Field) {
    this.field = field;
  }

  get keyboardTop() {
    return IPAD.screen - IPAD.keyboard - this.drop;
  }

  get trueOverlap() {
    return keyboardOverlapOfFrame(this.window, this.keyboardTop);
  }

  private clamp(offset: number) {
    return Math.min(Math.max(offset, 0), Math.max(this.content - this.window + this.inset, 0.01));
  }

  fieldInWindow(offset = this.offset) {
    if (!this.field) return undefined;
    return { top: this.field.top - offset, bottom: this.field.top + this.field.height - offset };
  }

  /** UIKeyboardWillChangeFrameNotification: iOS's handler, before JavaScript hears of it. */
  native(keyboardUp: boolean) {
    this.keyboardUp = keyboardUp;
    const keyboardTopOnScreen = keyboardUp ? IPAD.screen - IPAD.keyboard : Infinity;
    this.inset = Math.max(Math.max(this.window - keyboardTopOnScreen, 0), this.mountedProp);
    const field = this.fieldInWindow();
    if (field && keyboardUp && this.field) {
      // A one-line field's whole frame and 15 pt; a multi-line field's caret, here its first line.
      const focusEnd = this.field.multiline ? field.top + 20 : field.bottom + FOCUSED_FIELD_MARGIN;
      if (focusEnd > keyboardTopOnScreen) this.offset += focusEnd - keyboardTopOnScreen;
    }
    this.offset = this.clamp(this.offset);
  }

  /** React's commit reaching the view: the prop replaces the inset outright. */
  mount() {
    if (this.waitingProp !== undefined && this.waitingProp !== this.mountedProp) {
      this.mountedProp = this.waitingProp;
      this.inset = this.waitingProp;
    }
    this.waitingProp = undefined;
    const step = this.heldForMount;
    this.heldForMount = undefined;
    step?.();
  }

  sync() {
    this.copiedOffset = this.offset;
  }

  /** Content scrolled past where it ends with the inset it has: a blank band that stays until a touch. */
  get strandedBy() {
    return Math.max(0, this.offset - endOffset({ content: this.content, viewport: this.window }, this.inset));
  }

  readonly scrollView: WindowedKeyboardScrollView = {
    frame: () => ({ top: 0, bottom: this.window }),
    focusedField: () => this.fieldInWindow(this.copiedOffset),
    scrollOffset: () => this.copiedOffset,
    extent: () => ({ content: this.content, viewport: this.window }),
    scrollTo: vi.fn((offset: number) => {
      this.offset = this.clamp(offset);
      this.sync();
    }),
    setKeyboardInset: vi.fn((inset: number) => {
      this.waitingProp = insetsWithKeyboard(undefined, inset)?.bottom ?? 0;
    }),
    afterInset: (step: () => void) => {
      if (this.waitingProp === undefined || this.waitingProp === this.mountedProp) step();
      else this.heldForMount = step;
    },
    insetOnView: () => this.mountedProp,
  };

  /**
   * A surface's own `scrollToEnd`, as the sign-in wall's invite field sends at the did event: animated,
   * so JavaScript's copy of the offset hears of it only from the scroll events of the next frames.
   */
  scrollToEnd() {
    this.offset = this.clamp(Infinity);
  }
}

function fakeKeyboard() {
  const listeners = new Map<string, Set<(event: ReportedKeyboardEvent) => void>>();
  const keyboard: WindowedKeyboardApi = {
    addListener: (name, listener) => {
      const named = listeners.get(name) ?? new Set();
      named.add(listener);
      listeners.set(name, named);
      return { remove: () => named.delete(listener) };
    },
  };
  const emit = (name: string, screenY?: number, height = IPAD.keyboard) => {
    for (const listener of listeners.get(name) ?? []) listener({ endCoordinates: { height, screenY } });
  };
  return { keyboard, emit, count: () => [...listeners.values()].reduce((sum, named) => sum + named.size, 0) };
}

function windowedIPad(view: FabricScrollView) {
  const { keyboard, emit, count } = fakeKeyboard();
  const stop = correctWindowedKeyboardInset({
    keyboard,
    windowHeight: () => view.window,
    screenHeight: () => IPAD.screen,
    scrollView: view.scrollView,
  });
  /** The keys come up, or change while up: iOS's handler, React Native's will event, a commit, the did event. */
  const show = ({ backToBack = false }: { backToBack?: boolean } = {}) => {
    view.native(true);
    emit('keyboardWillShow', view.keyboardTop);
    view.mount();
    if (!backToBack) {
      view.sync();
      vi.advanceTimersByTime(250);
    }
    emit('keyboardDidChangeFrame', view.keyboardTop);
    emit('keyboardDidShow', view.keyboardTop);
    view.mount();
    view.sync();
  };
  const hide = () => {
    view.native(false);
    emit('keyboardWillHide', view.window);
    view.mount();
    view.sync();
  };
  /** Time passing, each commit reaching the view as it would. */
  const wait = (ms: number) => {
    vi.advanceTimersByTime(ms);
    view.mount();
    view.sync();
  };
  return { emit, show, hide, wait, stop, count };
}

describe('correctWindowedKeyboardInset, against Fabric’s scroll view', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives the window’s scroll view the keys’ whole overlap and brings the field above them', () => {
    // The sign-in wall's shape: the invite code field near the window's bottom.
    const view = new FabricScrollView(1200, { top: 800, height: 44 });
    const ipad = windowedIPad(view);
    ipad.show();
    // iOS alone: 931 − 843 = 88; the keys reach 155 into the frame.
    expect(view.inset).toBe(view.trueOverlap);
    expect(view.inset).toBe(155);
    expect(view.fieldInWindow()!.bottom + FOCUSED_FIELD_MARGIN).toBeLessThanOrEqual(view.keyboardTop);
    expect(view.scrollView.setKeyboardInset).toHaveBeenCalledTimes(1);
  });

  it('keeps the whole overlap when the window comes to the screen’s top with the keys up (finding 1)', () => {
    const view = new FabricScrollView(1200, { top: 300, height: 44 });
    const ipad = windowedIPad(view);
    ipad.show();
    // Maximized with the keys up, then Return moves the focus: iOS reads 1180 − 843 = 337 and is right now.
    view.drop = 0;
    view.window = IPAD.screen;
    ipad.show({ backToBack: true });
    expect(view.inset).toBe(337);
    expect(view.trueOverlap).toBe(337);
    expect(view.scrollView.setKeyboardInset).not.toHaveBeenLastCalledWith(0);
  });

  it('keeps the inset it gave when the scroll view cannot be measured with the keys up', () => {
    const view = new FabricScrollView(1200, { top: 300, height: 44 });
    const ipad = windowedIPad(view);
    ipad.show();
    view.scrollView.frame = () => undefined;
    ipad.show({ backToBack: true });
    expect(view.inset).toBe(155);
  });

  it('scrolls the content back with the keys and only then gives the inset back (finding 5)', () => {
    const view = new FabricScrollView(1200, { top: 800, height: 44 });
    const ipad = windowedIPad(view);
    ipad.show();
    // Scrolled to the very end, as the wall's invite code leaves it.
    view.scrollView.scrollTo(10_000, true);
    expect(view.offset).toBe(endOffset({ content: 1200, viewport: 931 }, 155));
    ipad.hide();
    // iOS's handler kept the prop's 155 as the larger: nothing moved yet, and nothing is stranded.
    expect(view.inset).toBe(155);
    ipad.wait(HIDE_SETTLE_MS);
    expect(view.offset).toBe(endOffset({ content: 1200, viewport: 931 }, 0));
    expect(view.inset).toBe(155);
    ipad.wait(SCROLL_SETTLE_MS);
    expect(view.inset).toBe(0);
    expect(view.strandedBy).toBe(0);
  });

  it('gives the inset back at once where the content is not scrolled past its end', () => {
    const view = new FabricScrollView(1200, { top: 300, height: 44 });
    const ipad = windowedIPad(view);
    ipad.show();
    ipad.hide();
    ipad.wait(HIDE_SETTLE_MS);
    expect(view.inset).toBe(0);
    expect(view.scrollView.scrollTo).not.toHaveBeenCalled();
  });

  it('holds still through a rotation’s hide and show, which come back to back', () => {
    const view = new FabricScrollView(1200, { top: 800, height: 44 });
    const ipad = windowedIPad(view);
    ipad.show();
    view.scrollView.scrollTo(10_000, true);
    const offset = view.offset;
    vi.mocked(view.scrollView.scrollTo).mockClear();
    view.native(false);
    ipad.emit('keyboardWillHide', view.window);
    ipad.show({ backToBack: true });
    ipad.wait(HIDE_SETTLE_MS + SCROLL_SETTLE_MS);
    expect(view.offset).toBe(offset);
    expect(view.inset).toBe(155);
    expect(view.scrollView.scrollTo).not.toHaveBeenCalled();
  });

  it('brings a field above the keys when the focus moves with them up, from a copy of the offset iOS has outrun (finding 3)', () => {
    const view = new FabricScrollView(2000, { top: 300, height: 44 });
    const ipad = windowedIPad(view);
    ipad.show();
    // Return to a field lower down: iOS's handler scrolls it short by the drop, and both events reach
    // JavaScript before the shadow tree has that scroll.
    view.field = { top: 1100, height: 44 };
    ipad.show({ backToBack: true });
    expect(view.fieldInWindow()!.bottom + FOCUSED_FIELD_MARGIN).toBeCloseTo(view.keyboardTop, 5);
  });

  it('never moves a field taller than the room above the keys, and moves a fitting one once (finding 4)', () => {
    const tall = new FabricScrollView(2400, { top: 500, height: 900, multiline: true });
    const tallIPad = windowedIPad(tall);
    tallIPad.show();
    tallIPad.show({ backToBack: true });
    expect(tall.scrollView.scrollTo).not.toHaveBeenCalled();

    const short = new FabricScrollView(2400, { top: 700, height: 120, multiline: true });
    const shortIPad = windowedIPad(short);
    shortIPad.show();
    expect(short.scrollView.scrollTo).toHaveBeenCalledTimes(1);
    shortIPad.show({ backToBack: true });
    shortIPad.show({ backToBack: true });
    expect(short.scrollView.scrollTo).toHaveBeenCalledTimes(1);
    expect(short.fieldInWindow()!.bottom + FOCUSED_FIELD_MARGIN).toBeLessThanOrEqual(short.keyboardTop);
  });

  it('lowers the inset for keys that shrink while up without stranding the content', () => {
    const view = new FabricScrollView(1200, { top: 300, height: 44 });
    const ipad = windowedIPad(view);
    ipad.show();
    view.scrollView.scrollTo(10_000, true);
    // The QuickType bar turned off: 50 pt shorter keys, reported by a frame change.
    const shorter = view.keyboardTop + 50;
    ipad.emit('keyboardDidChangeFrame', shorter, IPAD.keyboard - 50);
    ipad.wait(0);
    expect(view.inset).toBe(155);
    expect(view.offset).toBe(endOffset({ content: 1200, viewport: 931 }, 105));
    ipad.wait(SCROLL_SETTLE_MS);
    expect(view.inset).toBe(105);
    expect(view.strandedBy).toBe(0);
  });

  /** A form that mounted during the keys' slide: iOS's handler never ran for it, and it hears only the did event. */
  function mountedDuringSlide(view: FabricScrollView, scrollView: WindowedKeyboardScrollView = view.scrollView) {
    const fake = fakeKeyboard();
    correctWindowedKeyboardInset({ keyboard: fake.keyboard, windowHeight: () => view.window, screenHeight: () => IPAD.screen, scrollView });
    return fake;
  }

  it('takes the field the rest of the way once an inset given at the did event is on the view (finding 8)', () => {
    const view = new FabricScrollView(1200, { top: 1100, height: 44 });
    const { emit } = mountedDuringSlide(view);
    emit('keyboardDidShow', view.keyboardTop);
    // The scroll sent with the event stops at the end the view's inset allows: 1200 − 931 = 269.
    expect(view.offset).toBe(269);
    view.mount();
    expect(view.inset).toBe(155);
    expect(view.fieldInWindow()!.bottom + FOCUSED_FIELD_MARGIN).toBeCloseTo(view.keyboardTop, 5);
  });

  it('takes it the rest of the way two frames on where nothing says when the inset is on the view', () => {
    const view = new FabricScrollView(1200, { top: 1100, height: 44 });
    const { afterInset: _held, insetOnView: _mounted, ...scrollView } = view.scrollView;
    const { emit } = mountedDuringSlide(view, scrollView);
    emit('keyboardDidShow', view.keyboardTop);
    view.mount();
    expect(view.offset).toBe(269);
    vi.advanceTimersByTime(32);
    expect(view.fieldInWindow()!.bottom + FOCUSED_FIELD_MARGIN).toBeCloseTo(view.keyboardTop, 5);
  });

  it('reads the reach of that first scroll from the prop alone where iOS’s handler never ran', () => {
    // Its target, 1044 + 15 − 776 = 283, is past the bare end (269) but short of where iOS's reading of
    // 88 would have let a scroll go (357): only the prop was on the view, so the field is taken on.
    const view = new FabricScrollView(1200, { top: 1000, height: 44 });
    const { emit } = mountedDuringSlide(view);
    emit('keyboardDidShow', view.keyboardTop);
    view.mount();
    expect(view.offset).toBeCloseTo(283, 5);
    expect(view.fieldInWindow()!.bottom + FOCUSED_FIELD_MARGIN).toBeCloseTo(view.keyboardTop, 5);
  });

  it('never pulls back a surface’s own scroll at the same event once the inset lands (the re-review’s nit 2)', () => {
    // The sign-in wall's invite field subscribes after the correction and scrolls to the end. A field
    // whose target (944 + 15 − 776 = 183) is short of that end was scrolled back to it after the mount,
    // taking the terms line under the keys again.
    const view = new FabricScrollView(1200, { top: 900, height: 44 });
    const { keyboard, emit } = mountedDuringSlide(view);
    keyboard.addListener('keyboardDidShow', () => view.scrollToEnd());
    emit('keyboardDidShow', view.keyboardTop);
    view.mount();
    expect(view.offset).toBe(269);
  });

  it('counts iOS’s own reading in that reach where its handler ran with keys heard in the same turn', () => {
    // Keys that come up without a slide: the will and did events in one turn, the inset given at the
    // first not yet on the view. iOS's handler gave 931 − 843 = 88, so the wall's scroll reached 357; the
    // field's target (283) is short of it and nothing scrolls back.
    const view = new FabricScrollView(1200, { top: 1000, height: 44 });
    const { keyboard, emit } = fakeKeyboard();
    correctWindowedKeyboardInset({ keyboard, windowHeight: () => view.window, screenHeight: () => IPAD.screen, scrollView: view.scrollView });
    keyboard.addListener('keyboardDidShow', () => view.scrollToEnd());
    view.native(true);
    emit('keyboardWillShow', view.keyboardTop);
    emit('keyboardDidShow', view.keyboardTop);
    expect(view.offset).toBe(357);
    view.mount();
    expect(view.inset).toBe(155);
    expect(view.offset).toBe(357);
  });

  it('takes React Native’s last reading of keys already up when it starts (finding 6)', () => {
    // The sign-in wall opened over raised keys: neither iOS's handler nor this heard them come up.
    const view = new FabricScrollView(1200, { top: 300, height: 44 });
    const { keyboard } = fakeKeyboard();
    correctWindowedKeyboardInset({
      keyboard: { ...keyboard, isVisible: () => true, metrics: () => ({ height: IPAD.keyboard, screenY: view.keyboardTop }) },
      windowHeight: () => view.window,
      screenHeight: () => IPAD.screen,
      scrollView: view.scrollView,
    });
    view.mount();
    expect(view.inset).toBe(155);
  });

  it('measures a scroll view not laid out at the will event on the next frames', () => {
    const view = new FabricScrollView(1200, { top: 300, height: 44 });
    const frame = view.scrollView.frame;
    let laidOut = false;
    view.scrollView.frame = () => (laidOut ? frame() : undefined);
    const { keyboard, emit } = fakeKeyboard();
    correctWindowedKeyboardInset({ keyboard, windowHeight: () => view.window, screenHeight: () => IPAD.screen, scrollView: view.scrollView });
    view.native(true);
    emit('keyboardWillShow', view.keyboardTop);
    expect(view.scrollView.setKeyboardInset).not.toHaveBeenCalled();
    laidOut = true;
    vi.advanceTimersByTime(16);
    expect(view.scrollView.setKeyboardInset).toHaveBeenCalledWith(155);
  });

  it('stops measuring for keys that go before the scroll view is laid out (the re-review’s nit 1)', () => {
    // Measured after the hide, it gave the keys' overlap to a page with no keys: a blank band.
    const view = new FabricScrollView(1200, { top: 300, height: 44 });
    const frame = view.scrollView.frame;
    let laidOut = false;
    view.scrollView.frame = () => (laidOut ? frame() : undefined);
    const { keyboard, emit } = fakeKeyboard();
    correctWindowedKeyboardInset({ keyboard, windowHeight: () => view.window, screenHeight: () => IPAD.screen, scrollView: view.scrollView });
    view.native(true);
    emit('keyboardWillShow', view.keyboardTop);
    view.native(false);
    emit('keyboardWillHide', view.window);
    laidOut = true;
    vi.advanceTimersByTime(500);
    expect(view.scrollView.setKeyboardInset).not.toHaveBeenCalled();
  });

  it('changes nothing on an iPhone or an iPad app that fills the screen', () => {
    for (const [windowHeight, screenHeight, keyboardTop, keyboardHeight] of [[844, 844, 508, 336], [IPAD.screen, IPAD.screen, 843, IPAD.keyboard], [931, IPAD.screen, 843, IPAD.keyboard]]) {
      const fake = fakeKeyboard();
      const { emit } = fake;
      // Up already when it starts, as well as coming up and going after.
      const keyboard = { ...fake.keyboard, isVisible: () => true, metrics: () => ({ height: keyboardHeight, screenY: keyboardTop }) };
      const scrollView: WindowedKeyboardScrollView = {
        frame: vi.fn(() => ({ top: 0, bottom: windowHeight })),
        focusedField: vi.fn(() => ({ top: windowHeight - 44, bottom: windowHeight })),
        scrollOffset: vi.fn(() => 0),
        extent: vi.fn(() => ({ content: 2000, viewport: windowHeight })),
        scrollTo: vi.fn(),
        setKeyboardInset: vi.fn(),
      };
      correctWindowedKeyboardInset({ keyboard, windowHeight: () => windowHeight, screenHeight: () => screenHeight, scrollView });
      emit('keyboardWillShow', keyboardTop, keyboardHeight);
      emit('keyboardDidChangeFrame', keyboardTop, keyboardHeight);
      emit('keyboardDidShow', keyboardTop, keyboardHeight);
      emit('keyboardWillHide', screenHeight, keyboardHeight);
      vi.advanceTimersByTime(HIDE_SETTLE_MS + SCROLL_SETTLE_MS);
      expect(scrollView.setKeyboardInset).not.toHaveBeenCalled();
      expect(scrollView.scrollTo).not.toHaveBeenCalled();
      expect(scrollView.frame).not.toHaveBeenCalled();
    }
  });

  it('reads nothing from a floating keyboard', () => {
    const view = new FabricScrollView(1200, { top: 800, height: 44 });
    const ipad = windowedIPad(view);
    ipad.emit('keyboardWillShow', 0, 0);
    ipad.emit('keyboardDidShow', 0, 0);
    expect(view.scrollView.setKeyboardInset).not.toHaveBeenCalled();
    expect(view.scrollView.scrollTo).not.toHaveBeenCalled();
  });

  it('stops hearing the keyboard, drops what it was waiting to do and gives its inset back, when asked', () => {
    const view = new FabricScrollView(1200, { top: 800, height: 44 });
    const ipad = windowedIPad(view);
    ipad.show();
    view.scrollView.scrollTo(10_000, true);
    ipad.hide();
    expect(ipad.count()).toBe(4);
    ipad.stop();
    expect(ipad.count()).toBe(0);
    vi.mocked(view.scrollView.scrollTo).mockClear();
    vi.advanceTimersByTime(HIDE_SETTLE_MS + SCROLL_SETTLE_MS);
    expect(view.scrollView.scrollTo).not.toHaveBeenCalled();
    // And gives back the inset it held, so a correction started again (Fast Refresh) begins where the
    // view does (finding 13).
    expect(view.scrollView.setKeyboardInset).toHaveBeenLastCalledWith(0);
  });
});
