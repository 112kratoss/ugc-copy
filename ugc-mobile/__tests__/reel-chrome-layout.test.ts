import { describe, expect, it } from 'vitest';

import type { ImmersivePreviewItem } from '../lib/immersive-preview-view-model';
import {
  compactReelChromeLayout,
  fitReelRail,
  REEL_CAPTION_MAX_WIDTH,
  REEL_CHROME_MIN_FRAME_WIDTH,
  REEL_NOMINAL_ASPECT_RATIO,
  REEL_RAIL_BUTTON_MAX_WIDTH,
  REEL_RAIL_BUTTON_MIN_WIDTH,
  REEL_RAIL_COLUMN_GAP,
  REEL_TOP_BADGE_ROW_CLEARANCE,
  reelChromeAspectRatio,
  reelChromeFrame,
  reelChromeLayout,
  reelChromeLayoutFor,
  reelRailShapes,
  reelRailSlotHeight,
  splitReelRail,
  type ReelChromeLayout,
  type ReelRailSlotShape,
} from '../lib/reel-chrome-layout';
import { reelCaptionBottom } from '../lib/reel-progress-view-model';
import { viewerTopBadgeTop } from '../lib/viewer-chrome';
import { MEDIUM_WINDOW_MIN_WIDTH } from '../lib/window-class';

function post(overrides: Partial<ImmersivePreviewItem> = {}): ImmersivePreviewItem {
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
    availableActions: ['save', 'comment', 'share', 'recreate', 'view-details'],
    disabledActions: {},
    details: { title: 'Ramen with chili oil' },
    ...overrides,
  } as ImmersivePreviewItem;
}

/** An owner's creation: every slot the rail can draw. */
function ownCreation(): ImmersivePreviewItem {
  return post({
    sourceType: 'generation',
    canSave: false,
    availableActions: ['publish', 'change-linked-visibility', 'edit-linked-resources', 'comment', 'share', 'recreate', 'view-details'],
    linkedPostVisibility: 'private',
  } as Partial<ImmersivePreviewItem>);
}

const GUEST_RAIL: ReelRailSlotShape[] = ['bare-count', 'bare-count', 'bare', 'round-labelled', 'round-labelled', 'bare'];

/** The phone's numbers, as `components/reel-chrome.tsx` drew them before this module. */
function phoneLayout(bottomInset: number): ReelChromeLayout {
  return {
    frame: { left: 0, right: 0 },
    rail: { placement: 'inside', left: null, right: 14, bottom: bottomInset + 96, gap: 12, columns: 1 },
    caption: { left: 18, right: 88 },
    counterRight: 18,
    progress: { left: 0, right: 0 },
    plate: { left: 22, right: 90 },
  };
}

describe('a phone keeps the reel it has always had', () => {
  it('draws the rail, caption, counter, bar and plates where they always were', () => {
    for (const inset of [0, 16, 24, 34, 48]) expect(compactReelChromeLayout(inset)).toEqual(phoneLayout(inset));
  });

  it('gives every compact width those numbers, whatever the post, its shape or the window height', () => {
    const items = [post(), ownCreation(), post({ previewKind: 'text', mediaItems: [] }), post({ mediaItems: [] })];
    for (let width = 0; width < MEDIUM_WINDOW_MIN_WIDTH; width += 7) {
      for (const height of [300, 411, 640, 844, 923]) {
        for (const item of items) {
          const layout = reelChromeLayoutFor(item, { width, height, topInset: 24, bottomInset: 24, fontScale: 1.4 });
          expect(layout).toEqual(phoneLayout(24));
        }
        expect(reelChromeFrame({ width, height, aspectRatio: 16 / 9 })).toEqual({ left: 0, right: 0 });
      }
    }
  });

  it('keeps the phone numbers below 600 even for a short window, as the hard rule asks', () => {
    // Half a phone in split screen: short, but compact, so nothing moves.
    expect(reelChromeLayout({ width: 411, height: 380, topInset: 24, bottomInset: 0, aspectRatio: 9 / 16, rail: GUEST_RAIL })).toEqual(phoneLayout(0));
  });
});

