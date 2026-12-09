import { describe, expect, it } from 'vitest';

import type { ImmersivePreviewItem } from '../lib/immersive-preview-view-model';
import {
  buildProfileFeedCards,
  getProfileFeedMediaHeight,
  profileFeedActiveVideoId,
  profileFeedItemPlays,
  profileFeedKeepsOpened,
  toProfileFeedCard,
} from '../lib/profile-feed-card-view-model';

const NOW = new Date('2026-08-01T12:00:00.000Z');

function media(overrides: Record<string, unknown> = {}) {
  return {
    id: 'media-1',
    url: 'https://cdn.test/a.png',
    mediaKind: 'image' as const,
    contentType: null,
    originalName: null,
    width: 1024,
    height: 1024,
    durationSeconds: null,
    sortOrder: 0,
    ...overrides,
  } as ImmersivePreviewItem['mediaItems'][number];
}

function item(overrides: Partial<ImmersivePreviewItem> = {}): ImmersivePreviewItem {
  return {
    id: 'gen-1',
    source: 'profile-creations',
    sourceType: 'generation',
    title: 'Minnal murali female version',
    displayText: 'Minnal murali female version',
    mediaUrl: 'https://cdn.test/a.png',
    mediaKind: 'image',
    mediaItems: [media()],
    creatorLabel: '@batman',
    creatorAvatar: null,
    createdAt: '2026-07-31T12:00:00.000Z',
    badge: 'Image',
    saveLabel: 'Saved',
    saveCount: 0,
    commentLabel: '0',
    commentCount: 0,
    canComment: false,
    isSaved: true,
    canSave: false,
    canShare: true,
    sharePath: null,
    recreateTool: 'image',
    recreatePrompt: 'prompt',
    showcasePostId: null,
    generationId: 'gen-1',
    ownerPostId: null,
    availableActions: [],
    disabledActions: {},
    ...overrides,
  };
}

