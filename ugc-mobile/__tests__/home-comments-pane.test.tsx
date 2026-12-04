(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ShowcaseFeedItem } from '../lib/types';

// Foldables and tablets plan, W4: comments beside the feed. Home's thread pane
// is `PostComments` in the context rail's place where the frame holds two
// panes, and the comments sheet in one. The thread itself is a stub here that
// keeps a draft of its own, so the suite can tell one thread kept from one
// mounted again; its own suite is comments-sheet.test.tsx.

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;
type Timing = {
  value: unknown;
  config: { toValue: number; duration: number; useNativeDriver?: boolean; easing?: unknown };
  done?: (result: { finished: boolean }) => void;
  state: 'running' | 'finished' | 'stopped';
};

const mocks = vi.hoisted(() => ({
  backListeners: new Set<() => boolean>(),
  sendAccessibilityEvent: vi.fn(),
  timings: [] as Timing[],
  /** Values written to the crossing from JS (`setValue`), which a native driven value must never take. */
  jsWrites: [] as number[],
  reducedMotion: false,
  mounts: 0,
  unmounts: 0,
  /** The draft setter of the thread mounted last. */
  setDraft: null as null | ((draft: string) => void),
}));

vi.mock('react-native', () => {
  class Value {
    value: number;
    config: unknown;
    constructor(value: number, config?: unknown) { this.value = value; this.config = config; }
    setValue(next: number) {
      this.value = next;
      mocks.jsWrites.push(next);
    }
    interpolate(config: unknown) { return { interpolates: this, config }; }
  }
  return {
    AccessibilityInfo: { sendAccessibilityEvent: mocks.sendAccessibilityEvent },
    Animated: {
      Value,
      View: ({ children, ...props }: MockProps) => React.createElement('animated-view', props, children),
      timing: (value: unknown, config: Timing['config']) => {
        const entry: Timing = { value, config, state: 'running' };
        return {
          start: (done?: Timing['done']) => {
            entry.done = done;
            mocks.timings.push(entry);
          },
          stop: () => {
            if (entry.state !== 'running') return;
            entry.state = 'stopped';
            entry.done?.({ finished: false });
          },
        };
      },
    },
    BackHandler: {
      addEventListener: (_type: string, listener: () => boolean) => {
        mocks.backListeners.add(listener);
        return { remove: () => mocks.backListeners.delete(listener) };
      },
    },
    Easing: { bezier: (...points: number[]) => ({ bezier: points }) },
    Text: React.forwardRef(({ children, ...props }: MockProps, ref) => React.createElement('text', { ...props, ref }, children)),
    View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  };
});
vi.mock('@/lib/motion', () => ({ useReducedMotion: () => mocks.reducedMotion }));
vi.mock('@/lib/theme-context', async () => {
  const { themes } = await import('../lib/theme');
  return { useAppTheme: () => themes.dark };
});
vi.mock('@/components/ui', () => ({
  IconButton: (props: MockProps) => React.createElement('icon-button', props),
}));
vi.mock('lucide-react-native', () => ({ X: () => null }));
vi.mock('@/components/comments-sheet', () => ({
  PostComments: (props: MockProps) => {
    const [draft, setDraft] = React.useState('');
    mocks.setDraft = setDraft;
    React.useEffect(() => {
      mocks.mounts += 1;
      return () => {
        mocks.unmounts += 1;
      };
    }, []);
    return React.createElement('thread', { ...props, draft });
  },
}));

import { createHomeCommentsCrossing, HomeCommentsPane, HomeRailSlot } from '../components/home-comments-pane';
import { sheetPanelStyle } from '../components/sheet-chrome';
import { homeFeedPostTitle } from '../lib/home-feed-view-model';
import { themes } from '../lib/theme';

function post(id: string, overrides: Partial<ShowcaseFeedItem> = {}): ShowcaseFeedItem {
  return {
    id,
    mediaUrl: `https://cdn.example.com/${id}.jpg`,
    mediaKind: 'image',
    mediaItems: [],
    title: `Neon koi ${id}`,
    prompt: 'A koi in neon water',
    body: '',
    category: 'image',
    postFormat: 'media',
    commentCount: 3,
    creator: { id: `creator-${id}`, username: `koi${id}`, name: 'Koi', avatar: null },
    recommendation: { deliveryId: `delivery-${id}`, position: 0, algorithmVersion: 'for-you-rules-v4' },
    ...overrides,
  } as unknown as ShowcaseFeedItem;
}

