import { describe, expect, it } from 'vitest';

import {
  buildShowcaseMasonry,
  getShowcaseGridLayout,
  getShowcaseMediaHeight,
  SHOWCASE_GRID_PADDING,
  showcaseCardWidth,
  showcaseMaxMediaHeight,
  showcaseToMasonryCard,
} from '../lib/showcase-feed-view-model';
import { applyShowcaseSaveStateToFeedResponse } from '../lib/showcase-save-cache';
import type { ShowcaseFeedItem } from '../lib/types';

function item(overrides: Partial<ShowcaseFeedItem>): ShowcaseFeedItem {
  const result: ShowcaseFeedItem = {
    id: 'post-1',
    mediaUrl: null,
    mediaKind: null,
    model: 'manual',
    title: 'Beauty hook',
    prompt: 'Launch the serum with an opening shelf shot',
    body: 'Reusable creator prompt',
    category: 'image',
    postFormat: 'media',
    saveCount: 1200,
    remixCount: 92,
    commentCount: 0,
    createdAt: '2026-05-13T10:00:00.000Z',
    creator: { id: 'creator-1', username: 'luna', name: 'Luna', avatar: null },
    generationId: null,
    asset: null,
    canRemix: false,
    ...overrides,
  };

  if (result.postFormat === 'text' || result.category === 'text') {
    return { ...result, mediaUrl: null, mediaKind: null, mediaItems: undefined };
  }

  const mediaKind = result.mediaKind ?? 'image';
  const mediaUrl = result.mediaUrl ?? `https://cdn.example.com/${result.id}.${mediaKind === 'video' ? 'mp4' : 'jpg'}`;
  return {
    ...result,
    mediaKind,
    mediaUrl,
    mediaItems: (result.mediaItems ?? [{
      id: `${result.id}:media`,
      url: mediaUrl,
      mediaKind,
      contentType: null,
      originalName: null,
      width: null,
      height: null,
      durationSeconds: null,
      sortOrder: 0,
    }]).map((media) => ({
      ...media,
      previewUrl: media.previewUrl === undefined ? `${media.url}.preview.webp` : media.previewUrl,
      gridReady: media.gridReady ?? true,
    })),
  };
}

