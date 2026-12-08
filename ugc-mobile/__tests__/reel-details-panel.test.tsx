(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImmersivePreviewItem } from '../lib/immersive-preview-view-model';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

vi.mock('react-native', () => {
  const animatedValue = () => ({
    interpolate: () => 0,
    setValue: () => undefined,
    stopAnimation: () => undefined,
  });
  return {
    Animated: {
      Value: function Value() { return animatedValue(); },
      View: ({ children, ...props }: MockProps) => React.createElement('animated-view', props, children),
      timing: () => ({ start: () => undefined, stop: () => undefined }),
    },
    Easing: { out: () => undefined, in: () => undefined, cubic: undefined, quad: undefined },
    StyleSheet: { hairlineWidth: 0.5 },
    Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
    View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  };
});
vi.mock('@/components/ui', () => ({
  IconButton: (props: MockProps) => React.createElement('icon-button', props),
}));
vi.mock('@/lib/platform-glyphs', () => ({ BackGlyph: () => null }));
vi.mock('@/lib/motion', () => ({ useReducedMotion: () => true }));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children, ...props }: MockProps) => React.createElement('reanimated-view', props, children) },
}));
vi.mock('@/components/post-details-page', () => ({
  PostDetailsPage: (props: MockProps) => React.createElement('post-details-page', props),
}));
vi.mock('@/components/comments-sheet', () => ({
  PostComments: (props: MockProps) => React.createElement('post-comments', props),
}));

import { ReelDetailsPanel, ReelDetailsPanelGround } from '../components/reel-details-panel';
import { createReelClosing } from '../lib/reel-closing';
import { REEL_SLIDE_BUILD_STEP_MS } from '../lib/reel-slide-build';
import { createViewerTopControls, ViewerTopControlsContext, type ViewerTopControls } from '../lib/viewer-top-controls';

function post(overrides: Partial<ImmersivePreviewItem> = {}): ImmersivePreviewItem {
  return {
    id: 'post-1',
    showcasePostId: 'post-1',
    title: 'Ramen with chili oil',
    canComment: true,
    commentCount: 4,
    creatorId: 'creator-1',
    details: { title: 'Ramen with chili oil' },
    ...overrides,
  } as ImmersivePreviewItem;
}

function renderPanel(props: Partial<React.ComponentProps<typeof ReelDetailsPanel>> = {}, controls?: ViewerTopControls) {
  const handlers = {
    onOpenComments: vi.fn(),
    onCloseComments: vi.fn(),
    onCommentCountChange: vi.fn(),
    onActionsOpen: vi.fn(),
    onCreatorOpen: vi.fn(),
    onRecreate: vi.fn(),
    onSave: vi.fn(),
    onShare: vi.fn(),
  };
  const closing = createReelClosing();
  const motion = { still: true };
  const reelStill = () => motion.still;
  const element = (next: Partial<React.ComponentProps<typeof ReelDetailsPanel>> = {}) => {
    const panel = (
    <ReelDetailsPanel
      item={post()}
      width={410}
      height={800}
      topInset={24}
      bottomInset={48}
      landed
      closing={closing}
      reelStill={reelStill}
      commentsOpen={false}
      authReturnTo="/viewer?source=showcase-feed&initialId=post-1"
      deliveryId={null}
      initialReplyToId={null}
      remixLoading={false}
      saveLoading={false}
      {...handlers}
      {...props}
      {...next}
    />
    );
    return controls ? <ViewerTopControlsContext.Provider value={controls}>{panel}</ViewerTopControlsContext.Provider> : panel;
  };
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(element());
  });
  const rerender = (next: Partial<React.ComponentProps<typeof ReelDetailsPanel>>) => {
    renderer.act(() => {
      tree.update(element(next));
    });
  };
  return { tree, handlers, closing, motion, rerender };
}

/** The reel rests on the post for one step of the build. */
function restOneStep() {
  renderer.act(() => {
    vi.advanceTimersByTime(REEL_SLIDE_BUILD_STEP_MS);
  });
}