// 1280 × 800 beside the open sidebar: the rail's place in a frame of 1064.
const BESIDE = { left: 591, width: 336, top: 34 };
// The sidebar folded: a frame of 1125.
const BESIDE_FOLDED = { left: 621.5, width: 336, top: 34 };

type PaneProps = React.ComponentProps<typeof HomeCommentsPane>;

function mountPane(initial: Partial<PaneProps> = {}) {
  const crossing = createHomeCommentsCrossing();
  const onClose = vi.fn();
  let props: PaneProps = {
    item: post('a'),
    replyToId: null,
    place: BESIDE,
    crossing,
    inFront: true,
    onClose,
    ...initial,
  };
  let tree: renderer.ReactTestRenderer | undefined;
  renderer.act(() => {
    tree = renderer.create(<HomeCommentsPane {...props} />, {
      // Host views answer refs, so the pane's focus moves can be read.
      createNodeMock: (element) => ({ host: String(element.type), label: (element.props as { accessibilityLabel?: string }).accessibilityLabel }),
    });
  });
  const update = (next: Partial<PaneProps>) => {
    props = { ...props, ...next };
    renderer.act(() => tree!.update(<HomeCommentsPane {...props} />));
  };
  return { tree: tree!, crossing, onClose, update };
}

const threads = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => String(node.type) === 'thread');
const thread = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => String(node.type) === 'thread');
const surface = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => String(node.type) === 'animated-view');
const heading = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => (
  String(node.type) === 'text' && node.props.accessibilityRole === 'header'
));
const flatStyle = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

function finishTimings() {
  renderer.act(() => {
    for (const entry of mocks.timings) {
      if (entry.state !== 'running') continue;
      entry.state = 'finished';
      // Where the native driver leaves the value: no write from JS.
      (entry.value as { value: number }).value = entry.config.toValue;
      entry.done?.({ finished: true });
    }
  });
}

const running = () => mocks.timings.filter((entry) => entry.state === 'running');