describe('showcase feed view model', () => {
  it('builds a flat Pinterest-style feed with stable card metadata', () => {
    const cards = buildShowcaseMasonry([
      item({
        id: 'image-post',
        category: 'image',
        mediaKind: 'image',
        asset: {
          id: 'asset-1',
          postId: 'image-post',
          title: 'Prompt pack',
          accessMode: 'free',
          priceUsdCents: 0,
          previewText: 'Unlock',
          allowRemix: true,
          resourceKinds: ['prompt', 'files'],
        },
        canRemix: true,
      }),
      item({ id: 'video-post', category: 'video', mediaKind: 'video', saveCount: 34, remixCount: 8 }),
    ]);

    expect(cards.map((card) => card.id)).toEqual(['image-post', 'video-post']);
    expect(cards[0]).toMatchObject({
      accent: 'image',
      badge: 'Free recipe',
      creatorAvatar: null,
      creatorLabel: 'luna',
      unlock: {
        accent: 'workflow',
        ctaLabel: 'Get resources — Free',
        label: 'Free recipe',
        summary: 'Prompt + Files + Remix',
      },
    });
    expect(cards[1]).toMatchObject({
      accent: 'video',
      badge: 'Video',
    });
  });

  it('leaves text-only posts to the home feed', () => {
    const cards = buildShowcaseMasonry([
      item({ id: 'image-post', category: 'image', mediaKind: 'image' }),
      item({ id: 'text-post', category: 'text', postFormat: 'text', body: 'Caption framework for a food launch.' }),
    ]);

    expect(cards.map((card) => card.id)).toEqual(['image-post']);
  });

  it('keeps pending-preview posts in the masonry feed', () => {
    const cards = buildShowcaseMasonry([
      item({
        id: 'pending-image',
        mediaItems: [{
          id: 'pending-image:media',
          url: 'https://cdn.example.com/pending-image.jpg',
          previewUrl: null,
          previewStatus: 'processing',
          gridReady: false,
          mediaKind: 'image',
          contentType: 'image/jpeg',
          originalName: 'pending-image.jpg',
          width: null,
          height: null,
          durationSeconds: null,
          sortOrder: 0,
        }],
      }),
    ]);

    expect(cards.map((card) => card.id)).toEqual(['pending-image']);
    expect(cards[0]?.previewUrl).toBeNull();
  });

  it('describes paid unlocks and remixable posts for feed card CTAs', () => {
    const cards = buildShowcaseMasonry([
      item({
        id: 'paid-post',
        asset: {
          id: 'asset-paid',
          postId: 'paid-post',
          title: 'Launch kit',
          accessMode: 'paid',
          priceUsdCents: 900,
          previewText: 'Includes prompt and notes',
          allowRemix: false,
          resourceKinds: ['prompt', 'notes'],
          priceQuote: { formatted: '$9' },
        },
      }),
      item({
        id: 'remix-post',
        generationId: 'gen-remix',
        canRemix: true,
      }),
    ]);

    expect(cards[0]?.unlock).toEqual({
      accent: 'commerce',
      ctaLabel: 'View recipe',
      // The credits the unlock costs, never the web checkout's cash quote.
      label: '900 credits',
      summary: 'Prompt + Notes',
    });
    expect(cards[1]?.unlock).toEqual({
      accent: 'motion',
      ctaLabel: 'Remix',
      label: 'Remixable',
      summary: 'Use this post as a starting point',
    });
  });

  // Decision 10 (2026-10-17): a text post is labelled "Text", beside Image,
  // Video and Motion; "Prompt" stays the name of a real prompt in a recipe.
  it('labels a text post Text, and keeps Prompt for a recipe that holds one', () => {
    expect(showcaseToMasonryCard(item({ id: 'note', category: 'text', postFormat: 'text' })).badge).toBe('Text');
    expect(showcaseToMasonryCard(item({
      id: 'recipe',
      asset: {
        id: 'asset-1',
        postId: 'recipe',
        title: 'Prompt pack',
        accessMode: 'free',
        priceUsdCents: 0,
        previewText: '',
        allowRemix: false,
        resourceKinds: ['prompt'],
      },
    })).unlock?.summary).toBe('Prompt');
  });

  it('does not show a remix CTA for manual or external posts without an app generation', () => {
    const [card] = buildShowcaseMasonry([
      item({
        id: 'external-remix-post',
        generationId: null,
        canRemix: true,
      }),
    ]);

    expect(card?.badge).toBe('Image');
    expect(card?.unlock).toBeNull();
  });

  it('uses tight Pinterest-style masonry spacing without merging columns', () => {
    const layout = getShowcaseGridLayout(390);

    expect(layout.columns).toBe(2);
    expect(layout.columnGap).toBeGreaterThanOrEqual(7);
    expect(layout.columnGap).toBeLessThanOrEqual(10);
    expect(layout.pinGap).toBeGreaterThanOrEqual(14);
    expect(layout.pinGap).toBeLessThanOrEqual(18);
    expect(layout.mediaRadius).toBeGreaterThanOrEqual(16);
  });

  it('replaces generic feed titles with useful post content', () => {
    const [mediaCard] = buildShowcaseMasonry([
      item({
        id: 'generic-media',
        title: 'Untitled Creation',
        prompt: 'Editorial portrait with a teal rim light',
      }),
    ]);

    expect(mediaCard?.title).toBe('Editorial portrait with a teal rim light');
  });

  it('keeps the original feed item available for cache seeding', () => {
    const sourceItem = item({ id: 'post-for-detail', title: 'Instant detail' });
    const cards = buildShowcaseMasonry([sourceItem]);

    expect(cards[0]?.item).toBe(sourceItem);
  });

  // FlashList re-renders a pin whose item is a new object, so a card that is
  // rebuilt for an unchanged post re-renders that pin for nothing. A card reads
  // its item and nothing else, so the item object is the whole key.
  it('hands back the card it built for the same item', () => {
    const post = item({ id: 'kept' });
    const [first] = buildShowcaseMasonry([post]);
    // The next page landing rebuilds the list with the same item object.
    const [again, appended] = buildShowcaseMasonry([post, item({ id: 'next-page' })]);

    expect(again).toBe(first);
    expect(appended?.id).toBe('next-page');
  });

  it('builds a new card only for the post a save changed', () => {
    const page = { items: [item({ id: 'a' }), item({ id: 'b' }), item({ id: 'c' })] };
    const before = buildShowcaseMasonry(page.items);
    const saved = applyShowcaseSaveStateToFeedResponse(page, { postId: 'b', isSaved: true, saveCount: 1201 })!;
    const after = buildShowcaseMasonry(saved.items);

    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(after[1]?.item.isSaved).toBe(true);
    expect(after[2]).toBe(before[2]);
  });

  it('uses each media ratio for bounded masonry heights', () => {
    const [portrait, square, landscape, panorama] = buildShowcaseMasonry([
      item({
        id: 'portrait',
        mediaKind: 'image',
        mediaUrl: 'portrait.jpg',
        mediaItems: [{
          id: 'portrait-media',
          url: 'portrait.jpg',
          mediaKind: 'image',
          contentType: 'image/jpeg',
          originalName: 'portrait.jpg',
          width: 900,
          height: 1600,
          durationSeconds: null,
          sortOrder: 0,
        }],
      }),
      item({
        id: 'square',
        mediaKind: 'image',
        mediaUrl: 'square.jpg',
        mediaItems: [{
          id: 'square-media',
          url: 'square.jpg',
          mediaKind: 'image',
          contentType: 'image/jpeg',
          originalName: 'square.jpg',
          width: 1200,
          height: 1200,
          durationSeconds: null,
          sortOrder: 0,
        }],
      }),
      item({
        id: 'landscape',
        mediaKind: 'image',
        mediaUrl: 'landscape.jpg',
        mediaItems: [{
          id: 'landscape-media',
          url: 'landscape.jpg',
          mediaKind: 'image',
          contentType: 'image/jpeg',
          originalName: 'landscape.jpg',
          width: 1600,
          height: 900,
          durationSeconds: null,
          sortOrder: 0,
        }],
      }),
      item({
        id: 'panorama',
        mediaKind: 'image',
        mediaUrl: 'panorama.jpg',
        mediaItems: [{
          id: 'panorama-media',
          url: 'panorama.jpg',
          mediaKind: 'image',
          contentType: 'image/jpeg',
          originalName: 'panorama.jpg',
          width: 3200,
          height: 800,
          durationSeconds: null,
          sortOrder: 0,
        }],
      }),
    ]);

    expect(getShowcaseMediaHeight(portrait, 180)).toBe(320);
    expect(getShowcaseMediaHeight(square, 180)).toBe(180);
    expect(getShowcaseMediaHeight(landscape, 180)).toBe(104);
    expect(getShowcaseMediaHeight(panorama, 180)).toBe(104);
  });

  it('uses a clean landscape fallback for videos and accepts a resolved poster ratio', () => {
    const [video] = buildShowcaseMasonry([
      item({
        id: 'video-without-dimensions',
        category: 'video',
        mediaKind: 'video',
      }),
    ]);

    expect(video?.aspectRatio).toBeNull();
    expect(getShowcaseMediaHeight(video, 180)).toBe(104);
    expect(getShowcaseMediaHeight(video, 180, 9 / 16)).toBe(320);
  });

  it('uses the stable card bucket for a pending dimensionless video', () => {
    const [video] = buildShowcaseMasonry([
      item({
        id: 'pending-video-without-dimensions',
        category: 'video',
        mediaKind: 'video',
        mediaItems: [{
          id: 'pending-video:media',
          url: 'https://cdn.example.com/pending-video.mp4',
          previewUrl: null,
          previewStatus: 'processing',
          gridReady: false,
          mediaKind: 'video',
          contentType: 'video/mp4',
          originalName: 'pending-video.mp4',
          width: null,
          height: null,
          durationSeconds: null,
          sortOrder: 0,
        }],
      }),
    ]);

    expect(video?.previewUrl).toBeNull();
    expect(getShowcaseMediaHeight(video, 180)).toBe(video?.height);
    expect(getShowcaseMediaHeight(video, 180)).toBeGreaterThan(104);
  });
});

