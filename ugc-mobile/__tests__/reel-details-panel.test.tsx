(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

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

import { ReelDetailsPanel } from '../components/reel-details-panel';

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

function renderPanel(props: Partial<React.ComponentProps<typeof ReelDetailsPanel>> = {}) {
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
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(
      <ReelDetailsPanel
        item={post()}
        width={410}
        height={800}
        topInset={24}
        bottomInset={48}
        shown
        commentsOpen={false}
        authReturnTo="/viewer?source=showcase-feed&initialId=post-1"
        deliveryId={null}
        initialReplyToId={null}
        remixLoading={false}
        saveLoading={false}
        {...handlers}
        {...props}
      />,
    );
  });
  return { tree, handlers };
}

describe('the details panel beside the reel', () => {
  it('shows the post\'s details, whole and without a way back, as the swipe-left page did', () => {
    const { tree, handlers } = renderPanel();
    const details = tree.root.findByType('post-details-page' as never);
    expect(details.props.active).toBe(true);
    expect(details.props.width).toBe(410);
    // No page to go back from: the panel stands beside the media.
    expect(details.props.onBack).toBeUndefined();
    // Its Comments button opens the thread in the panel.
    expect(details.props.onComments).toBe(handlers.onOpenComments);
    expect(tree.root.findAllByType('post-comments' as never)).toHaveLength(0);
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

  it('takes no touches and hides from a screen reader while the reel is not up', () => {
    const { tree } = renderPanel({ shown: false });
    const surface = tree.root.findByType('animated-view' as never);
    expect(surface.props.pointerEvents).toBe('none');
    expect(surface.props.accessibilityElementsHidden).toBe(true);
    expect(surface.props.importantForAccessibility).toBe('no-hide-descendants');
  });
});