beforeEach(() => {
  mocks.backListeners.clear();
  mocks.sendAccessibilityEvent.mockReset();
  mocks.timings.length = 0;
  mocks.jsWrites.length = 0;
  mocks.reducedMotion = false;
  mocks.mounts = 0;
  mocks.unmounts = 0;
  mocks.setDraft = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Home's thread beside the feed", () => {
  it("opens the thread in the rail's place, on the sheet's surface, under a header that names the post", () => {
    const item = post('a');
    const { tree, crossing } = mountPane({ item, replyToId: 'comment-9' });

    // The rail's place, from the rail's first block down to the window's foot,
    // where the keyboard's lift is measured from, as the sheet's is.
    const place = tree.root.find((node) => String(node.type) === 'view' && node.props.pointerEvents === 'box-none').props.style;
    expect(place).toEqual({ position: 'absolute', top: 34, bottom: 0, left: 591, width: 336 });
    // The comments sheet docked: its rounded top, its hairline and its colour.
    const look = flatStyle(surface(tree).props.style);
    expect(look).toMatchObject({ ...sheetPanelStyle(themes.dark.colors), flex: 1, overflow: 'hidden', opacity: crossing });
    expect(surface(tree).props.pointerEvents).toBe('auto');

    // The header: the post's name as its card gives it, a heading the pane is named by, and a close.
    const [title] = heading(tree);
    expect(title.props.children).toBe(homeFeedPostTitle(item));
    expect(title.props.accessibilityLabel).toBe(`Comments on ${homeFeedPostTitle(item)}`);
    expect(title.props.numberOfLines).toBe(2);
    const close = tree.root.find((node) => String(node.type) === 'icon-button');
    expect(close.props.label).toBe('Close comments');
    // No region role: React Native gives it no trait on iOS (#1025's review, finding 7).
    expect(JSON.stringify(tree.toJSON())).not.toContain('"region"');

    // One thread, the comments sheet's own, in its panel presentation on the sheet's surface.
    expect(threads(tree)).toHaveLength(1);
    expect(thread(tree).props).toMatchObject({
      presentation: 'panel',
      surface: 'sheet',
      postId: 'a',
      postCreatorId: 'creator-a',
      postTitle: 'Neon koi a',
      commentCount: 3,
      deliveryId: 'delivery-a',
      initialReplyToId: 'comment-9',
      authReturnTo: '/(tabs)/index',
      enabled: true,
      visible: true,
    });

    // A short entrance where the rail and the panel cross, on the native driver.
    expect(mocks.timings).toHaveLength(1);
    expect(mocks.timings[0].value).toBe(crossing);
    expect(mocks.timings[0].config).toMatchObject({ toValue: 1, duration: 240, useNativeDriver: true, easing: { bezier: [0.23, 1, 0.32, 1] } });
    // It slides in from a little to the right as it comes.
    const slide = look.transform[0].translateX as { interpolates: unknown; config: unknown };
    expect(slide).toEqual({ interpolates: crossing, config: { inputRange: [0, 1], outputRange: [16, 0] } });

    renderer.act(() => tree.unmount());
  });

  it("swaps another post's thread in place: a fresh thread, no second entrance", () => {
    const { tree, update } = mountPane();
    finishTimings();
    renderer.act(() => mocks.setDraft?.('About koi a'));

    update({ item: post('b') });

    expect(threads(tree)).toHaveLength(1);
    expect(thread(tree).props.postId).toBe('b');
    expect(thread(tree).props.draft).toBe('');
    expect(mocks.mounts).toBe(2);
    expect(mocks.unmounts).toBe(1);
    expect(heading(tree)[0].props.children).toBe('Neon koi b');
    expect(running()).toHaveLength(0);

    renderer.act(() => tree.unmount());
  });

  it('closes by its control, and by Back only while Home is in front', () => {
    const { tree, onClose, update } = mountPane();

    renderer.act(() => tree.root.find((node) => String(node.type) === 'icon-button').props.onPress());
    expect(onClose).toHaveBeenLastCalledWith('control');

    // Back is claimed while the panel is open and Home is the screen in front…
    expect(mocks.backListeners.size).toBe(1);
    let taken = false;
    renderer.act(() => {
      taken = [...mocks.backListeners][0]();
    });
    expect(taken).toBe(true);
    expect(onClose).toHaveBeenLastCalledWith('back');

    // …and not under a screen pushed over Home, whose Back is its own.
    update({ inFront: false });
    expect(mocks.backListeners.size).toBe(0);
    update({ inFront: true });
    expect(mocks.backListeners.size).toBe(1);

    // A sign-in asked for from inside the thread closes it too, as the sheet's does.
    renderer.act(() => (thread(tree).props.onClose as () => void)());
    expect(onClose).toHaveBeenLastCalledWith('thread');

    renderer.act(() => tree.unmount());
    expect(mocks.backListeners.size).toBe(0);
  });

  it('leaves Back to an overlay opened over it, through a redraw and a sidebar fold', () => {
    const { tree, onClose, update } = mountPane();
    finishTimings();
    // Android asks the newest listener first and stops at the first that takes the press.
    const pressBack = () => renderer.act(() => {
      [...mocks.backListeners].reverse().some((listener) => listener());
    });

    // A card's feedback sheet opened over the panel claims Back after it.
    const overlayBack = vi.fn(() => true);
    mocks.backListeners.add(overlayBack);
    // Home drawn again (a new close handler) and the sidebar folded: the
    // panel's claim is the one it made when it opened, not a newer one.
    const laterClose = vi.fn();
    update({ onClose: laterClose, place: BESIDE_FOLDED });
    pressBack();
    expect(overlayBack).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(laterClose).not.toHaveBeenCalled();

    // The overlay closed: Back is the panel's again, and runs the latest handler.
    mocks.backListeners.delete(overlayBack);
    pressBack();
    expect(laterClose).toHaveBeenLastCalledWith('back');
    expect(onClose).not.toHaveBeenCalled();

    renderer.act(() => tree.unmount());
  });

  it('leaves with a shorter exit, out of reach meanwhile, then lets the thread go', () => {
    const { tree, crossing, update } = mountPane();
    finishTimings();

    update({ item: null });

    // The thread stays for its exit, which nothing may press or focus.
    expect(threads(tree)).toHaveLength(1);
    expect(surface(tree).props.pointerEvents).toBe('none');
    expect(surface(tree).props.importantForAccessibility).toBe('no-hide-descendants');
    expect(surface(tree).props.accessibilityElementsHidden).toBe(true);
    expect(mocks.backListeners.size).toBe(0);
    expect(running()).toHaveLength(1);
    expect(running()[0].value).toBe(crossing);
    expect(running()[0].config).toMatchObject({ toValue: 0, duration: 180, useNativeDriver: true });

    finishTimings();
    expect(threads(tree)).toHaveLength(0);
    expect(tree.toJSON()).toBeNull();
    expect(mocks.unmounts).toBe(1);

    renderer.act(() => tree.unmount());
  });

  it('says while it stands beside the feed, its exit included, and never as the sheet', () => {
    const onPanelShowingChange = vi.fn();
    const { tree, update } = mountPane({ onPanelShowingChange });
    expect(onPanelShowingChange).toHaveBeenLastCalledWith(true);
    finishTimings();

    // Closed: its exit plays in the rail's place, where it still stands…
    update({ item: null });
    expect(onPanelShowingChange).toHaveBeenLastCalledWith(true);
    // …until the exit ends.
    finishTimings();
    expect(onPanelShowingChange).toHaveBeenLastCalledWith(false);

    // In one pane the thread is the sheet, over the feed: it stands in no place.
    update({ item: post('b'), place: null });
    expect(onPanelShowingChange).toHaveBeenLastCalledWith(false);
    // Turned to two panes with it open: beside the feed again.
    update({ place: BESIDE });
    expect(onPanelShowingChange).toHaveBeenLastCalledWith(true);

    renderer.act(() => tree.unmount());
  });

  it('opened again during its exit, keeps the thread and the draft it held', () => {
    const item = post('a');
    const { tree, update } = mountPane({ item });
    finishTimings();
    renderer.act(() => mocks.setDraft?.('Half a thought'));

    update({ item: null });
    update({ item });

    expect(mocks.mounts).toBe(1);
    expect(thread(tree).props.draft).toBe('Half a thought');
    expect(surface(tree).props.pointerEvents).toBe('auto');
    // The exit was stopped where it stood and the entrance runs from there.
    expect(mocks.timings.map((entry) => [entry.config.toValue, entry.state])).toEqual([[1, 'finished'], [0, 'stopped'], [1, 'running']]);
    finishTimings();
    expect(threads(tree)).toHaveLength(1);

    renderer.act(() => tree.unmount());
  });

  it('keeps the one thread through a fold: two panes to two, to one as the sheet, and back', () => {
    const { tree, crossing, update } = mountPane({ replyToId: 'comment-9' });
    finishTimings();
    renderer.act(() => mocks.setDraft?.('Kept through the fold'));

    // The sidebar folded: the panel moves with the rail's place, the same thread in it.
    update({ place: BESIDE_FOLDED });
    expect(tree.root.find((node) => String(node.type) === 'view' && node.props.pointerEvents === 'box-none').props.style)
      .toMatchObject({ left: 621.5, width: 336 });
    expect(thread(tree).props.presentation).toBe('panel');

    // Turned upright, one pane: the same thread goes on as the sheet, with its draft.
    update({ place: null });
    expect(threads(tree)).toHaveLength(1);
    expect(thread(tree).props).toMatchObject({ presentation: 'sheet', draft: 'Kept through the fold', initialReplyToId: 'comment-9' });
    expect(heading(tree)).toHaveLength(0);
    expect(tree.root.findAll((node) => String(node.type) === 'icon-button')).toHaveLength(0);
    // The sheet claims Back itself (`PostComments`); the pane claims none.
    expect(mocks.backListeners.size).toBe(0);

    // Back to two panes: the panel again, still that thread.
    update({ place: BESIDE });
    expect(thread(tree).props).toMatchObject({ presentation: 'panel', draft: 'Kept through the fold' });
    expect(mocks.mounts).toBe(1);
    expect(mocks.unmounts).toBe(0);
    // A change of posture is no entrance: the panel is put at rest where it
    // stands, at once, by the native driver.
    expect(mocks.timings).toHaveLength(2);
    expect(mocks.timings[1].config).toEqual({ toValue: 1, duration: 0, useNativeDriver: true, easing: { bezier: [0.23, 1, 0.32, 1] } });
    finishTimings();
    expect((crossing as unknown as { value: number }).value).toBe(1);
    expect(mocks.jsWrites).toEqual([]);

    renderer.act(() => tree.unmount());
  });

  // Found on the emulator (#1027's review, finding 2): a sheet opened upright
  // and turned into two panes came in as a panel drawn at nothing when the turn
  // wrote the crossing from JS (`setValue`), which a native driven value never
  // passed on to the panel just mounted. React Native runs a zero-length timing
  // on the native driver too, so as not to mix JS and native animations.
  it('opened as the sheet and turned into two panes, is put in view by the native driver, never from JS', () => {
    const { crossing, update, tree } = mountPane({ place: null });
    expect(mocks.timings).toHaveLength(0);

    update({ place: BESIDE });
    expect(thread(tree).props.presentation).toBe('panel');
    expect(mocks.timings).toHaveLength(1);
    expect(mocks.timings[0].value).toBe(crossing);
    expect(mocks.timings[0].config).toEqual({ toValue: 1, duration: 0, useNativeDriver: true, easing: { bezier: [0.23, 1, 0.32, 1] } });
    finishTimings();
    expect((crossing as unknown as { value: number }).value).toBe(1);

    // Closed beside the feed: the usual exit, and the rail back.
    update({ item: null });
    expect(running()[0].config).toMatchObject({ toValue: 0, duration: 180, useNativeDriver: true });
    finishTimings();
    expect(tree.toJSON()).toBeNull();
    expect((crossing as unknown as { value: number }).value).toBe(0);
    expect(mocks.jsWrites).toEqual([]);

    renderer.act(() => tree.unmount());
  });

  it('turned while it leaves, is let go at once and the rail put back by the native driver', () => {
    const { crossing, update, tree } = mountPane();
    finishTimings();
    update({ item: null });
    expect(running()).toHaveLength(1);

    // Upright mid-exit: one pane, no thread to draw, the exit stopped where it stood.
    update({ place: null });
    expect(tree.toJSON()).toBeNull();
    expect(running()).toHaveLength(0);

    // Back to two panes: the rail's value put at rest, with no thread.
    update({ place: BESIDE });
    expect(tree.toJSON()).toBeNull();
    expect(running().map((entry) => entry.config)).toEqual([{ toValue: 0, duration: 0, useNativeDriver: true, easing: { bezier: [0.23, 1, 0.32, 1] } }]);
    finishTimings();
    expect((crossing as unknown as { value: number }).value).toBe(0);
    expect(mocks.jsWrites).toEqual([]);

    renderer.act(() => tree.unmount());
  });

  // mobile-runtime.md: a value a native animation drives is the native
  // driver's from its first value. Written from JS before its first native
  // animation, the crossing reached the views through setNativeProps, which
  // Fabric applies again at every later layout: after a fold from the sheet, a
  // sidebar fold could draw the rail faded out again.
  it("makes the crossing the native driver's from its first value", () => {
    const crossing = createHomeCommentsCrossing() as unknown as { value: number; config: unknown };
    expect(crossing.value).toBe(0);
    expect(crossing.config).toEqual({ useNativeDriver: true });
  });

  it("in one pane is the comments sheet, which goes at once when it closes, as on a phone", () => {
    const { tree, update } = mountPane({ place: null });

    expect(thread(tree).props).toMatchObject({ presentation: 'sheet', surface: 'sheet', postId: 'a', enabled: true, visible: true });
    // Drawn through the app's overlay host, so nothing of it stands here.
    expect(tree.root.find((node) => String(node.type) === 'view' && node.props.pointerEvents === 'box-none').props.style)
      .toEqual({ position: 'absolute', width: 0, height: 0 });
    expect(heading(tree)).toHaveLength(0);
    expect(mocks.timings).toHaveLength(0);

    update({ item: null });
    expect(tree.toJSON()).toBeNull();
    expect(mocks.unmounts).toBe(1);

    renderer.act(() => tree.unmount());
  });

  it('moves focus to its header once it has come in, and to the new header on a swap', () => {
    vi.useFakeTimers();
    const { tree, update } = mountPane();

    renderer.act(() => { vi.advanceTimersByTime(239); });
    expect(mocks.sendAccessibilityEvent).not.toHaveBeenCalled();
    renderer.act(() => { vi.advanceTimersByTime(1); });
    expect(mocks.sendAccessibilityEvent).toHaveBeenCalledWith({ host: 'text', label: 'Comments on Neon koi a' }, 'focus');

    // The swap keeps the header's view and names the new post in it; focus goes there again.
    const headingNode = mocks.sendAccessibilityEvent.mock.calls[0][0];
    update({ item: post('b') });
    expect(heading(tree)[0].props.accessibilityLabel).toBe('Comments on Neon koi b');
    renderer.act(() => { vi.advanceTimersByTime(239); });
    expect(mocks.sendAccessibilityEvent).toHaveBeenCalledTimes(1);
    renderer.act(() => { vi.advanceTimersByTime(1); });
    expect(mocks.sendAccessibilityEvent).toHaveBeenCalledTimes(2);
    expect(mocks.sendAccessibilityEvent.mock.calls[1]).toEqual([headingNode, 'focus']);

    // A sheet's focus is the sheet's own.
    update({ place: null });
    renderer.act(() => { vi.advanceTimersByTime(1000); });
    expect(mocks.sendAccessibilityEvent).toHaveBeenCalledTimes(2);

    renderer.act(() => tree.unmount());
  });

  it('honours reduced motion: no slide and no wait, the cross at once', () => {
    vi.useFakeTimers();
    mocks.reducedMotion = true;
    const { tree, crossing } = mountPane();

    expect(mocks.timings[0].config).toMatchObject({ toValue: 1, duration: 0 });
    const look = flatStyle(surface(tree).props.style);
    expect(look.transform[0].translateX).toEqual({ interpolates: crossing, config: { inputRange: [0, 1], outputRange: [0, 0] } });
    renderer.act(() => { vi.advanceTimersByTime(0); });
    expect(mocks.sendAccessibilityEvent).toHaveBeenCalledWith({ host: 'text', label: 'Comments on Neon koi a' }, 'focus');

    renderer.act(() => tree.unmount());
  });
});

