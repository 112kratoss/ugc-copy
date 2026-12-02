(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import type { ImmersivePreviewItem } from '../lib/immersive-preview-view-model';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

// A remix's credit line opens its post or creator through the router (`RemixCreditLine`).
vi.mock('expo-router', () => ({ router: { push: vi.fn() } }));
vi.mock('react-native', () => {
  const animatedValue = () => ({
    interpolate: () => 0,
    setValue: () => undefined,
    stopAnimation: () => undefined,
  });
  return {
    ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
    Animated: {
      Value: function Value() { return animatedValue(); },
      View: ({ children, ...props }: MockProps) => React.createElement('animated-view', props, children),
      multiply: () => 1,
      sequence: () => ({ start: () => undefined }),
      timing: () => ({ start: () => undefined }),
    },
    Easing: { out: () => undefined, quad: undefined, cubic: undefined },
    Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
    Pressable: ({ children, style, ...props }: MockProps) => React.createElement('pressable', {
      ...props,
      style: typeof style === 'function' ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false }) : style,
    }, children),
    Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
    View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  };
});
vi.mock('expo-image', () => ({ Image: (props: MockProps) => React.createElement('image', props) }));
vi.mock('lucide-react-native', () => {
  const icon = (name: string) => (props: MockProps) => React.createElement(`${name}-icon`, props);
  return {
    ArrowLeft: icon('arrow-left'),
    ChevronLeft: icon('chevron-left'),
    Eye: icon('eye'),
    FileText: icon('file'),
    Globe: icon('globe'),
    Heart: icon('heart'),
    Images: icon('images'),
    Lock: icon('lock'),
    LockKeyhole: icon('lock-keyhole'),
    MessageCircle: icon('message'),
    MoreHorizontal: icon('more'),
    Repeat2: icon('repeat'),
    Share: icon('share'),
    Share2: icon('share'),
    Wand2: icon('wand'),
    X: icon('x'),
  };
});
vi.mock('@/lib/motion', () => ({ useReducedMotion: () => true }));
vi.mock('@/components/reel-icon', () => ({ renderReelIcon: (icon: React.ReactElement) => icon }));
vi.mock('@/components/viewer-actions-menu', () => ({
  ViewerActionsMenu: ({ renderButton }: { renderButton: (onPress: () => void) => React.ReactElement }) => renderButton(() => undefined),
}));

import { ReelSlideChrome } from '../components/reel-chrome';
import { viewCountLabels } from '../lib/view-count/view-count';

function reelItem(overrides: Partial<ImmersivePreviewItem> = {}): ImmersivePreviewItem {
  return {
    id: 'post-1',
    source: 'showcase-feed',
    sourceType: 'showcase',
    title: 'Neon portrait',
    displayText: 'Neon portrait',
    mediaUrl: 'https://cdn.test/a.jpg',
    mediaKind: 'image',
    mediaItems: [],
    creatorLabel: '@luna',
    creatorAvatar: null,
    creatorUsername: 'luna',
    badge: '900 credits',
    saveLabel: 'Save',
    saveCount: 0,
    commentLabel: '0',
    commentCount: 0,
    canComment: true,
    isSaved: false,
    canSave: true,
    canShare: true,
    sharePath: '/showcase/post-1',
    recreateTool: 'image',
    recreatePrompt: 'neon portrait',
    remixAccess: 'paid-unlock',
    showcasePostId: 'post-1',
    generationId: 'gen-1',
    ownerPostId: null,
    availableActions: ['save', 'comment', 'share', 'unlock-remix', 'view-details'],
    disabledActions: {},
    details: {
      title: 'Neon portrait',
      prompt: '',
      body: '',
      categoryLabel: 'Image',
      sourceLabel: 'Showcase',
      creatorLabel: '@luna',
      creatorAvatar: null,
      saveCount: 0,
      remixCount: 0,
      unlock: {
        resourceId: 'asset-1',
        postId: 'post-1',
        title: 'Neon kit',
        accessMode: 'paid',
        priceLabel: '900 credits',
        previewText: null,
        resourceKinds: ['prompt', 'remix'],
        allowRemix: true,
      },
    },
    ...overrides,
  } as ImmersivePreviewItem;
}

function renderRail(item: ImmersivePreviewItem, handlers: { onUnlockRemix?: () => void; onRecreate?: () => void } = {}) {
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(
      <ReelSlideChrome
        item={item}
        width={390}
        height={844}
        topInset={0}
        bottomInset={0}
        pageIndex={0}
        follow={null}
        captionExpanded={false}
        onToggleCaption={vi.fn()}
        saveLoading={false}
        remixLoading={false}
        onSave={vi.fn()}
        onComments={vi.fn()}
        onShare={vi.fn()}
        onOpenDetails={vi.fn()}
        onUnlockRemix={handlers.onUnlockRemix ?? vi.fn()}
        onRecreate={handlers.onRecreate ?? vi.fn()}
        onActionsOpen={vi.fn()}
        onCreatorOpen={vi.fn()}
      />,
    );
  });
  return tree;
}

/** The rail from top to bottom, each button by its label. */
function railOrder(tree: renderer.ReactTestRenderer) {
  return tree.root
    .findAll((node) => String(node.type) === 'pressable' && typeof node.props.accessibilityLabel === 'string')
    .map((node) => node.props.accessibilityLabel as string);
}

/**
 * The rail carries no view count. It did from #929 until the rail was slimmed:
 * at 466pt it stood over 53% of an iPhone 17 Pro's height, and the count was
 * 56pt of that for something no one can act on. The web's phone rail had
 * already given it up the same way (`ShowcaseReelViewer`, "Not in a phone's
 * row, which has no room for another tile"), and the details page shows it on
 * both — `post-details-page.test.tsx` holds that end.
 *
 * The count's own rules (nothing at 0, nothing off a public post) stay the
 * shared module's, proven in `view-count.test.ts`.
 */
describe("the reel rail's views", () => {
  const open = { remixAccess: 'open' as const, availableActions: ['save', 'comment', 'share', 'recreate', 'view-details'] };

  it('draws no count, however many views the post has', () => {
    for (const labels of [viewCountLabels(1234), viewCountLabels(7), viewCountLabels(0), null]) {
      const tree = renderRail(reelItem({ ...open, commentCount: 2, commentLabel: '2', viewLabels: labels }));
      expect(tree.root.findAll((node) => node.props?.testID === 'reel-view-count')).toHaveLength(0);
      expect(tree.root.findAll((node) => String(node.type) === 'eye-icon')).toHaveLength(0);
    }
  });

  it('runs Save, Comment, Share, Details with nothing between them', () => {
    const tree = renderRail(reelItem({ ...open, commentCount: 2, commentLabel: '2', viewLabels: viewCountLabels(1234) }));
    expect(railOrder(tree).slice(0, 4)).toEqual(['Save', '2 comments', 'Share', 'Details']);
  });

});
