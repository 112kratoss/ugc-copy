import type { VideoPlayer } from 'expo-video';
import { describe, expect, it } from 'vitest';

import { hasVideoPlayerDrawn, markVideoPlayerDrawn } from '../lib/video-player-drawn';

const player = () => ({}) as VideoPlayer;

// Max review of PR 1057, finding 1: a close hands the reel's own player to its
// tile only once that player has drawn (components/media-zoom.tsx).
describe('which players have drawn a frame', () => {
  it('knows a player only once a view has drawn it', () => {
    const drawnOne = player();
    expect(hasVideoPlayerDrawn(drawnOne)).toBe(false);
    markVideoPlayerDrawn(drawnOne);
    expect(hasVideoPlayerDrawn(drawnOne)).toBe(true);
  });

  it('tells players apart, and a second report changes nothing', () => {
    const drawnOne = player();
    const waiting = player();
    markVideoPlayerDrawn(drawnOne);
    markVideoPlayerDrawn(drawnOne);
    expect(hasVideoPlayerDrawn(drawnOne)).toBe(true);
    expect(hasVideoPlayerDrawn(waiting)).toBe(false);
  });
});