describe('profile feed card view model', () => {
  describe('the card whose clip plays', () => {
    /** A clip as the server sends one a feed may play: its cover has a feed stream. */
    const clip = (id: string, feedStreamUrl: string | null = `https://cdn.test/${id}-feed.mp4`) => item({
      id,
      mediaKind: 'video',
      mediaItems: [media({ id: `${id}:cover`, url: `https://cdn.test/${id}.mp4`, mediaKind: 'video', feedStreamUrl })],
    });
    const cards = buildProfileFeedCards([
      item({ id: 'picture' }),
      clip('clip-1'),
      clip('clip-2'),
    ], NOW);

    it('passes over a clip the server left a poster, which has nothing to play in the feed', () => {
      // First in view, a poster took the slot and played nothing, and a clip
      // under it that could play was left a still.
      const withPoster = buildProfileFeedCards([clip('poster', null), clip('clip-1')], NOW);
      expect(profileFeedItemPlays(withPoster[0].item)).toBe(false);
      expect(profileFeedItemPlays(withPoster[1].item)).toBe(true);
      expect(profileFeedActiveVideoId(withPoster, null)).toBe('clip-1');
      expect(profileFeedActiveVideoId(withPoster.slice(0, 1), null)).toBeNull();
      // A picture, and a video item whose cover is one, play nothing either.
      expect(profileFeedItemPlays(cards[0].item)).toBe(false);
      expect(profileFeedItemPlays(item({ id: 'odd', mediaKind: 'video' }))).toBe(false);
    });

    it('is the first video card in view', () => {
      expect(profileFeedActiveVideoId(cards, null)).toBe('clip-1');
      expect(profileFeedActiveVideoId(cards.slice(0, 1), null)).toBeNull();
      expect(profileFeedActiveVideoId([], null)).toBeNull();
    });

    it('is the card the reader opened, whatever is in view, until they move the feed', () => {
      expect(profileFeedActiveVideoId(cards, 'clip-2')).toBe('clip-2');
      // Under the reel the list may report another card, or none.
      expect(profileFeedActiveVideoId(cards.slice(0, 2), 'clip-2')).toBe('clip-2');
      expect(profileFeedActiveVideoId([], 'clip-2')).toBe('clip-2');
    });

    it('lets the opened card go once the feed is back and no part of the card is on screen', () => {
      // Review of PR 1057, F2: the status bar's tap takes the list to the top
      // with no drag, and the slot stayed with a card nobody could see.
      expect(profileFeedKeepsOpened('clip-2', { focused: true, onScreen: false })).toBeNull();
      // Still on screen, or the list cannot say: the reel has just closed into it.
      expect(profileFeedKeepsOpened('clip-2', { focused: true, onScreen: true })).toBe('clip-2');
      expect(profileFeedKeepsOpened('clip-2', { focused: true, onScreen: null })).toBe('clip-2');
      // Under its reel the card keeps the slot whatever the list says.
      expect(profileFeedKeepsOpened('clip-2', { focused: false, onScreen: false })).toBe('clip-2');
      expect(profileFeedKeepsOpened(null, { focused: true, onScreen: false })).toBeNull();
    });
  });

  it('drops a body that only repeats the title', () => {
    // The card would otherwise print the same sentence twice, once as the
    // headline and once as the caption.
    const card = toProfileFeedCard(item(), NOW);
    expect(card.title).toBe('Minnal murali female version');
    expect(card.bodyText).toBe('');
  });

  it('keeps a body that genuinely differs from the title', () => {
    const card = toProfileFeedCard(item({
      title: 'Lightning portrait',
      details: {
        title: 'Lightning portrait',
        prompt: 'p',
        body: 'Shot in the rain outside the temple.',
        categoryLabel: 'Image',
        sourceLabel: 'Creations',
        creatorLabel: '@batman',
        creatorAvatar: null,
        saveCount: 0,
        remixCount: 0,
        unlock: null,
      },
    }), NOW);

    expect(card.bodyText).toBe('Shot in the rain outside the temple.');
  });

  it('carries the publish state onto the card', () => {
    expect(toProfileFeedCard(item(), NOW).state).toEqual({ label: 'Not posted', tone: 'neutral' });
    expect(toProfileFeedCard(item({
      linkedPostId: 'post-1',
      linkedPostVisibility: 'public',
    }), NOW).state).toEqual({ label: 'Public post', tone: 'success' });
  });

  it('picks an accent from the media kind', () => {
    expect(toProfileFeedCard(item(), NOW).accent).toBe('image');
    expect(toProfileFeedCard(item({ mediaKind: 'video' }), NOW).accent).toBe('video');
    expect(toProfileFeedCard(item({ previewKind: 'text' }), NOW).accent).toBe('amber');
  });

  it('treats a text-only item as having no media', () => {
    const card = toProfileFeedCard(item({ previewKind: 'text' }), NOW);
    expect(card.hasMedia).toBe(false);
    expect(getProfileFeedMediaHeight(card, 360)).toBe(0);
  });

  it('clamps media height so a tall creation cannot fill the whole card', () => {
    const tall = toProfileFeedCard(item({
      mediaItems: [media({ width: 512, height: 2048 })],
    }), NOW);
    // 1:4 would be 1440pt at a 360pt width; the ratio ceiling caps it.
    expect(getProfileFeedMediaHeight(tall, 360)).toBe(450);

    const wide = toProfileFeedCard(item({
      mediaItems: [media({ width: 2048, height: 512 })],
    }), NOW);
    expect(getProfileFeedMediaHeight(wide, 360)).toBe(180);
  });

  it('builds a card per item', () => {
    const cards = buildProfileFeedCards([item(), item({ id: 'gen-2' })], NOW);
    expect(cards.map((card) => card.id)).toEqual(['gen-1', 'gen-2']);
  });

  it('draws a creation whose file is gone as a plate where the media would be', () => {
    const card = toProfileFeedCard(item({
      mediaUrl: null,
      mediaItems: [],
      availability: 'source-unavailable',
    }), NOW);

    expect(card.hasMedia).toBe(false);
    expect(card.sourceUnavailable).toBe(true);
    expect(getProfileFeedMediaHeight(card, 360)).toBeGreaterThan(0);
  });
});