describe('a tablet held sideways (1280 × 800)', () => {
  const size = { width: 1280, height: 800, topInset: 24, bottomInset: 24 };

  it('puts the rail just outside a 9:16 picture and the caption inside it (Phase 0 had them 200–400pt away)', () => {
    const layout = reelChromeLayout({ ...size, aspectRatio: 9 / 16, rail: GUEST_RAIL });
    // The picture: 450 wide, from 415 to 865.
    expect(layout.frame.left).toBeCloseTo(415);
    expect(layout.frame.right).toBeCloseTo(415);
    expect(layout.rail.placement).toBe('outside');
    expect(layout.rail.left).toBeCloseTo(871);
    expect(layout.rail.columns).toBe(1);
    expect(layout.rail.gap).toBe(12);
    // Down to the caption's bottom line: nothing of the caption or the bar is under it.
    expect(layout.rail.bottom).toBe(reelCaptionBottom(24));
    expect(layout.caption.left).toBeCloseTo(433);
    expect(1280 - layout.caption.right).toBeCloseTo(847);
    expect(layout.counterRight).toBeCloseTo(433);
    expect(layout.progress.left).toBeCloseTo(415);
    expect(layout.progress.right).toBeCloseTo(415);
  });

  it('keeps the rail inside a picture as wide as the slide, as on a phone, and the caption to a readable width', () => {
    const layout = reelChromeLayout({ ...size, aspectRatio: 16 / 9, rail: GUEST_RAIL });
    expect(layout.frame).toEqual({ left: 0, right: 0 });
    expect(layout.rail).toMatchObject({ placement: 'inside', right: 14, bottom: 24 + 96, columns: 1 });
    expect(layout.caption.left).toBe(18);
    expect(1280 - layout.caption.left - layout.caption.right).toBe(REEL_CAPTION_MAX_WIDTH);
  });

  it('frames a written post at the reel\'s own shape, its plate a phone\'s width beside the rail', () => {
    const text = post({ previewKind: 'text', mediaItems: [] });
    expect(reelChromeAspectRatio(text)).toBe(REEL_NOMINAL_ASPECT_RATIO);
    const layout = reelChromeLayoutFor(text, { ...size, fontScale: 1 });
    expect(layout.plate.left).toBeCloseTo(415 + 22);
    expect(layout.plate.right).toBeCloseTo(415 + 22);
  });
});

describe('an unfolded foldable (701 × 841)', () => {
  it('puts the rail on the black beside a 9:16 picture, and inside a 3:4 one that leaves no room', () => {
    const size = { width: 701, height: 841, topInset: 24, bottomInset: 24, rail: GUEST_RAIL };
    const tall = reelChromeLayout({ ...size, aspectRatio: 9 / 16 });
    expect(tall.rail.placement).toBe('outside');
    expect(tall.rail.left).toBeCloseTo(701 - tall.frame.right + 6);
    const wider = reelChromeLayout({ ...size, aspectRatio: 3 / 4 });
    expect(wider.rail.placement).toBe('inside');
    expect(wider.rail.right).toBeCloseTo(wider.frame.right + 14);
  });
});

