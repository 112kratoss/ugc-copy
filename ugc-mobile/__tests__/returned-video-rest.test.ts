import { describe, expect, it, vi } from 'vitest';

import {
  getReturnedVideoRests,
  restReturnedVideos,
  restsHeldByReturnedVideo,
  returnedVideoPlaysOn,
  subscribeToReturnedVideoRests,
} from '../lib/returned-video-rest';

describe('a clip handed back to a poster tile', () => {
  it('plays on in its tile until the grid is next dragged', () => {
    // The owner, 2026-12-09: "opned one video and the press back and the video
    // resumes in small preview". A Saved tile stopped on the reel's frame.
    const taken = getReturnedVideoRests();

    expect(returnedVideoPlaysOn({ previewsAllowed: true, restsHeld: taken, rests: getReturnedVideoRests() })).toBe(true);

    restReturnedVideos();

    expect(returnedVideoPlaysOn({ previewsAllowed: true, restsHeld: taken, rests: getReturnedVideoRests() })).toBe(false);
  });

  it('rests on the frame the reel left where preview clips do not play', () => {
    const rests = getReturnedVideoRests();

    expect(returnedVideoPlaysOn({ previewsAllowed: false, restsHeld: rests, rests })).toBe(false);
  });

  it('counts only the drags since the reel landed', () => {
    // A drag while the reel was still handing the clip back, or before a later
    // open of the same tile, has nothing to rest.
    expect(restsHeldByReturnedVideo(3, 5, true)).toBe(5);
    // Landed: the figure stands, and the next drag is one past it.
    expect(restsHeldByReturnedVideo(5, 5, false)).toBe(5);
    expect(restsHeldByReturnedVideo(5, 6, false)).toBe(5);
    expect(returnedVideoPlaysOn({ previewsAllowed: true, restsHeld: 5, rests: 6 })).toBe(false);
  });

  it('tells its tiles of each drag, and stops telling one that has gone', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToReturnedVideoRests(listener);
    const before = getReturnedVideoRests();

    restReturnedVideos();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(getReturnedVideoRests()).toBe(before + 1);

    unsubscribe();
    restReturnedVideos();

    expect(listener).toHaveBeenCalledTimes(1);
  });
});
