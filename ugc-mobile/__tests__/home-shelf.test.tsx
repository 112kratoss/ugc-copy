(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

const routerPush = vi.hoisted(() => vi.fn());
// Reduce Motion and Settings → Playback → Autoplay previews, as a test sets them.
const playbackSettings = vi.hoisted(() => ({ previewsAllowed: true }));
// Home in front, the app up and full motion: the row may step itself.
const autoAdvanceEnv = vi.hoisted(() => ({ focused: true, foreground: true, reducedMotion: false, screenReader: false }));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Pressable: ({ children, style, ...props }: MockProps) => React.createElement('pressable', {
    ...props,
    style: typeof style === 'function' ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false }) : style,
  }, children),
  ScrollView: ({ children, ...props }: MockProps) => React.createElement('scrollview', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));

vi.mock('expo-router', () => ({ router: { push: routerPush } }));

vi.mock('lucide-react-native', () => {
  const icon = (name: string) => (props: MockProps) => React.createElement('icon', { ...props, name });
  return {
    Coins: icon('Coins'),
    Gift: icon('Gift'),
    ImageIcon: icon('ImageIcon'),
    Play: icon('Play'),
    Rocket: icon('Rocket'),
    Send: icon('Send'),
    Video: icon('Video'),
  };
});

// The poster, the bones, the feed's video tile and the type have suites of
// their own; here they are the props the shelf hands them.
vi.mock('@/components/media-preview', () => ({
  StableMediaImage: (props: MockProps) => React.createElement('stable-image', props),
}));
vi.mock('@/components/feed-video-preview', () => ({
  FeedVideoPreview: (props: MockProps) => React.createElement('feed-video-preview', props),
}));
vi.mock('@/lib/use-preview-playback-allowed', () => ({
  usePreviewPlaybackAllowed: () => playbackSettings.previewsAllowed,
}));
vi.mock('@/components/skeleton', () => ({
  SkeletonBone: (props: MockProps) => React.createElement('skeleton-bone', props),
}));
vi.mock('@/components/ui', () => ({
  AppText: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
}));

vi.mock('@/lib/motion', () => ({
  MotionView: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  usePressMotion: () => ({ animatedStyle: {}, onPressIn: vi.fn(), onPressOut: vi.fn() }),
  useReducedMotion: () => autoAdvanceEnv.reducedMotion,
}));

// What the row's auto-advance reads about the screen around it
// (`lib/home-shelf-auto-advance.ts` holds the rule and has its own suite). The
// react-native mock above carries neither AppState nor AccessibilityInfo, and
// Expo Router's navigation entry pulls in the navigation container,
// which does not resolve here — as `home-dashboard.test.tsx` mocks it too.
vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => autoAdvanceEnv.focused }));
vi.mock('@/lib/app-foreground', () => ({ useAppForeground: () => autoAdvanceEnv.foreground }));
// VoiceOver or TalkBack, as `useScreenReaderRunning` reads it (its own module
// reads AccessibilityInfo, which the react-native mock above leaves out).
vi.mock('@/components/notice-card', () => ({ useScreenReaderRunning: () => autoAdvanceEnv.screenReader }));

vi.mock('@/lib/theme-context', async () => {
  const { themes } = await import('../lib/theme');
  return { useAppTheme: () => themes.dark };
});

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { HomeShelf } from '../components/home-shelf';
import { createFeedVideoActivationStore, FeedVideoActivationContext, type FeedVideoActivationStore } from '../lib/feed-video-activation';
import { MIN_HIT_TARGET_PT } from '../lib/hit-target';
import { SHOWCASE_SETTLE_CONFIRM_MS } from '../lib/showcase-feed-activation';
import type { HomeShelfCreation, HomeShelfItem, HomeShelfResponse } from '../lib/types';

const shelf = mobileApiContract.endpoints.getHomeShelf as unknown as {
  response: HomeShelfResponse;
  responseVariants: { member: { response: HomeShelfResponse } };
};

function render(element: React.ReactElement) {
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(element);
  });
  return tree;
}

const pressables = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => String(node.type) === 'pressable');
const allText = (node: renderer.ReactTestInstance) => node.findAll((child) => String(child.type) === 'text')
  .map((child) => child.props.children)
  .join(' | ');