describe('showcaseCardWidth', () => {
  it('is the cell less the gap the cell pads it by, so the pin fills its card exactly', () => {
    // Pixel 9a and S24 width: 1080 px at 2.625. The card measured 189.7 dp on
    // screen (551–1049 px); the old sum gave 193.7 dp.
    const width = 1080 / 2.625;
    expect(showcaseCardWidth(width, 8, 8)).toBeCloseTo(189.71, 2);
    // Two cards, two gaps' halves on each side, and the list's padding fill the width.
    const card = showcaseCardWidth(402, 8, 8);
    expect(card * 2 + 8 * 2 + 8 * 2).toBeCloseTo(402, 6);
  });

  it('shares the width between however many columns the grid has', () => {
    const card = showcaseCardWidth(701, 8, 8, 3);
    expect(card * 3 + 8 * 3 + 8 * 2).toBeCloseTo(701, 6);
  });
});

describe('Explore in wider windows (foldables and tablets plan, Phase 1)', () => {
  it('keeps the two columns it has always had in every phone-wide window', () => {
    for (let width = 320; width < 600; width += 1) {
      expect(getShowcaseGridLayout(width).columns).toBe(2);
    }
  });

  it('gives the sizes Phase 0 drew more columns: unfolded 3, a tablet 4 upright and 6 sideways', () => {
    // Pixel_9a resized on 2026-12-01: 701 unfolded, 800 and 1280 the tablet, 923 the phone turned.
    expect(getShowcaseGridLayout(701).columns).toBe(3);
    expect(getShowcaseGridLayout(800).columns).toBe(4);
    expect(getShowcaseGridLayout(923).columns).toBe(4);
    expect(getShowcaseGridLayout(1180).columns).toBe(5);
    expect(getShowcaseGridLayout(1280).columns).toBe(6);
    expect(getShowcaseGridLayout(2560).columns).toBe(6);
  });

  it('keeps a pin about the size a phone draws it, where two columns across a tablet made it 620 wide', () => {
    for (let width = 600; width <= 1640; width += 1) {
      const { columns, columnGap } = getShowcaseGridLayout(width);
      const pin = showcaseCardWidth(width, SHOWCASE_GRID_PADDING, columnGap, columns);
      expect(pin).toBeGreaterThan(180);
      expect(pin).toBeLessThan(270);
    }
  });

  it('caps a picture at 320 on a phone, and at the same shape on a wider pin', () => {
    const [clip] = buildShowcaseMasonry([item({ id: 'tall-clip', category: 'video', mediaKind: 'video' })]);
    const tall = 9 / 16;

    expect(showcaseMaxMediaHeight(189.7, 2)).toBe(320);
    expect(showcaseMaxMediaHeight(260, 2)).toBe(320);
    expect(getShowcaseMediaHeight(clip, 189.7, tall, showcaseMaxMediaHeight(189.7, 2))).toBe(320);

    // How much of a 9:16 clip's height a pin shows: on a phone, and on a tablet's wider pin.
    const shown = (pin: number, columns: number) => (
      getShowcaseMediaHeight(clip, pin, tall, showcaseMaxMediaHeight(pin, columns)) / (pin / tall)
    );
    expect(shown(240, 5)).toBeCloseTo(shown(189.7, 2), 2);
    // Under the old fixed 320 the same pin showed far less of it.
    expect(getShowcaseMediaHeight(clip, 240, tall) / (240 / tall)).toBeLessThan(0.76);
  });

  it('never draws a picture taller than half the frame in a grid wider than a phone, nor under 320', () => {
    // #1037's review, note 3: a 960x600 tablet with its sidebar folded draws three
    // pins of 280, and by shape alone a 9:16 clip in one was 472 tall.
    const folded = getShowcaseGridLayout(880, 'medium', 744);
    expect(folded.columns).toBe(3);
    const pin = showcaseCardWidth(880, SHOWCASE_GRID_PADDING, folded.columnGap, folded.columns);
    expect(showcaseMaxMediaHeight(pin, folded.columns)).toBeGreaterThan(460);
    expect(showcaseMaxMediaHeight(pin, folded.columns, 600)).toBe(320);

    for (let frameHeight = 480; frameHeight <= 1400; frameHeight += 20) {
      for (let width = 600; width <= 1640; width += 7) {
        const { columns, columnGap } = getShowcaseGridLayout(width, 'medium');
        const across = showcaseCardWidth(width, SHOWCASE_GRID_PADDING, columnGap, columns);
        const cap = showcaseMaxMediaHeight(across, columns, frameHeight);
        expect(cap).toBeGreaterThanOrEqual(320);
        expect(cap).toBeLessThanOrEqual(Math.max(320, Math.round(frameHeight / 2)));
        // Never more than the shape allows, whatever the frame.
        expect(cap).toBeLessThanOrEqual(showcaseMaxMediaHeight(across, columns));
      }
    }
    // A phone's two columns stay at 320, however short the window.
    expect(showcaseMaxMediaHeight(189.7, 2, 400)).toBe(320);
  });
});

