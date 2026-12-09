import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import React, { StrictMode } from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoPlayer } from 'expo-video';

const created = vi.hoisted(() => [] as { pause: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn>; audioMixingMode?: string }[]);
vi.mock('expo-video', () => ({
  createVideoPlayer: () => {
    const player = { pause: vi.fn(), release: vi.fn() };
    created.push(player);
    return player;
  },
}));

import { useViewerVideoPlayer } from '../lib/use-viewer-video-player';
import { adoptVideoPlayer, claimReturnedVideoPlayer, handBackVideoPlayer, isVideoPlayerOnLoan, lendVideoPlayer, reclaimVideoPlayer, resetVideoPlayerLoans } from '../lib/video-player-loans';

let current: VideoPlayer;
function Viewer({ url }: { url: string }) {
  current = useViewerVideoPlayer(url, () => {});
  return null;
}

beforeEach(() => { vi.useFakeTimers(); created.length = 0; });
afterEach(() => { resetVideoPlayerLoans(); vi.useRealTimers(); });

describe('viewer video ownership', () => {
  it('is one hook on every platform', () => {
    // Android ran Expo's own hook through 2026-12-09, which releases its player at every unmount:
    // a reel there had no player of its own to leave with the tile it closed into. A platform
    // fork of this module would bring that back for whichever platform it leaves out.
    const lib = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib');
    expect(readdirSync(lib).filter((name) => name.startsWith('use-viewer-video-player.'))).toEqual(['use-viewer-video-player.ts']);
  });

  it('creates once under Strict Mode and releases on a normal close', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<StrictMode><Viewer url="clip" /></StrictMode>); });
    expect(created).toHaveLength(1);
    act(() => { vi.runAllTimers(); });
    expect(created[0].release).not.toHaveBeenCalled();
    act(() => tree.unmount());
    act(() => { vi.runAllTimers(); });
    expect(created[0].release).toHaveBeenCalledTimes(1);
  });

  it('does not release the player a tile has taken', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<Viewer url="clip" />); });
    expect(handBackVideoPlayer(current, 'saved', 'clip')).toBe(true);
    expect(claimReturnedVideoPlayer('saved', 'clip')).toBe(current);
    act(() => tree.unmount());
    act(() => { vi.runAllTimers(); });
    expect(created[0].release).not.toHaveBeenCalled();
  });

  it('releases the reclaimed player after cancellation and a later normal close', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<Viewer url="clip" />); });
    handBackVideoPlayer(current, 'saved', 'clip');
    claimReturnedVideoPlayer('saved', 'clip');
    reclaimVideoPlayer(current);
    act(() => tree.unmount());
    act(() => { vi.runAllTimers(); });
    expect(created[0].release).toHaveBeenCalledTimes(1);
  });

  it('does not release a returned player reopened before the old cleanup timer', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<Viewer url="clip" />); });
    handBackVideoPlayer(current, 'saved', 'clip');
    claimReturnedVideoPlayer('saved', 'clip');
    act(() => tree.unmount());
    lendVideoPlayer(current, () => {});
    adoptVideoPlayer(current);
    act(() => { vi.advanceTimersByTime(200); });
    expect(created[0].release).not.toHaveBeenCalled();
  });

  // Max review of PR 1057, finding 6: Android builds a reel's neighbours in
  // deferred renders, which React may throw away. Registered as it was made, a
  // player from such a render was held by the loans for the app's life, never
  // released; registered once its render has committed, it is left to be
  // collected, as Expo's own hook left it.
  it('holds a player only once the render that made it has committed', () => {
    const never = new Promise<never>(() => {});
    function Suspends(): React.ReactNode {
      useViewerVideoPlayer('clip', () => {});
      throw never;
    }
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<React.Suspense fallback={null}><Suspends /></React.Suspense>); });
    expect(created.length).toBeGreaterThan(0);
    expect(created.some((player) => isVideoPlayerOnLoan(player as unknown as VideoPlayer))).toBe(false);
    act(() => tree.unmount());

    created.length = 0;
    act(() => { tree = renderer.create(<Viewer url="clip" />); });
    expect(isVideoPlayerOnLoan(current)).toBe(true);
    act(() => tree.unmount());
  });

  it('releases the old source but keeps its replacement alive', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<Viewer url="one" />); });
    act(() => tree.update(<Viewer url="two" />));
    act(() => { vi.runAllTimers(); });
    expect(created[0].release).toHaveBeenCalledTimes(1);
    expect(created[1].release).not.toHaveBeenCalled();
    act(() => tree.unmount());
    act(() => { vi.runAllTimers(); });
    expect(created[1].release).toHaveBeenCalledTimes(1);
  });
});