describe('a phone turned sideways (923 × 411)', () => {
  const size = { width: 923, height: 411, topInset: 24, bottomInset: 0 };
  // Outside the picture the rail is under the control row only: the counter's badge row is inside the frame.
  const railTop = viewerTopBadgeTop(24);

  it('splits the rail it could not fit (Phase 0: cut off top and bottom) into two columns beside the picture', () => {
    const layout = reelChromeLayout({ ...size, aspectRatio: 9 / 16, rail: GUEST_RAIL });
    expect(layout.rail.placement).toBe('outside');
    expect(layout.rail.columns).toBe(2);
    expect(layout.rail.gap).toBe(12);
    // The narrow picture's frame is widened to a phone's room for the caption.
    expect(923 - layout.frame.left - layout.frame.right).toBeCloseTo(REEL_CHROME_MIN_FRAME_WIDTH);
    const tallest = Math.max(...splitReelRail(GUEST_RAIL, 2).map((column) => (
      column.reduce((sum, shape) => sum + reelRailSlotHeight(shape), 0) + 12 * (column.length - 1)
    )));
    expect(layout.rail.bottom + tallest).toBeLessThanOrEqual(411 - railTop);
  });

  it('adds a third column for an owner\'s creation, still under the top strip', () => {
    const shapes = reelRailShapes(ownCreation());
    expect(shapes).toHaveLength(8);
    const layout = reelChromeLayout({ ...size, aspectRatio: 9 / 16, rail: shapes });
    expect(layout.rail).toMatchObject({ placement: 'outside', columns: 3, gap: 12 });
    const tallest = Math.max(...splitReelRail(shapes, 3).map((column) => (
      column.reduce((sum, shape) => sum + reelRailSlotHeight(shape), 0) + 12 * (column.length - 1)
    )));
    expect(layout.rail.bottom + tallest).toBeLessThanOrEqual(411 - railTop);
  });

  it('closes the gaps first on the Pixel 9a, whose status bar is 54dp and navigation area 48', () => {
    // Measured on the emulator turned sideways (2026-12-02): the rail of three
    // columns of two this replaced read as a keypad.
    const layout = reelChromeLayout({ width: 923, height: 411, topInset: 54, bottomInset: 48, aspectRatio: 3 / 4, rail: GUEST_RAIL });
    expect(layout.rail).toMatchObject({ placement: 'outside', columns: 2, gap: 4 });
    expect(layout.rail.bottom).toBe(reelCaptionBottom(48));
  });

  it('keeps a rail inside the frame under the counter\'s row', () => {
    // A 2:1 picture leaves no room beside it.
    const layout = reelChromeLayout({ ...size, aspectRatio: 2, rail: GUEST_RAIL });
    expect(layout.rail.placement).toBe('inside');
    const top = viewerTopBadgeTop(24) + REEL_TOP_BADGE_ROW_CLEARANCE;
    const tallest = Math.max(...splitReelRail(GUEST_RAIL, layout.rail.columns).map((column) => (
      column.reduce((sum, shape) => sum + reelRailSlotHeight(shape), 0) + layout.rail.gap * (column.length - 1)
    )));
    expect(layout.rail.bottom + tallest).toBeLessThanOrEqual(411 - top);
  });
});

describe('the rail does not move under the finger', () => {
  it('lays a post out the same whether its counts show or not', () => {
    const size = { width: 923, height: 411, topInset: 24, bottomInset: 0, fontScale: 1 };
    const none = reelChromeLayoutFor(post({ saveCount: 0, commentCount: 0 }), size);
    const some = reelChromeLayoutFor(post({ saveCount: 12, commentCount: 4, isSaved: true }), size);
    expect(some).toEqual(none);
  });

  it('frames every page of a post by its first picture', () => {
    const carousel = post({
      mediaItems: [
        { id: 'a', mediaKind: 'image', url: 'https://cdn.test/a.jpg', width: 900, height: 1600 },
        { id: 'b', mediaKind: 'image', url: 'https://cdn.test/b.jpg', width: 1600, height: 900 },
      ],
    } as Partial<ImmersivePreviewItem>);
    expect(reelChromeAspectRatio(carousel)).toBeCloseTo(9 / 16);
    // A picture of unknown size is framed as the reel's shape.
    expect(reelChromeAspectRatio(post({ mediaItems: [{ id: 'c', mediaKind: 'image', url: 'x' }] } as Partial<ImmersivePreviewItem>))).toBe(REEL_NOMINAL_ASPECT_RATIO);
  });
});