describe("the rail's slot under the thread", () => {
  function renderSlot(covered: boolean) {
    const crossing = createHomeCommentsCrossing();
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(
        <HomeRailSlot crossing={crossing} place={{ left: 591, width: 336 }} covered={covered}>
          {React.createElement('home-context-rail')}
        </HomeRailSlot>
      );
    });
    return { tree: tree!, crossing, slot: tree!.root.find((node) => String(node.type) === 'animated-view') };
  }

  it("stands where the rail always stood, and gives way as the thread crosses it", () => {
    const { tree, crossing, slot } = renderSlot(false);

    expect(flatStyle(slot.props.style)).toMatchObject({ position: 'absolute', top: 0, bottom: 0, left: 591, width: 336 });
    expect(flatStyle(slot.props.style).opacity).toEqual({
      interpolates: crossing,
      config: { inputRange: [0, 0.6], outputRange: [1, 0], extrapolate: 'clamp' },
    });
    expect(slot.props.pointerEvents).toBe('box-none');
    expect(slot.props.accessibilityElementsHidden).toBe(false);
    expect(slot.props.importantForAccessibility).toBe('auto');
    expect(tree.root.findAll((node) => String(node.type) === 'home-context-rail')).toHaveLength(1);

    renderer.act(() => tree.unmount());
  });

  it('under the thread, stays mounted but out of reach of fingers and screen readers', () => {
    const { tree, slot } = renderSlot(true);

    expect(slot.props.pointerEvents).toBe('none');
    expect(slot.props.accessibilityElementsHidden).toBe(true);
    expect(slot.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(tree.root.findAll((node) => String(node.type) === 'home-context-rail')).toHaveLength(1);

    renderer.act(() => tree.unmount());
  });
});
