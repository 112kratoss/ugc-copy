import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ImmersivePreviewItem } from '../lib/immersive-preview-view-model';
import {
  compactReelChromeLayout,
  fitReelRail,
  REEL_CAPTION_MAX_WIDTH,
  REEL_CAPTION_MIN_WIDTH,
  REEL_CAPTION_RAIL_GAP,
  REEL_CHROME_MIN_FRAME_WIDTH,
  REEL_COUNTER_SIDE_INSET,
  REEL_NOMINAL_ASPECT_RATIO,
  REEL_NOTE_CARD_MAX_WIDTH,
  REEL_RAIL_BARE_BUTTON_HEIGHT,
  REEL_RAIL_BARE_LABEL_PULL,
  REEL_RAIL_BUTTON_MAX_WIDTH,
  REEL_RAIL_BUTTON_MIN_WIDTH,
  REEL_RAIL_COLUMN_GAP,
  REEL_RAIL_EDGE_INSET,
  REEL_RAIL_LABEL_GAP,
  REEL_RAIL_LABEL_LINE_HEIGHT,
  REEL_RAIL_ROUND_BUTTON_HEIGHT,
  REEL_TOP_BADGE_ROW_CLEARANCE,
  reelChromeAspectRatio,
  reelChromeFrame,
  reelChromeLayout,
  reelChromeLayoutFor,
  reelNoteCardLayout,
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
const OWNER_RAIL = reelRailShapes(ownCreation());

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

const span = (columns: number, buttonWidth: number) => columns * buttonWidth + (columns - 1) * REEL_RAIL_COLUMN_GAP;
const tallest = (shapes: readonly ReelRailSlotShape[], columns: number, gap: number) => Math.max(
  ...splitReelRail(shapes, columns).map((column) => column.reduce((sum, shape) => sum + reelRailSlotHeight(shape), 0) + gap * (column.length - 1)),
);
/** The highest the rail may reach: the badge row outside the frame, under the counter's row inside it. */
const railTopLimit = (layout: ReelChromeLayout, topInset: number) => (
  layout.rail.placement === 'outside' ? viewerTopBadgeTop(topInset) : viewerTopBadgeTop(topInset) + REEL_TOP_BADGE_ROW_CLEARANCE
);

describe('a phone keeps the reel it has always had', () => {
  it('draws the rail, caption, counter, bar and plates where they always were', () => {
    for (const inset of [0, 16, 24, 34, 48]) expect(compactReelChromeLayout(inset)).toEqual(phoneLayout(inset));
  });

  it('gives every compact width those numbers, whatever the post, its shape or the window height', () => {
    const items = [post(), ownCreation(), post({ previewKind: 'text', mediaItems: [] }), post({ mediaItems: [] })];
    for (let width = 0; width < MEDIUM_WINDOW_MIN_WIDTH; width += 7) {
      for (const height of [300, 411, 640, 844, 923]) {
        for (const item of items) {
          const layout = reelChromeLayoutFor(item, { width, height, topInset: 24, bottomInset: 48, fontScale: 1.4 });
          expect(layout).toEqual(phoneLayout(48));
        }
        expect(reelChromeFrame({ width, height, aspectRatio: 16 / 9 })).toEqual({ left: 0, right: 0 });
      }
      expect(reelNoteCardLayout(width)).toEqual({ cardWidth: width - 80, side: 40 });
    }
  });

  it('keeps the phone numbers below 600 even for a short window, as the hard rule asks', () => {
    // Half a phone in split screen: short, but compact, so nothing moves.
    expect(reelChromeLayout({ width: 411, height: 380, topInset: 24, bottomInset: 48, aspectRatio: 9 / 16, rail: GUEST_RAIL })).toEqual(phoneLayout(48));
  });
});

describe('a tablet held sideways (1280 × 800, Android insets 24 and 48)', () => {
  const size = { width: 1280, height: 800, topInset: 24, bottomInset: 48 };

  it('puts the rail just outside a 9:16 picture and the caption inside it (Phase 0 had them 200–400pt away)', () => {
    const layout = reelChromeLayout({ ...size, aspectRatio: 9 / 16, rail: GUEST_RAIL });
    // The picture: 450 wide, from 415 to 865.
    expect(layout.frame.left).toBeCloseTo(415);
    expect(layout.frame.right).toBeCloseTo(415);
    expect(layout.rail).toMatchObject({ placement: 'outside', columns: 1, gap: 12 });
    expect(layout.rail.left).toBeCloseTo(871);
    // On the caption's bottom line: nothing of the caption or the bar is under it.
    expect(layout.rail.bottom).toBe(reelCaptionBottom(48));
    expect(layout.caption.left).toBeCloseTo(433);
    expect(1280 - layout.caption.right).toBeCloseTo(847);
    expect(layout.counterRight).toBeCloseTo(433);
    expect(layout.progress.left).toBeCloseTo(415);
    expect(layout.progress.right).toBeCloseTo(415);
  });

  it('keeps the rail inside a picture as wide as the slide, as on a phone, and the caption to a readable width', () => {
    const layout = reelChromeLayout({ ...size, aspectRatio: 16 / 9, rail: GUEST_RAIL });
    expect(layout.frame).toEqual({ left: 0, right: 0 });
    expect(layout.rail).toMatchObject({ placement: 'inside', right: 14, bottom: reelCaptionBottom(48), columns: 1 });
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

  it('keeps a note card readable, centred, its neighbours peeking from further out', () => {
    expect(reelNoteCardLayout(1280)).toEqual({ cardWidth: REEL_NOTE_CARD_MAX_WIDTH, side: (1280 - REEL_NOTE_CARD_MAX_WIDTH) / 2 });
    expect(reelNoteCardLayout(800)).toEqual({ cardWidth: REEL_NOTE_CARD_MAX_WIDTH, side: 140 });
  });
});

describe('an unfolded foldable (701 × 841)', () => {
  it('puts the rail on the black beside a 9:16 picture, and inside a 3:4 one that leaves no room', () => {
    const size = { width: 701, height: 841, topInset: 24, bottomInset: 48, rail: GUEST_RAIL };
    const tall = reelChromeLayout({ ...size, aspectRatio: 9 / 16 });
    expect(tall.rail.placement).toBe('outside');
    expect(tall.rail.left).toBeCloseTo(701 - tall.frame.right + 6);
    const wider = reelChromeLayout({ ...size, aspectRatio: 3 / 4 });
    expect(wider.rail.placement).toBe('inside');
    expect(wider.rail.right).toBeCloseTo(wider.frame.right + 14);
  });
});

describe('a phone turned sideways', () => {
  // Android's insets: the status bar on top (54 on the Pixel 9a, 24 on most
  // phones) and never less than 48 at the bottom (`resolvedBottomInset`).
  it('splits the Pixel 9a\'s rail (Phase 0: cut off top and bottom) into two columns beside the picture', () => {
    const layout = reelChromeLayout({ width: 923, height: 411, topInset: 54, bottomInset: 48, aspectRatio: 9 / 16, rail: GUEST_RAIL });
    expect(layout.rail).toMatchObject({ placement: 'outside', columns: 2, gap: 4 });
    expect(layout.rail.left).toBeCloseTo(647.5);
    // The narrow picture's frame is widened to a phone's room for the caption.
    expect(923 - layout.frame.left - layout.frame.right).toBeCloseTo(REEL_CHROME_MIN_FRAME_WIDTH);
    expect(layout.rail.bottom + tallest(GUEST_RAIL, 2, 4)).toBeLessThanOrEqual(411 - viewerTopBadgeTop(54));
  });

  it('keeps a rail inside a wide picture under the counter\'s row, in three columns (review of #1007)', () => {
    const layout = reelChromeLayout({ width: 923, height: 411, topInset: 54, bottomInset: 48, aspectRatio: 16 / 9, rail: GUEST_RAIL });
    expect(layout.rail).toMatchObject({ placement: 'inside', columns: 3, gap: 12 });
    expect(layout.rail.bottom + tallest(GUEST_RAIL, 3, 12)).toBeLessThanOrEqual(411 - railTopLimit(layout, 54));
    expect(923 - layout.caption.left - layout.caption.right).toBeGreaterThan(400);
  });

  it('stands a Galaxy S24\'s rail beside a 4:3 picture, in its corner at most, rather than over it', () => {
    const layout = reelChromeLayout({ width: 832, height: 384, topInset: 24, bottomInset: 48, aspectRatio: 4 / 3, rail: GUEST_RAIL });
    expect(layout.rail).toMatchObject({ placement: 'outside', columns: 2, gap: 12 });
    // At its widest buttons it stays on screen, 10pt into the picture's corner, clear of the counter.
    expect(layout.rail.left).toBeCloseTo(662);
    expect(layout.rail.left!).toBeGreaterThanOrEqual(832 - layout.frame.right - REEL_COUNTER_SIDE_INSET);
  });

  it('gives a 720p phone (800 × 360) three columns beside the reel\'s own shape and a caption of 300pt', () => {
    const layout = reelChromeLayout({ width: 800, height: 360, topInset: 24, bottomInset: 48, aspectRatio: 9 / 16, rail: GUEST_RAIL });
    expect(layout.rail).toMatchObject({ placement: 'outside', columns: 3, gap: 12 });
    expect(layout.rail.bottom + tallest(GUEST_RAIL, 3, 12)).toBeLessThanOrEqual(360 - viewerTopBadgeTop(24));
    expect(800 - layout.caption.left - layout.caption.right).toBeGreaterThan(300);
  });

  it('widens the frame of a small phone (640 × 360) until the caption keeps its room beside the rail', () => {
    const layout = reelChromeLayout({ width: 640, height: 360, topInset: 24, bottomInset: 48, aspectRatio: 9 / 16, rail: GUEST_RAIL });
    expect(layout.rail).toMatchObject({ placement: 'inside', columns: 3 });
    expect(640 - layout.caption.left - layout.caption.right).toBeGreaterThanOrEqual(REEL_CAPTION_MIN_WIDTH);
    expect(640 - layout.frame.left - layout.frame.right).toBeGreaterThan(REEL_CHROME_MIN_FRAME_WIDTH);
  });

  it('lets an owner\'s own creation, eight slots, take three closed-up columns, the most it has', () => {
    expect(OWNER_RAIL).toHaveLength(8);
    const layout = reelChromeLayout({ width: 923, height: 411, topInset: 54, bottomInset: 48, aspectRatio: 9 / 16, rail: OWNER_RAIL });
    expect(layout.rail).toMatchObject({ placement: 'outside', columns: 3, gap: 4 });
  });
});

describe('the rail does not move under the finger', () => {
  it('lays a post out the same whether its counts show or not', () => {
    const size = { width: 923, height: 411, topInset: 54, bottomInset: 48, fontScale: 1 };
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

  it('measures the buttons `RailActionButton` draws (review of #1007)', () => {
    const chrome = readFileSync(path.join(__dirname, '..', 'components', 'reel-chrome.tsx'), 'utf8');
    const button = chrome.slice(chrome.indexOf('function RailActionButton('));
    expect(button).toContain(`width: bare ? ${REEL_RAIL_BARE_BUTTON_HEIGHT} : ${REEL_RAIL_ROUND_BUTTON_HEIGHT},`);
    expect(button).toContain(`height: bare ? ${REEL_RAIL_BARE_BUTTON_HEIGHT} : ${REEL_RAIL_ROUND_BUTTON_HEIGHT},`);
    expect(button).toContain(`gap: ${REEL_RAIL_LABEL_GAP},`);
    expect(button).toContain(`lineHeight: ${REEL_RAIL_LABEL_LINE_HEIGHT},`);
    expect(button).toContain(`marginTop: bare ? -${REEL_RAIL_BARE_LABEL_PULL} : 0,`);
    expect(button).toContain(`minWidth: ${REEL_RAIL_BUTTON_MIN_WIDTH},`);
    expect(button).toContain(`maxWidth: ${REEL_RAIL_BUTTON_MAX_WIDTH},`);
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

describe('every wide slide keeps its chrome on screen, apart and readable', () => {
  const shapes = [9 / 16, 2 / 3, 3 / 4, 1, 4 / 3, 16 / 9, 21 / 9];
  const rails = [GUEST_RAIL, OWNER_RAIL, ['bare'] as ReelRailSlotShape[]];

  it('holds across widths, heights, shapes, rails and Android\'s insets', () => {
    for (let width = MEDIUM_WINDOW_MIN_WIDTH; width <= 1400; width += 37) {
      for (let height = 360; height <= 1400; height += 53) {
        // A 54pt status bar is a tall phone's (the Pixel 9a's 411pt sideways); a 360pt one has 24.
        for (const topInset of height >= 400 ? [24, 54] : [24]) {
          for (const bottomInset of [48, 56]) {
            for (const aspectRatio of shapes) {
              for (const rail of rails) {
                const layout = reelChromeLayout({ width, height, topInset, bottomInset, aspectRatio, rail });
                const where = `${width}×${height} insets ${topInset}/${bottomInset} ratio ${aspectRatio.toFixed(2)} ${rail.length} slots`;
                const frameRightEdge = width - layout.frame.right;
                const captionRight = width - layout.caption.right;
                const captionWidth = captionRight - layout.caption.left;
                expect(captionWidth, where).toBeGreaterThanOrEqual(REEL_CAPTION_MIN_WIDTH - 1e-6);
                expect(captionWidth, where).toBeLessThanOrEqual(REEL_CAPTION_MAX_WIDTH + 1e-6);
                expect(layout.caption.left, where).toBeGreaterThanOrEqual(0);
                expect(width - layout.plate.left - layout.plate.right, where).toBeGreaterThanOrEqual(180);
                const { columns, gap } = layout.rail;
                if (layout.rail.placement === 'outside') {
                  const left = layout.rail.left ?? Number.NaN;
                  // On screen at its buttons' usual width, clear of the caption and the counter.
                  expect(left + span(columns, REEL_RAIL_BUTTON_MIN_WIDTH), where).toBeLessThanOrEqual(width - REEL_RAIL_EDGE_INSET + 1e-6);
                  expect(left, where).toBeGreaterThanOrEqual(frameRightEdge - REEL_COUNTER_SIDE_INSET - 1e-6);
                  expect(captionRight, where).toBeLessThanOrEqual(left - REEL_CAPTION_RAIL_GAP + 1e-6);
                } else {
                  const railRightEdge = width - (layout.rail.right ?? Number.NaN);
                  expect(railRightEdge, where).toBeLessThanOrEqual(width - REEL_RAIL_EDGE_INSET + 1e-6);
                  // Clear of the caption at its widest buttons.
                  expect(captionRight, where).toBeLessThanOrEqual(railRightEdge - span(columns, REEL_RAIL_BUTTON_MAX_WIDTH) - REEL_CAPTION_RAIL_GAP + 1e-6);
                }
                // A guest's rail always fits under its limit; an owner's eight slots from a tablet's height.
                if (rail !== OWNER_RAIL || height >= 466) {
                  expect(layout.rail.bottom + tallest(rail, columns, gap), where).toBeLessThanOrEqual(height - railTopLimit(layout, topInset) + 1e-6);
                }
              }
            }
          }
        }
      }
    }
  });
});