describe('the rail\'s slots', () => {
  it('draws a guest\'s post as Save, Comment, Share, Details, Remix and the •••', () => {
    expect(reelRailShapes(post())).toEqual(GUEST_RAIL);
    // No details page, no Details button.
    expect(reelRailShapes(post({ details: undefined }))).toEqual(['bare-count', 'bare-count', 'bare', 'round-labelled', 'bare']);
  });

  it('counts a label at the system text size', () => {
    expect(reelRailSlotHeight('bare')).toBe(48);
    expect(reelRailSlotHeight('bare-count')).toBe(66);
    expect(reelRailSlotHeight('round-labelled')).toBe(74);
    expect(reelRailSlotHeight('round-labelled', 1.4)).toBe(54 + 5 + 21);
    expect(reelRailSlotHeight('bare-count', Number.NaN)).toBe(66);
  });

  it('splits in reading order, the first column first', () => {
    expect(splitReelRail([1, 2, 3, 4, 5, 6], 2)).toEqual([[1, 2, 3], [4, 5, 6]]);
    expect(splitReelRail([1, 2, 3, 4, 5, 6, 7, 8], 3)).toEqual([[1, 2, 3], [4, 5, 6], [7, 8]]);
    expect(splitReelRail([1, 2], 3)).toEqual([[1], [2]]);
  });

  it('takes the fewest columns, closing the gaps before adding one', () => {
    const heights = GUEST_RAIL.map((shape) => reelRailSlotHeight(shape));
    expect(fitReelRail(heights, 1000)).toEqual({ columns: 1, gap: 12 });
    expect(fitReelRail(heights, 400)).toEqual({ columns: 1, gap: 4 });
    expect(fitReelRail(heights, 230)).toEqual({ columns: 2, gap: 12 });
    // Nothing fits: the most columns, closed up.
    expect(fitReelRail(heights, 20)).toEqual({ columns: 3, gap: 4 });
  });
});

describe('every wide slide keeps its chrome on screen and apart', () => {
  const shapes = [9 / 16, 2 / 3, 3 / 4, 1, 4 / 3, 16 / 9, 21 / 9];
  const rails = [GUEST_RAIL, reelRailShapes(ownCreation()), ['bare'] as ReelRailSlotShape[]];

  it('holds across widths, heights, shapes and rails', () => {
    for (let width = MEDIUM_WINDOW_MIN_WIDTH; width <= 1400; width += 37) {
      for (let height = 360; height <= 1400; height += 53) {
        for (const aspectRatio of shapes) {
          for (const rail of rails) {
            const layout = reelChromeLayout({ width, height, topInset: 24, bottomInset: 24, aspectRatio, rail });
            const captionRight = width - layout.caption.right;
            const captionWidth = captionRight - layout.caption.left;
            expect(captionWidth).toBeGreaterThanOrEqual(0);
            expect(captionWidth).toBeLessThanOrEqual(REEL_CAPTION_MAX_WIDTH + 1e-6);
            expect(layout.caption.left).toBeGreaterThanOrEqual(0);
            const columns = layout.rail.columns;
            if (layout.rail.placement === 'outside') {
              const railLeft = layout.rail.left ?? Number.NaN;
              const railRight = railLeft + columns * REEL_RAIL_BUTTON_MAX_WIDTH + (columns - 1) * REEL_RAIL_COLUMN_GAP;
              expect(railRight).toBeLessThanOrEqual(width - 14 + 1e-6);
              // Outside the picture, clear of the caption.
              expect(railLeft).toBeGreaterThan(captionRight);
            } else {
              const railRightEdge = width - (layout.rail.right ?? Number.NaN);
              const railLeft = railRightEdge - columns * REEL_RAIL_BUTTON_MIN_WIDTH - (columns - 1) * REEL_RAIL_COLUMN_GAP;
              expect(railRightEdge).toBeLessThanOrEqual(width - 14 + 1e-6);
              expect(railLeft).toBeGreaterThanOrEqual(captionRight);
            }
          }
        }
      }
    }
  });
});
