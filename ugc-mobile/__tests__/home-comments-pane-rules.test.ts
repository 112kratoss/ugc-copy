import { describe, expect, it } from 'vitest';

import {
  homeCommentsPlace,
  homeFeedSnapshot,
  homeThreadPostLeftFeed,
  type HomeFeedSnapshot,
} from '../lib/home-comments-pane';
import { homeFeedPostTitle, showcaseToHomeFeedCard } from '../lib/home-feed-view-model';
import { homePanes } from '../lib/readable-column';
import type { ShowcaseFeedItem } from '../lib/types';

// Foldables and tablets plan, W4: comments beside the feed. These are the rules
// Home's thread pane keeps without drawing anything: where it stands, which
// change to the feed's data takes its post away, and the name it gives the post.

describe("the thread's place beside the feed", () => {
  it('has none in one pane, where the thread is the sheet', () => {
    expect(homeCommentsPlace(homePanes(390, 844), 24)).toBeNull();
    expect(homeCommentsPlace(homePanes(584, 1280), 24)).toBeNull();
    // Wide but too short: one pane (`homePanes`), so the sheet.
    expect(homeCommentsPlace(homePanes(1125, 400), 24)).toBeNull();
  });

  it("stands in the rail's place in two panes, its top where the rail's first block starts", () => {
    // 1280 × 800 beside the open sidebar: a frame of 1064, the pair 790 wide from 137.
    expect(homeCommentsPlace(homePanes(1064, 800), 24)).toEqual({ left: 591, width: 336, top: 34 });
    // The sidebar folded: a frame of 1125, the pair from 167.5.
    expect(homeCommentsPlace(homePanes(1125, 800), 0)).toEqual({ left: 621.5, width: 336, top: 10 });
  });
});

describe("the thread's post leaving the feed", () => {
  const lane = (pageCount: number, ...postIds: string[]): HomeFeedSnapshot => ({ pageCount, postIds });

  it('reads a removal in place as the post gone: deleted, hidden, or its creator blocked', () => {
    // Deleted or hidden: the same pages, without it.
    expect(homeThreadPostLeftFeed(lane(2, 'a', 'b', 'c'), lane(2, 'a', 'c'), 'b')).toBe(true);
    // Its creator blocked: their other posts go with it.
    expect(homeThreadPostLeftFeed(lane(2, 'a', 'b', 'c', 'd'), lane(2, 'a', 'd'), 'b')).toBe(true);
    // The last post of the lane.
    expect(homeThreadPostLeftFeed(lane(1, 'b'), lane(1), 'b')).toBe(true);
  });

  it('keeps the thread through a refresh, a lane switch and a page loaded', () => {
    // A refresh first trims the lane to its first page (`refreshFirstPage`)…
    expect(homeThreadPostLeftFeed(lane(3, 'a', 'b', 'c'), lane(1, 'a'), 'c')).toBe(false);
    // …then the first page comes back ranked afresh, with posts it did not hold.
    expect(homeThreadPostLeftFeed(lane(1, 'a', 'b'), lane(1, 'x', 'a'), 'b')).toBe(false);
    // Another filter: another lane, loading or loaded.
    expect(homeThreadPostLeftFeed(lane(2, 'a', 'b'), lane(0), 'b')).toBe(false);
    expect(homeThreadPostLeftFeed(lane(2, 'a', 'b'), lane(2, 'x', 'y'), 'b')).toBe(false);
    // More of the lane.
    expect(homeThreadPostLeftFeed(lane(1, 'a', 'b'), lane(2, 'a', 'b', 'c'), 'b')).toBe(false);
  });

  it('reads nothing into a post the feed never held or still holds', () => {
    // A thread opened from a sign-in's way back, for a post read on its own.
    expect(homeThreadPostLeftFeed(lane(1, 'a'), lane(1), 'b')).toBe(false);
    expect(homeThreadPostLeftFeed(lane(1, 'a', 'b'), lane(1, 'b'), 'b')).toBe(false);
    expect(homeThreadPostLeftFeed(null, lane(1), 'b')).toBe(false);
  });

  it("takes the snapshot from the lane's pages and the posts Home draws from them", () => {
    expect(homeFeedSnapshot(3, [{ id: 'a' }, { id: 'b' }])).toEqual({ pageCount: 3, postIds: ['a', 'b'] });
    expect(homeFeedSnapshot(undefined, [])).toEqual({ pageCount: 0, postIds: [] });
  });
});

describe("the post's name in the thread's header", () => {
  const base = {
    id: 'post-1',
    mediaUrl: 'https://cdn.example.com/post-1.jpg',
    mediaKind: 'image',
    mediaItems: [],
    title: 'Neon koi',
    prompt: 'A koi in neon water',
    body: '',
    category: 'image',
    postFormat: 'media',
    creator: { id: 'creator-1', username: 'koi', name: 'Koi', avatar: null },
  } as unknown as ShowcaseFeedItem;

  it.each([
    ['a picture', base],
    ['an untitled picture', { ...base, title: '' }],
    ['a written post', { ...base, mediaUrl: null, mediaKind: null, body: 'Notes on light.', category: 'text', postFormat: 'text', title: '' }],
    ['a mixed post', { ...base, body: 'How I lit it.', postFormat: 'mixed' }],
    ['a clip', { ...base, mediaKind: 'video', title: '' }],
  ] as const)('names %s as its card does', (_what, item) => {
    expect(homeFeedPostTitle(item as ShowcaseFeedItem)).toBe(showcaseToHomeFeedCard(item as ShowcaseFeedItem).title);
  });
});