describe('the details panel beside the reel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the post\'s details, whole and without a way back, as the swipe-left page did', () => {
    const { tree, handlers } = renderPanel();
    restOneStep();
    restOneStep();
    const details = tree.root.findByType('post-details-page' as never);
    expect(details.props.active).toBe(true);
    expect(details.props.parts).toBe(3);
    expect(details.props.width).toBe(410);
    // No page to go back from: the panel stands beside the media.
    expect(details.props.onBack).toBeUndefined();
    // Its Comments button opens the thread in the panel.
    expect(details.props.onComments).toBe(handlers.onOpenComments);
    expect(tree.root.findAllByType('post-comments' as never)).toHaveLength(0);
  });

  it('lands with the post\'s facts alone, and builds the rest and reads only while the reel rests on it', () => {
    const { tree } = renderPanel();
    const page = () => tree.root.findByType('post-details-page' as never);
    // The landing draws the facts, and reads nothing: not the recipe, the
    // settings or the stills (`active`).
    expect(page().props.parts).toBe(1);
    expect(page().props.active).toBe(false);
    restOneStep();
    expect(page().props.parts).toBe(2);
    expect(page().props.active).toBe(true);
    restOneStep();
    expect(page().props.parts).toBe(3);
    restOneStep();
    expect(page().props.parts).toBe(3);
  });

  it('starts again from the facts on the post a swipe lands on', () => {
    const { tree, rerender } = renderPanel();
    restOneStep();
    restOneStep();
    rerender({ item: post({ id: 'post-2', showcasePostId: 'post-2', title: 'Night market' }) });
    const page = tree.root.findByType('post-details-page' as never);
    expect(page.props.item.id).toBe('post-2');
    expect(page.props.parts).toBe(1);
    expect(page.props.active).toBe(false);
    // A reader swiping on before the step builds and reads nothing more.
    rerender({ item: post({ id: 'post-3', showcasePostId: 'post-3', title: 'Lanterns' }) });
    renderer.act(() => {
      vi.advanceTimersByTime(REEL_SLIDE_BUILD_STEP_MS - 1);
    });
    expect(tree.root.findByType('post-details-page' as never).props.parts).toBe(1);
    restOneStep();
    expect(tree.root.findByType('post-details-page' as never).props.parts).toBe(2);
  });

  it('holds its steps while the reel moves, and takes them once it rests', () => {
    const { tree, motion } = renderPanel();
    const page = () => tree.root.findByType('post-details-page' as never);
    motion.still = false;
    restOneStep();
    restOneStep();
    expect(page().props.parts).toBe(1);
    expect(page().props.active).toBe(false);
    motion.still = true;
    restOneStep();
    expect(page().props.parts).toBe(2);
  });

  it('draws a post opened on one of its sections whole at once, so its lead card does not push the page down', () => {
    const { tree } = renderPanel({ initialSection: 'resources' });
    const page = tree.root.findByType('post-details-page' as never);
    expect(page.props.parts).toBe(3);
    expect(page.props.active).toBe(true);
    expect(page.props.initialSection).toBe('resources');
  });

  it('builds nothing more while the reel has not landed', () => {
    const { tree } = renderPanel({ landed: false });
    restOneStep();
    restOneStep();
    const page = tree.root.findByType('post-details-page' as never);
    expect(page.props.parts).toBe(1);
    expect(page.props.active).toBe(false);
  });

  it('opens the thread in place of the details, and reads it only then', () => {
    const { tree, handlers } = renderPanel({ commentsOpen: true });
    const thread = tree.root.findByType('post-comments' as never);
    expect(thread.props.presentation).toBe('panel');
    expect(thread.props.postId).toBe('post-1');
    expect(thread.props.onClose).toBe(handlers.onCloseComments);
    expect(tree.root.findAllByType('post-details-page' as never)).toHaveLength(0);
    // Its way back to the details, over the thread.
    const back = tree.root.findByType('icon-button' as never);
    expect(back.props.label).toBe('Back to details');
    expect(back.props.onPress).toBe(handlers.onCloseComments);
  });

  it('offers no thread on a post that takes no comments', () => {
    const { tree } = renderPanel({ item: post({ canComment: false }), commentsOpen: true });
    expect(tree.root.findAllByType('post-comments' as never)).toHaveLength(0);
    expect(tree.root.findByType('post-details-page' as never).props.onComments).toBeUndefined();
  });

  it('darkens its side with the reel\'s own ground as the zoom runs', () => {
    const groundStyle = { opacity: 0.4 };
    const stageStyle = { opacity: 0.9 };
    const { tree } = renderPanel({ groundStyle, stageStyle });
    const layers = tree.root.findAllByType('reanimated-view' as never);
    expect(layers[0].props.style).toEqual(expect.arrayContaining([stageStyle]));
    expect(layers[1].props.style).toEqual(expect.arrayContaining([groundStyle]));
  });

  it('takes no touches and hides from a screen reader until the reel lands', () => {
    const { tree } = renderPanel({ landed: false });
    const surface = tree.root.findByType('animated-view' as never);
    expect(surface.props.pointerEvents).toBe('none');
    expect(surface.props.accessibilityElementsHidden).toBe(true);
    expect(surface.props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('waits, out of a tile by UIKit\'s zoom, for the push to have crossfaded to the reel, as Back does', () => {
    const controls = createViewerTopControls(false);
    const { tree } = renderPanel({}, controls);
    const surface = () => tree.root.findByType('animated-view' as never);
    expect(surface().props.pointerEvents).toBe('none');
    expect(surface().props.accessibilityElementsHidden).toBe(true);
    restOneStep();
    expect(tree.root.findByType('post-details-page' as never).props.parts).toBe(1);
    renderer.act(() => {
      controls.setShown(true);
    });
    expect(surface().props.pointerEvents).toBe('auto');
    expect(surface().props.accessibilityElementsHidden).toBe(false);
  });

  it('goes as the reel\'s close sets off, which it hears for itself', () => {
    const { tree, closing } = renderPanel();
    expect(tree.root.findByType('animated-view' as never).props.pointerEvents).toBe('auto');
    renderer.act(() => {
      closing.setClosing();
    });
    const surface = tree.root.findByType('animated-view' as never);
    expect(surface.props.pointerEvents).toBe('none');
    expect(surface.props.accessibilityElementsHidden).toBe(true);
  });
});

describe('the panel\'s place with no post in it', () => {
  it('keeps the panel\'s width, and clears with the reel\'s ground when given it', () => {
    const groundStyle = { opacity: 0.2 };
    const stageStyle = { opacity: 0.7 };
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<ReelDetailsPanelGround width={410} groundStyle={groundStyle} stageStyle={stageStyle} />);
    });
    expect(tree.root.findAllByType('view' as never)[0].props.style).toEqual({ width: 410 });
    const layers = tree.root.findAllByType('reanimated-view' as never);
    expect(layers[0].props.style).toEqual(expect.arrayContaining([stageStyle]));
    expect(layers[1].props.style).toEqual(expect.arrayContaining([groundStyle]));
  });
});