const byLabel = (tree: renderer.ReactTestRenderer, label: string) => (
  pressables(tree).find((node) => String(node.props.accessibilityLabel).startsWith(label))!
);

function renderShelf(items: HomeShelfItem[], overrides: Partial<React.ComponentProps<typeof HomeShelf>> = {}) {
  const onMake = vi.fn();
  const tree = render(
    <HomeShelf
      items={items}
      isLoading={false}
      offerFreeToTry={false}
      horizontalPadding={18}
      contentWidth={354}
      activeRenders={0}
      pendingId={null}
      onMake={onMake}
      {...overrides}
    />,
  );
  return { tree, onMake };
}

beforeEach(() => {
  routerPush.mockReset();
  playbackSettings.previewsAllowed = true;
  autoAdvanceEnv.screenReader = false;
});

describe('the Make this shelf', () => {
  it('draws the cards in the order the server sent them, then the tools', () => {
    const { tree } = renderShelf(shelf.responseVariants.member.response.items);

    expect(pressables(tree).map((node) => node.props.accessibilityLabel)).toEqual([
      'See all creations',
      'Paper boat on a sunlit pond, Grok Imagine, 15 credits, by @magicbooklet',
      'Serum on a stone pedestal, Nano Banana Pro, 18 credits, by @magicbooklet',
      'Share your first post. Post a creation or a tip to the feed.',
      'Make anyone dance, New model, Kling 3.0 Motion, Priced by clip length, by @magicbooklet',
      'Invite friends, earn credits. You get 5% of their top-ups in credits. They get 5% extra on their first.',
      'New image',
      'New video',
      'New motion',
    ]);
    expect(allText(tree.root)).toContain('Make this');
    expect(tree.root.find((node) => String(node.type) === 'scrollview').props.horizontal).toBe(true);
  });

  it('reads a card its badge, and tells a guest that Make this signs in first', () => {
    const member = renderShelf(shelf.responseVariants.member.response.items).tree;
    expect(byLabel(member, 'Paper boat').props.accessibilityLabel).not.toContain('Free to try');
    expect(byLabel(member, 'Paper boat').props.accessibilityHint).toBe('Opens the creator with this prompt and settings');

    const guest = renderShelf(shelf.response.items, { offerFreeToTry: true, signsInFirst: true }).tree;
    expect(byLabel(guest, 'Paper boat').props.accessibilityLabel)
      .toBe('Paper boat on a sunlit pond, Free to try, Grok Imagine, 15 credits, by @magicbooklet');
    expect(byLabel(guest, 'Paper boat').props.accessibilityHint)
      .toBe('Opens sign-in, then the creator with this prompt and settings');
  });

  it("hands a creation to the screen to remix, and opens an offer's screen", () => {
    const { tree, onMake } = renderShelf(shelf.responseVariants.member.response.items);

    renderer.act(() => {
      byLabel(tree, 'Paper boat').props.onPress();
      byLabel(tree, 'Share your first post').props.onPress();
      byLabel(tree, 'Invite friends').props.onPress();
      byLabel(tree, 'New motion').props.onPress();
      byLabel(tree, 'See all creations').props.onPress();
    });

    expect(onMake).toHaveBeenCalledTimes(1);
    expect((onMake.mock.calls[0][0] as HomeShelfCreation).post.id).toBe('post-1');
    expect(routerPush.mock.calls.map(([route]) => route)).toEqual(['/post/new', '/invite', '/create/motion', '/(tabs)/showcase']);
  });

  it('says "Free to try" only to someone still owed the welcome credits', () => {
    const offered = renderShelf(shelf.response.items, { offerFreeToTry: true }).tree;
    const member = renderShelf(shelf.response.items, { offerFreeToTry: false }).tree;

    expect(allText(offered.root)).toContain('Free to try');
    expect(allText(member.root)).not.toContain('Free to try');
    // The launch keeps its own badge either way.
    expect(allText(member.root)).toContain('New model');
  });

  it('holds its place with bones while the first answer loads', () => {
    const { tree } = renderShelf([], { isLoading: true });

    expect(pressables(tree)).toHaveLength(0);
    const progress = tree.root.find((node) => String(node.type) === 'view' && node.props.accessibilityRole === 'progressbar');
    expect(progress.props.accessibilityLabel).toBe('Loading creations');
    expect(progress.findAll((node) => String(node.type) === 'skeleton-bone')).toHaveLength(3);
    expect(tree.root.find((node) => String(node.type) === 'scrollview').props.scrollEnabled).toBe(false);
  });

  it('offers the three tools when there are no creations, in the same row', () => {
    const { tree } = renderShelf([]);

    expect(allText(tree.root)).toContain('Start creating');
    expect(pressables(tree).map((node) => node.props.accessibilityLabel)).toEqual(['New image', 'New video', 'New motion']);
    renderer.act(() => byLabel(tree, 'New video').props.onPress());
    expect(routerPush).toHaveBeenCalledWith('/create/video');
  });

  it("puts renders in progress in the subtitle's place, opening Creations", () => {
    const { tree } = renderShelf(shelf.response.items, { activeRenders: 2 });

    const line = byLabel(tree, '2 renders in progress');
    expect(line.props.accessibilityHint).toBe('Opens your creations');
    expect(allText(tree.root)).not.toContain('Real creations, one tap to make your own');
    renderer.act(() => line.props.onPress());
    expect(routerPush).toHaveBeenCalledWith({ pathname: '/profile', params: { tab: 'Creations' } });
  });

  it('waits on the remix being opened: that card says so, and no card takes a second tap', () => {
    const { tree } = renderShelf(shelf.response.items, { pendingId: 'post-1' });

    const opening = byLabel(tree, 'Paper boat');
    expect(opening.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(allText(opening)).toContain('Opening');
    expect(byLabel(tree, 'Serum').props.disabled).toBe(true);
  });

  it('gives every control a full hit region', () => {
    for (const items of [shelf.responseVariants.member.response.items, [] as HomeShelfItem[]]) {
      const { tree } = renderShelf(items, { activeRenders: items.length ? 1 : 0 });
      for (const node of pressables(tree)) {
        const style = (node.props.style ?? {}) as { height?: number; minHeight?: number };
        const slop = (node.props.hitSlop ?? { top: 0, bottom: 0 }) as { top: number; bottom: number };
        const drawn = style.height ?? style.minHeight ?? 0;
        expect(drawn + slop.top + slop.bottom, String(node.props.accessibilityLabel)).toBeGreaterThanOrEqual(MIN_HIT_TARGET_PT);
      }
    }
  });
});

describe("the shelf's clips", () => {
  const items = () => shelf.responseVariants.member.response.items;
  const inHome = (store: FeedVideoActivationStore, lineup: HomeShelfItem[], onPlaybackCandidatesChange: () => void) => (
    <FeedVideoActivationContext.Provider value={store}>
      <HomeShelf
        items={lineup}
        isLoading={false}
        offerFreeToTry={false}
        horizontalPadding={18}
        contentWidth={354}
        activeRenders={0}
        pendingId={null}
        onMake={vi.fn()}
        onPlaybackCandidatesChange={onPlaybackCandidatesChange}
      />
    </FeedVideoActivationContext.Provider>
  );
  const renderInHome = (store: FeedVideoActivationStore, onPlaybackCandidatesChange = vi.fn()) => {
    const tree = render(inHome(store, items(), onPlaybackCandidatesChange));
    return { tree, onPlaybackCandidatesChange };
  };
  const playGlyphs = (tree: renderer.ReactTestRenderer) => tree.root
    .findAll((node) => String(node.type) === 'icon' && node.props.name === 'Play');
  // Resting at `x` in a 390pt row, as a momentum end reports it.
  const restAt = (x: number) => ({ nativeEvent: { contentOffset: { x }, layoutMeasurement: { width: 390 } } });
  // One card step: a card (149pt at this width) and the gap after it.
  const STEP = 149 + 12;
  const clipTile = (tree: renderer.ReactTestRenderer, postId: string) => tree.root
    .findAll((node) => String(node.type) === 'feed-video-preview')
    .find((node) => node.props.streamUrl === items()
      .find((item): item is HomeShelfCreation => item.kind === 'creation' && item.id === postId)?.clipUrl)!;
  const rowOf = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => String(node.type) === 'scrollview');

  it("plays a card's clip only while it holds one of the shelf's playing slots, under its own id", () => {
    const store = createFeedVideoActivationStore();
    const { tree } = renderInHome(store);

    expect(clipTile(tree, 'post-1').props).toMatchObject({
      active: false,
      prepared: false,
      retryable: false,
      height: '100%',
      // Shelf starts are not feed starts: the fleet's feed metrics leave them out.
      metricsSurface: null,
    });
    // The tool's own accent, as a hex the tile can add an alpha to.
    expect(clipTile(tree, 'post-1').props.accent).toMatch(/^#[0-9a-f]{6}$/i);
    expect(playGlyphs(tree)).toHaveLength(2);

    // The feed's own card for the same post is not the shelf's.
    renderer.act(() => store.publish({ activeIds: ['post-1'] }));
    expect(clipTile(tree, 'post-1').props.active).toBe(false);

    renderer.act(() => store.publish({ activeIds: ['home-shelf:post-1'] }));
    expect(clipTile(tree, 'post-1').props.active).toBe(true);
    expect(clipTile(tree, 'post-3').props.active).toBe(false);
    // Elected, but its player has not drawn: the poster shows, with its glyph.
    expect(playGlyphs(tree)).toHaveLength(2);

    renderer.act(() => clipTile(tree, 'post-1').props.onReadyChange(true));
    expect(store.isReady('home-shelf:post-1')).toBe(true);
    // A playing clip wears no play glyph; the one waiting still does.
    expect(playGlyphs(tree)).toHaveLength(1);

    // A failure takes the frame away, and the glyph comes back with the poster.
    renderer.act(() => clipTile(tree, 'post-1').props.onReadyChange(false));
    expect(playGlyphs(tree)).toHaveLength(2);
  });

  it('keeps every clip on its poster where previews may not play (Reduce Motion, Autoplay previews off)', () => {
    playbackSettings.previewsAllowed = false;
    const store = createFeedVideoActivationStore();
    store.publish({ activeIds: ['home-shelf:post-1'] });
    const { tree } = renderInHome(store);

    expect(clipTile(tree, 'post-1').props.active).toBe(false);
  });

  it('shows posters alone outside Home, where no election runs', () => {
    const { tree } = renderShelf(items());

    expect(tree.root.findAll((node) => String(node.type) === 'feed-video-preview')).toHaveLength(0);
    expect(tree.root.findAll((node) => String(node.type) === 'stable-image')).toHaveLength(3);
  });

  it('puts up the first clip card in view, and the next once the row rests on it', () => {
    const { tree, onPlaybackCandidatesChange } = renderInHome(createFeedVideoActivationStore());
    // Nothing is known to be in view before the row has a width, so nothing is said.
    expect(onPlaybackCandidatesChange).not.toHaveBeenCalled();

    renderer.act(() => rowOf(tree).props.onLayout({ nativeEvent: { layout: { width: 390 } } }));
    expect(onPlaybackCandidatesChange.mock.lastCall?.[0]?.[0]).toMatchObject({ id: 'home-shelf:post-1', mediaKind: 'video' });

    // Resting on the fourth card (the motion clip), three card steps along.
    renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(3 * STEP)));
    expect(onPlaybackCandidatesChange.mock.lastCall?.[0]?.[0]).toMatchObject({ id: 'home-shelf:post-3' });

    const calls = onPlaybackCandidatesChange.mock.calls.length;
    renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(3 * STEP + 4)));
    // The same card: nothing new to tell.
    expect(onPlaybackCandidatesChange.mock.calls).toHaveLength(calls);
  });

  it("waits out a finger's lift: the snap and any coast come first", () => {
    vi.useFakeTimers();
    try {
      const { tree, onPlaybackCandidatesChange } = renderInHome(createFeedVideoActivationStore());
      const lastCandidate = () => onPlaybackCandidatesChange.mock.lastCall?.[0]?.[0];
      renderer.act(() => rowOf(tree).props.onLayout({ nativeEvent: { layout: { width: 390 } } }));
      expect(lastCandidate()).toMatchObject({ id: 'home-shelf:post-1' });

      // A fling: lifted at x 120, which shows no clip card, with momentum after it.
      const calls = onPlaybackCandidatesChange.mock.calls.length;
      renderer.act(() => rowOf(tree).props.onScrollBeginDrag());
      renderer.act(() => rowOf(tree).props.onScrollEndDrag(restAt(120)));
      renderer.act(() => rowOf(tree).props.onMomentumScrollBegin());
      renderer.act(() => { vi.advanceTimersByTime(SHOWCASE_SETTLE_CONFIRM_MS); });
      expect(onPlaybackCandidatesChange.mock.calls).toHaveLength(calls);
      renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(3 * STEP)));
      expect(lastCandidate()).toMatchObject({ id: 'home-shelf:post-3' });

      // A lift no momentum follows rests where iOS says the snap lands, once
      // the confirm window has passed with no momentum.
      renderer.act(() => rowOf(tree).props.onScrollBeginDrag());
      renderer.act(() => rowOf(tree).props.onScrollEndDrag({
        nativeEvent: { contentOffset: { x: 40 }, targetContentOffset: { x: 0, y: 0 }, layoutMeasurement: { width: 390 } },
      }));
      expect(lastCandidate()).toMatchObject({ id: 'home-shelf:post-3' });
      renderer.act(() => { vi.advanceTimersByTime(SHOWCASE_SETTLE_CONFIRM_MS); });
      expect(lastCandidate()).toMatchObject({ id: 'home-shelf:post-1' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('follows a scroll with no finger in it (TalkBack, a keyboard) once it stops', () => {
    vi.useFakeTimers();
    try {
      const { tree, onPlaybackCandidatesChange } = renderInHome(createFeedVideoActivationStore());
      renderer.act(() => rowOf(tree).props.onLayout({ nativeEvent: { layout: { width: 390 } } }));
      renderer.act(() => rowOf(tree).props.onScroll(restAt(2 * STEP)));
      renderer.act(() => rowOf(tree).props.onScroll(restAt(3 * STEP)));
      expect(onPlaybackCandidatesChange.mock.lastCall?.[0]?.[0]).toMatchObject({ id: 'home-shelf:post-1' });
      renderer.act(() => { vi.advanceTimersByTime(SHOWCASE_SETTLE_CONFIRM_MS); });
      expect(onPlaybackCandidatesChange.mock.lastCall?.[0]?.[0]).toMatchObject({ id: 'home-shelf:post-3' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('passes over a clip that failed, until the lineup changes', () => {
    const store = createFeedVideoActivationStore();
    const onPlaybackCandidatesChange = vi.fn();
    const lineup = items();
    const tree = render(inHome(store, lineup, onPlaybackCandidatesChange));
    renderer.act(() => rowOf(tree).props.onLayout({ nativeEvent: { layout: { width: 390 } } }));
    expect(onPlaybackCandidatesChange.mock.lastCall?.[0]?.[0]).toMatchObject({ id: 'home-shelf:post-1' });

    renderer.act(() => clipTile(tree, 'post-1').props.onPlaybackFailed());
    // No other clip card in view: the slot goes back to the feed.
    expect(onPlaybackCandidatesChange).toHaveBeenLastCalledWith([]);
    renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(3 * STEP)));
    expect(onPlaybackCandidatesChange.mock.lastCall?.[0]?.[0]).toMatchObject({ id: 'home-shelf:post-3' });
    renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(0)));
    expect(onPlaybackCandidatesChange).toHaveBeenLastCalledWith([]);

    // A new answer from the server is a new lineup: its clips all get a try.
    renderer.act(() => tree.update(inHome(store, [...lineup], onPlaybackCandidatesChange)));
    expect(onPlaybackCandidatesChange.mock.lastCall?.[0]?.[0]).toMatchObject({ id: 'home-shelf:post-1' });
  });
});

describe('the row as a ring', () => {
  // The member row: the boat (a clip), the serum, Post, the dance (a clip),
  // Invite and the tools tile, drawn twice once the row cycles: twelve cards.
  const items = () => shelf.responseVariants.member.response.items;
  const STEP = 149 + 12;
  const restAt = (x: number) => ({ nativeEvent: { contentOffset: { x }, layoutMeasurement: { width: 390 } } });
  const rowOf = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => String(node.type) === 'scrollview');
  /** Every card's outermost view, in the order the row draws them. */
  const cardRoots = (tree: renderer.ReactTestRenderer) => rowOf(tree)
    .findAll((node) => String(node.type) === 'view' && node.props.collapsable === false);
  /** A card by the first words a screen reader would read on it. */
  const cardName = (root: renderer.ReactTestInstance) => String(
    root.findAll((node) => String(node.type) === 'pressable')[0]?.props.accessibilityLabel,
  ).split(',')[0].split('.')[0];
  const boatTiles = (tree: renderer.ReactTestRenderer) => tree.root
    .findAll((node) => String(node.type) === 'feed-video-preview')
    .filter((node) => node.props.streamUrl === (items()[0] as HomeShelfCreation).clipUrl);

  function renderRing(options: { scrollTo?: (to: { x: number; animated: boolean }) => void } = {}) {
    const store = createFeedVideoActivationStore();
    const onPlaybackCandidatesChange = vi.fn();
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(
        <FeedVideoActivationContext.Provider value={store}>
          <HomeShelf
            items={items()}
            isLoading={false}
            offerFreeToTry={false}
            horizontalPadding={18}
            contentWidth={354}
            activeRenders={0}
            pendingId={null}
            onMake={vi.fn()}
            onPlaybackCandidatesChange={onPlaybackCandidatesChange}
          />
        </FeedVideoActivationContext.Provider>,
        { createNodeMock: (element) => (String(element.type) === 'scrollview' ? { scrollTo: options.scrollTo ?? vi.fn() } : null) },
      );
    });
    renderer.act(() => rowOf(tree).props.onLayout({ nativeEvent: { layout: { width: 390 } } }));
    return { tree, store, onPlaybackCandidatesChange };
  }

  it('draws every card twice once the row cycles, each a full card that can play', () => {
    const { tree } = renderRing();
    const roots = cardRoots(tree);

    expect(roots.map(cardName)).toEqual([
      'Paper boat on a sunlit pond', 'Serum on a stone pedestal', 'Share your first post', 'Make anyone dance', 'Invite friends', 'New image',
      'Paper boat on a sunlit pond', 'Serum on a stone pedestal', 'Share your first post', 'Make anyone dance', 'Invite friends', 'New image',
    ]);
    // No poster-only copies: both drawings carry the clip tile for the boat
    // and the dance, and only the serum, a still, draws a picture alone.
    expect(boatTiles(tree)).toHaveLength(2);
    expect(tree.root.findAll((node) => String(node.type) === 'feed-video-preview')).toHaveLength(4);
    expect(tree.root.findAll((node) => String(node.type) === 'stable-image')).toHaveLength(2);
    // A screen reader reads each card once: the second drawing is hidden from it.
    expect(roots.map((root) => root.props.accessibilityElementsHidden)).toEqual([...Array(6).fill(false), ...Array(6).fill(true)]);
    expect(roots[6].props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('holds what is on screen still while the ring turns, and redraws the row in that same frame', () => {
    const { tree } = renderRing();
    expect(rowOf(tree).props.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 0 });

    // Android redraws a scroll view for a new offset a frame late; a change to
    // its own (transparent) background in the turn's commit redraws it then.
    const before = rowOf(tree).props.style.backgroundColor;
    renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(6 * STEP)));
    const after = rowOf(tree).props.style.backgroundColor;
    expect(after).not.toBe(before);
    expect(after).toMatch(/^rgba\(\d+, \d+, \d+, 0\)$/);
    // A rest that turns nothing leaves it alone.
    renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(4 * STEP)));
    expect(rowOf(tree).props.style.backgroundColor).toBe(after);
  });

  it("plays the boat of the second drawing in the second place, where a copy's poster used to sit", () => {
    const { tree, onPlaybackCandidatesChange } = renderRing();

    // Five steps along: the tools tile in the first place, the boat again in the second.
    renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(5 * STEP)));
    expect(onPlaybackCandidatesChange.mock.lastCall?.[0]?.map((candidate: { id: string }) => candidate.id))
      .toEqual(['home-shelf:post-1~1']);
  });

  it('turns the cards behind the left edge to the end, leaving the playing card on screen exactly as it was', () => {
    const { tree, store, onPlaybackCandidatesChange } = renderRing();
    renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(5 * STEP)));
    renderer.act(() => store.publish({ activeIds: ['home-shelf:post-1~1'] }));
    const playing = boatTiles(tree).find((node) => node.props.active)!;
    const firstBoat = boatTiles(tree).find((node) => !node.props.active)!;
    expect(playing).toBeDefined();
    const reported = onPlaybackCandidatesChange.mock.calls.length;

    // One step on: past the middle stop (the fifth of nine), so the first card
    // of the row, long gone off the left edge, is drawn again at the end.
    renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(6 * STEP)));

    expect(cardRoots(tree).map(cardName)[0]).toBe('Serum on a stone pedestal');
    expect(cardRoots(tree).map(cardName)[11]).toBe('Paper boat on a sunlit pond');
    // The playing card is the same mounted card — same player — and still playing.
    expect(boatTiles(tree).find((node) => node.props.active)).toBe(playing);
    // The boat that went round is a new card at the end.
    expect(boatTiles(tree)).not.toContain(firstBoat);
    // And a turn changes nothing on screen, so Home is told nothing new.
    expect(onPlaybackCandidatesChange.mock.calls).toHaveLength(reported);
  });

  it('keeps every card on screen readable to assistive technology after the ring has turned', () => {
    const { tree } = renderRing();
    // Six steps along, turned back to the fifth: the cards from the fourth to
    // the sixth place of the row are on screen, and two of them are now the
    // second drawing's.
    renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(6 * STEP)));
    const roots = cardRoots(tree);
    const onScreen = roots.filter((_, index) => {
      const left = 18 + index * STEP - 5 * STEP;
      return left + 149 > 0 && left < 390;
    });
    expect(onScreen.length).toBeGreaterThanOrEqual(3);
    for (const root of onScreen) expect(root.props.accessibilityElementsHidden, cardName(root)).toBe(false);
    // Each card of the lineup is still read once.
    expect(roots.filter((root) => !root.props.accessibilityElementsHidden).map(cardName).sort()).toEqual([
      'Invite friends', 'Make anyone dance', 'New image', 'Paper boat on a sunlit pond', 'Serum on a stone pedestal', 'Share your first post',
    ]);
  });

  it('draws the lineup once and holds still while VoiceOver or TalkBack runs', () => {
    vi.useFakeTimers();
    try {
      autoAdvanceEnv.screenReader = true;
      const scrollTo = vi.fn();
      const { tree } = renderRing({ scrollTo });
      expect(cardRoots(tree).map(cardName)).toEqual([
        'Paper boat on a sunlit pond', 'Serum on a stone pedestal', 'Share your first post', 'Make anyone dance', 'Invite friends', 'New image',
      ]);
      expect(cardRoots(tree).every((root) => root.props.accessibilityElementsHidden === false)).toBe(true);
      // No step of its own, and a rest far along turns nothing.
      renderer.act(() => { vi.advanceTimersByTime(12_000); });
      expect(scrollTo).not.toHaveBeenCalled();
      renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(3 * STEP)));
      expect(cardRoots(tree).map(cardName)[0]).toBe('Paper boat on a sunlit pond');
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts a new row when the cards change width, since its rests were measured in the old one', () => {
    const { tree } = renderRing();
    const row = rowOf(tree);
    renderer.act(() => tree.update(
      <FeedVideoActivationContext.Provider value={createFeedVideoActivationStore()}>
        <HomeShelf
          items={items()}
          isLoading={false}
          offerFreeToTry={false}
          horizontalPadding={18}
          contentWidth={600}
          activeRenders={0}
          pendingId={null}
          onMake={vi.fn()}
        />
      </FeedVideoActivationContext.Provider>,
    ));
    expect(rowOf(tree)).not.toBe(row);
  });

  it('steps on from the turned offset, one card forward', () => {
    vi.useFakeTimers();
    try {
      const scrollTo = vi.fn();
      const { tree } = renderRing({ scrollTo });
      renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(6 * STEP)));
      renderer.act(() => { vi.advanceTimersByTime(4000); });

      // Turned back to the fifth stop, so the next step is to the sixth again.
      expect(scrollTo).toHaveBeenLastCalledWith({ x: 6 * STEP, animated: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts a new lineup on a row of its own, at the start; the same lineup sent again keeps its row', () => {
    const store = createFeedVideoActivationStore();
    const onPlaybackCandidatesChange = vi.fn();
    const element = (lineup: HomeShelfItem[]) => (
      <FeedVideoActivationContext.Provider value={store}>
        <HomeShelf
          items={lineup}
          isLoading={false}
          offerFreeToTry={false}
          horizontalPadding={18}
          contentWidth={354}
          activeRenders={0}
          pendingId={null}
          onMake={vi.fn()}
          onPlaybackCandidatesChange={onPlaybackCandidatesChange}
        />
      </FeedVideoActivationContext.Provider>
    );
    const tree = render(element(items()));
    renderer.act(() => rowOf(tree).props.onLayout({ nativeEvent: { layout: { width: 390 } } }));
    renderer.act(() => rowOf(tree).props.onMomentumScrollEnd(restAt(3 * STEP)));
    const row = rowOf(tree);

    renderer.act(() => tree.update(element([...items()])));
    expect(rowOf(tree)).toBe(row);

    renderer.act(() => tree.update(element(items().filter((item) => item.id !== 'invite'))));
    expect(rowOf(tree)).not.toBe(row);
    renderer.act(() => rowOf(tree).props.onLayout({ nativeEvent: { layout: { width: 390 } } }));
    expect(onPlaybackCandidatesChange.mock.lastCall?.[0]?.[0]).toMatchObject({ id: 'home-shelf:post-1' });
  });
});

