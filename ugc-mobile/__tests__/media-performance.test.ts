import { describe, expect, it } from 'vitest';

import {
  IMMERSIVE_HORIZONTAL_LIST_TUNING,
  IMMERSIVE_VERTICAL_LIST_TUNING,
  HOME_SHELF_MAX_ACTIVE_VIDEO_PREVIEWS,
  HOME_SHELF_PLAYBACK_ID_PREFIX,
  SHOWCASE_DRAW_DISTANCE,
  SHOWCASE_MAX_ACTIVE_VIDEO_PREVIEWS,
  SHOWCASE_PLAYBACK_ALLOWANCE,
  videoPlaybackSurfaceOf,
} from '../lib/media-performance';

describe('mobile media performance configuration', () => {
  it('keeps immersive viewer windows intentionally small', () => {
    expect(IMMERSIVE_VERTICAL_LIST_TUNING).toEqual({
      initialNumToRender: 1,
      maxToRenderPerBatch: 2,
      windowSize: 3,
    });
    expect(IMMERSIVE_HORIZONTAL_LIST_TUNING).toEqual({
      initialNumToRender: 1,
      maxToRenderPerBatch: 2,
      windowSize: 3,
    });
  });

  it('stages showcase cells ahead of the scroll while keeping autoplay at one video', () => {
    // Three to four masonry rows, so a flick does not outrun the mounted cells.
    expect(SHOWCASE_DRAW_DISTANCE).toBe(900);
    // Draw distance must not widen autoplay: that stays viewability-capped.
    expect(SHOWCASE_MAX_ACTIVE_VIDEO_PREVIEWS).toBe(1);
  });

  it('plays every clip the shelf shows, which is two cards wide', () => {
    // The row is two cards and a sliver across (`getHomeShelfCardSize` divides
    // by 2.3) and snaps to a card's edge, so two is what it ever shows at rest.
    // Adding cards to the lineup does not widen this.
    expect(HOME_SHELF_MAX_ACTIVE_VIDEO_PREVIEWS).toBe(2);
  });

  it('tells the two surfaces apart by the id a shelf card plays under', () => {
    expect(videoPlaybackSurfaceOf(`${HOME_SHELF_PLAYBACK_ID_PREFIX}post-1`)).toBe('shelf');
    expect(videoPlaybackSurfaceOf('post-1')).toBe('feed');
    // A feed with no shelf over it, which is Explore and Home once it has scrolled past.
    expect(SHOWCASE_PLAYBACK_ALLOWANCE).toEqual({ feed: SHOWCASE_MAX_ACTIVE_VIDEO_PREVIEWS, shelf: 0 });
  });
});
