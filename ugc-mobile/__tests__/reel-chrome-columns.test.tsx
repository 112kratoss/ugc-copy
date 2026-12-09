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

/**
 * The rail split into columns in a short wide window (`lib/reel-chrome-layout.ts`),
 * as `ReelSlideChrome` draws it: the buttons in reading order, the first column
 * nearest the picture, the ••• last; and a phone's one column, unchanged.
 */

function reelItem(overrides: Partial<ImmersivePreviewItem> = {}): ImmersivePreviewItem {
  return {
    id: 'post-1',
    source: 'showcase-feed',
    sourceType: 'showcase',
    title: 'Ramen with chili oil',
    displayText: 'Ramen with chili oil',
    mediaUrl: 'https://cdn.test/a.jpg',
    mediaKind: 'image',
    mediaItems: [{ id: 'm1', mediaKind: 'image', url: 'https://cdn.test/a.jpg', width: 900, height: 1600 }],
    creatorLabel: '@magicbooklet',
    creatorAvatar: null,
    creatorUsername: 'magicbooklet',
    badge: 'Free recipe',
    saveLabel: 'Save',
    saveCount: 3,
    commentLabel: '0',
    commentCount: 0,
    canComment: true,
    isSaved: false,
    canSave: true,
    canShare: true,
    sharePath: '/showcase/post-1',
    remixAccess: 'open',
    availableActions: ['save', 'comment', 'share', 'recreate', 'view-details'],
    disabledActions: {},
    details: { title: 'Ramen with chili oil' },
    ...overrides,
  } as ImmersivePreviewItem;
}

function renderChrome(item: ImmersivePreviewItem, size: { width: number; height: number; topInset: number; bottomInset: number }) {
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(
      <ReelSlideChrome
        item={item}
        {...size}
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
        onUnlockRemix={vi.fn()}
        onRecreate={vi.fn()}
        onActionsOpen={vi.fn()}
        onCreatorOpen={vi.fn()}
      />,
    );
  });
  return tree;
}

type Node = renderer.ReactTestInstance;
const labelsIn = (node: Node) => node
  .findAll((child) => String(child.type) === 'pressable' && typeof child.props.accessibilityLabel === 'string')
  .map((child) => child.props.accessibilityLabel as string);
const styleOf = (node: Node) => node.props.style as Record<string, unknown>;
const hostViews = (root: Node) => root.findAll((node) => String(node.type) === 'view');
/** The rail: the view placed at the bottom that holds the buttons. */
function railOf(tree: renderer.ReactTestRenderer) {
  const rail = hostViews(tree.root).find((node) => {
    const style = styleOf(node);
    return Boolean(style) && typeof style === 'object' && 'bottom' in style && labelsIn(node).includes('Share');
  });
  if (!rail) throw new Error('no rail');
  return rail;
}
/** Its columns, when it is split: the views in it that hold buttons. */
const columnsOf = (rail: Node) => hostViews(rail).filter((node) => node !== rail && labelsIn(node).length > 0);

describe('the rail in columns', () => {
  it('splits into two columns beside a 9:16 picture on a Pixel 9a turned sideways, in reading order', () => {
    const rail = railOf(renderChrome(reelItem(), { width: 923, height: 411, topInset: 54, bottomInset: 48 }));
    expect(styleOf(rail)).toMatchObject({ position: 'absolute', flexDirection: 'row', alignItems: 'flex-end', gap: 4 });
    expect(styleOf(rail).left).toBeCloseTo(647.5);
    const columns = columnsOf(rail);
    expect(columns).toHaveLength(2);
    expect(labelsIn(columns[0])).toEqual(['Save, 3 saves', 'Comment', 'Share']);
    expect(labelsIn(columns[1])).toEqual(['Details', 'Remix', 'More options']);
    // At the rail's full gap since 2026-12-09: Details lost its disc and 8pt of
    // height with it, and the two columns no longer need closing up to fit.
    for (const column of columns) expect(styleOf(column)).toMatchObject({ alignItems: 'center', gap: 12 });
  });

  it('puts the first column at the frame\'s edge, the others inward, inside a wide picture', () => {
    const wide = reelItem({ mediaItems: [{ id: 'm1', mediaKind: 'image', url: 'https://cdn.test/a.jpg', width: 1600, height: 900 }] } as Partial<ImmersivePreviewItem>);
    const rail = railOf(renderChrome(wide, { width: 923, height: 411, topInset: 54, bottomInset: 48 }));
    expect(styleOf(rail)).toMatchObject({ flexDirection: 'row-reverse' });
    const columns = columnsOf(rail);
    expect(columns).toHaveLength(3);
    expect(labelsIn(columns[0])).toEqual(['Save, 3 saves', 'Comment']);
    expect(labelsIn(columns[2])).toEqual(['Remix', 'More options']);
  });

  it('keeps a phone\'s single column, its buttons straight in the rail, the ••• last', () => {
    const rail = railOf(renderChrome(reelItem(), { width: 390, height: 844, topInset: 59, bottomInset: 34 }));
    expect(styleOf(rail)).toEqual({ position: 'absolute', right: 14, bottom: 34 + 96, alignItems: 'center', gap: 12 });
    expect(columnsOf(rail)).toHaveLength(0);
    expect(labelsIn(rail)).toEqual(['Save, 3 saves', 'Comment', 'Share', 'Details', 'Remix', 'More options']);
  });
});