describe('the row on a wide window', () => {
  // Home's 430pt column less its two 18pt gutters, as a foldable or a tablet
  // draws it: cards of 166, a step of 178.
  const COLUMN_CONTENT = 394;
  const items = () => shelf.responseVariants.member.response.items;
  const rowOf = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => String(node.type) === 'scrollview');

  it("keeps to the column's content edges, where a phone's row runs to the screen's", () => {
    const phone = renderShelf(items()).tree;
    expect(rowOf(phone).props.style).toMatchObject({ marginHorizontal: 0 });
    expect(rowOf(phone).props.contentContainerStyle).toMatchObject({ paddingHorizontal: 18 });

    // The gutter holds the row itself in: its first card rests on the title's
    // edge and nothing of the card before it shows left of that, in the middle
    // of the screen where the column ends (the W6 sweep's finding 1).
    const wide = renderShelf(items(), { contentWidth: COLUMN_CONTENT, keepsToColumn: true }).tree;
    expect(rowOf(wide).props.style).toMatchObject({ marginHorizontal: 18 });
    expect(rowOf(wide).props.contentContainerStyle).toMatchObject({ paddingHorizontal: 0 });
  });

  it("counts what is in view from the row's own edge", () => {
    const onPlaybackCandidatesChange = vi.fn();
    const tree = render(
      <FeedVideoActivationContext.Provider value={createFeedVideoActivationStore()}>
        <HomeShelf
          items={items()}
          isLoading={false}
          offerFreeToTry={false}
          horizontalPadding={18}
          contentWidth={COLUMN_CONTENT}
          keepsToColumn
          activeRenders={0}
          pendingId={null}
          onMake={vi.fn()}
          onPlaybackCandidatesChange={onPlaybackCandidatesChange}
        />
      </FeedVideoActivationContext.Provider>,
    );
    renderer.act(() => rowOf(tree).props.onLayout({ nativeEvent: { layout: { width: COLUMN_CONTENT } } }));
    expect(onPlaybackCandidatesChange.mock.lastCall?.[0]?.[0]).toMatchObject({ id: 'home-shelf:post-1' });

    // 90pt on, the first card (0 to 166 in the row) is mostly past the row's
    // left edge, and no other clip card is in view. Counted from a phone's
    // gutter (18 to 184) it would still be in view, and would go on playing.
    renderer.act(() => rowOf(tree).props.onMomentumScrollEnd({
      nativeEvent: { contentOffset: { x: 90 }, layoutMeasurement: { width: COLUMN_CONTENT } },
    }));
    expect(onPlaybackCandidatesChange).toHaveBeenLastCalledWith([]);
  });
});
