import { describe, expect, it } from 'vitest';

import {
  RETURNED_LONG_CLIP_PLAY_ON_SECONDS,
  returnedLongClipIsSpent,
} from '@/lib/returned-long-clip';
import { getShowcaseReturnStreamUrl } from '@/lib/showcase-media';
import type { ShowcaseMediaItem } from '@/lib/types';

function video(overrides: Partial<ShowcaseMediaItem> = {}): ShowcaseMediaItem {
  return {
    id: 'media-1',
    url: 'https://cdn.example.com/original.mp4',
    previewUrl: 'https://cdn.example.com/poster.webp',
    previewThumbhash: null,
    previewCacheKey: 'preview-key',
    gridReady: true,
    mediaKind: 'video',
    contentType: 'video/mp4',
    originalName: 'original.mp4',
    width: 720,
    height: 1280,
    durationSeconds: 38,
    sortOrder: 0,
    ...overrides,
  };
}

describe('the file a reel hands back to a long clip\'s feed tile', () => {
  const teaser = 'https://cdn.example.com/clip.teaser.mp4';
  const rendition = 'https://cdn.example.com/clip.feed.mp4';

  it('is the whole rendition, where the tile streams the teaser cut from it', () => {
    expect(getShowcaseReturnStreamUrl(video({ teaserUrl: teaser, feedStreamUrl: teaser, renditionUrl: rendition }))).toBe(rendition);
  });

  it('is nothing where the tile streams the reel\'s own file: that one it lends and takes back as it is', () => {
    expect(getShowcaseReturnStreamUrl(video({ feedStreamUrl: rendition, renditionUrl: rendition, durationSeconds: 12 }))).toBeNull();
  });

  it('is nothing for a tile the server left a poster: a feed streams nothing of that clip', () => {
    expect(getShowcaseReturnStreamUrl(video({ teaserUrl: teaser, feedStreamUrl: null, renditionUrl: rendition }))).toBeNull();
  });

  it('is nothing where the reel would be playing the source for want of a rendition', () => {
    expect(getShowcaseReturnStreamUrl(video({ teaserUrl: teaser, feedStreamUrl: teaser, renditionUrl: null }))).toBeNull();
  });
});

describe('how long a feed tile plays on with a long clip handed back to it', () => {
  it('plays on for as much of the clip as a tile streams of a short one', () => {
    expect(RETURNED_LONG_CLIP_PLAY_ON_SECONDS).toBe(30);
    expect(returnedLongClipIsSpent({ takenAtSeconds: 6, currentSeconds: 6 })).toBe(false);
    expect(returnedLongClipIsSpent({ takenAtSeconds: 6, currentSeconds: 35.9 })).toBe(false);
    expect(returnedLongClipIsSpent({ takenAtSeconds: 6, currentSeconds: 36 })).toBe(true);
  });

  it('is spent once the clip has started over: a long file never loops in a feed', () => {
    expect(returnedLongClipIsSpent({ takenAtSeconds: 31, currentSeconds: 0.4 })).toBe(true);
    // The clock read a moment before the frame it was taken at is no start over.
    expect(returnedLongClipIsSpent({ takenAtSeconds: 31, currentSeconds: 30.8 })).toBe(false);
  });

  it('is never spent by a clock it cannot read', () => {
    expect(returnedLongClipIsSpent({ takenAtSeconds: Number.NaN, currentSeconds: 40 })).toBe(false);
    expect(returnedLongClipIsSpent({ takenAtSeconds: 6, currentSeconds: Number.NaN })).toBe(false);
  });
});
