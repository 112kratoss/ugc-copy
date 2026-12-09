// @vitest-environment node
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoPlayer } from 'expo-video';

const state = vi.hoisted(() => ({
  focused: true,
  previewsAllowed: true,
  os: 'ios',
  appState: 'active',
  appListeners: new Map<string, Set<(next: string) => void>>(),
}));

vi.mock('react-native', () => ({
  StyleSheet: { absoluteFill: { position: 'absolute', inset: 0 } },
  View: 'view',
  Platform: { get OS() { return state.os; } },
  AppState: {
    get currentState() { return state.appState; },
    addEventListener: (type: string, listener: (next: string) => void) => {
      const listeners = state.appListeners.get(type) ?? new Set();
      listeners.add(listener);
      state.appListeners.set(type, listeners);
      return { remove: () => listeners.delete(listener) };
    },
  },
}));
vi.mock('expo-video', () => ({
  VideoView: (props: Record<string, unknown>) => React.createElement('video-view', props),
}));
vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => state.focused }));
vi.mock('@/lib/use-preview-playback-allowed', () => ({ usePreviewPlaybackAllowed: () => state.previewsAllowed }));
vi.mock('@/lib/feed-video-view-props', () => ({ FEED_VIDEO_VIEW_PROPS: {} }));

import { ReturnedVideoPreview } from '../components/returned-video-preview';
import { MediaZoomTileKeyContext, MediaZoomVideoOfferContext, type MediaZoomVideoOffer } from '../lib/media-zoom-video-offer';
import { ModalWindowScope } from '../lib/modal-window';
import { isAnyReturnedVideoPlaying, isReturnedVideoPlaying, restReturnedVideos } from '../lib/returned-video-rest';
import {
  adoptVideoPlayer, endVideoReturn, handBackVideoPlayer, lendVideoPlayer, ownViewerVideoPlayer, resetVideoPlayerLoans, returnVideoPlayer,
} from '../lib/video-player-loans';

const TILE = 'profile:saved-1';
const URL = 'https://cdn.example.test/clip-720.mp4';

type FakePlayer = VideoPlayer & {
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
};

function fakePlayer(): FakePlayer {
  return {
    play: vi.fn(), pause: vi.fn(), release: vi.fn(), muted: false, timeUpdateEventInterval: 0.25,
    addListener: vi.fn(() => ({ remove: vi.fn() })),
  } as unknown as FakePlayer;
}

/** A clip of `duration` seconds, `currentTime` seconds in, whose `playToEnd` the test can fire. */
function clipPlayer(duration: number, currentTime: number) {
  const listeners = new Map<string, () => void>();
  const player = Object.assign(fakePlayer(), {
    duration,
    currentTime,
    addListener: vi.fn((name: string, listener: () => void) => {
      listeners.set(name, listener);
      return { remove: vi.fn(() => { if (listeners.get(name) === listener) listeners.delete(name); }) };
    }),
  });
  return { player: player as FakePlayer & { duration: number; currentTime: number }, listeners };
}

function mount({ inModal = false, offers }: { inModal?: boolean; offers?: MediaZoomVideoOffer[] } = {}) {
  let tree!: renderer.ReactTestRenderer;
  // The zoom source the tile sits in, keeping what the layer offers it.
  const offer = (made: MediaZoomVideoOffer) => {
    offers?.push(made);
    return () => {};
  };
  const tile = (
    <MediaZoomVideoOfferContext.Provider value={offer}>
      <MediaZoomTileKeyContext.Provider value={TILE}>
        <ReturnedVideoPreview url={URL} />
      </MediaZoomTileKeyContext.Provider>
    </MediaZoomVideoOfferContext.Provider>
  );
  act(() => {
    tree = renderer.create(inModal ? <ModalWindowScope>{tile}</ModalWindowScope> : tile);
  });
  return tree;
}

const videoViews = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => String(node.type) === 'video-view');

/** The reel's own player, handed to the tile as its close begins and drawn by the tile's view. */
function handBack(tree: renderer.ReactTestRenderer, player: FakePlayer) {
  act(() => {
    ownViewerVideoPlayer(player);
    handBackVideoPlayer(player, TILE, URL);
  });
  act(() => {
    videoViews(tree)[0].props.onFirstFrameRender();
  });
}

/** The reel has gone: the hand-back is over and the clip is the tile's. */
function land(player: FakePlayer) {
  act(() => {
    endVideoReturn(player);
  });
}

/** React Native's AppState saying `type`: `change` with the new state, or Android's `blur` and `focus`. */
function appSays(type: 'change' | 'blur' | 'focus', next = '') {
  if (type === 'change') state.appState = next;
  act(() => {
    state.appListeners.get(type)?.forEach((listener) => listener(next));
  });
}

const appListenerCount = (type: string) => state.appListeners.get(type)?.size ?? 0;

beforeEach(() => {
  vi.useFakeTimers();
  state.focused = true;
  state.previewsAllowed = true;
  state.os = 'ios';
  state.appState = 'active';
  state.appListeners.clear();
});

afterEach(() => {
  resetVideoPlayerLoans();
  vi.useRealTimers();
});

describe('the clip a closing reel hands back to a poster tile', () => {
  // The owner, 2026-12-09: "opned one video and the press back and the video
  // resumes in small preview". A Saved tile stopped on the reel's frame as the
  // reel landed.
  it('plays on in the tile once the reel has landed, and reports no more progress', () => {
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);

    // Still the reel's: the tile draws it and decides nothing.
    expect(videoViews(tree)).toHaveLength(1);
    expect(player.play).not.toHaveBeenCalled();
    expect(player.pause).not.toHaveBeenCalled();

    land(player);

    expect(player.play).toHaveBeenCalledTimes(1);
    expect(player.pause).not.toHaveBeenCalled();
    expect(player.timeUpdateEventInterval).toBe(0);
    act(() => tree.unmount());
  });

  it('rests on the frame it has reached when the grid is dragged, and stays the tile’s to draw', () => {
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);
    land(player);

    act(() => restReturnedVideos());

    expect(player.pause).toHaveBeenCalledTimes(1);
    expect(player.release).not.toHaveBeenCalled();
    expect(videoViews(tree)).toHaveLength(1);
    act(() => tree.unmount());
  });

  it('is not rested by a drag from before the reel landed', () => {
    const tree = mount();
    const player = fakePlayer();
    act(() => restReturnedVideos());
    handBack(tree, player);
    // A gesture close hands the clip back as the finger goes down; the grid
    // under the reel may still be coasting from the scroll before the open.
    act(() => restReturnedVideos());

    land(player);

    expect(player.play).toHaveBeenCalledTimes(1);
    expect(player.pause).not.toHaveBeenCalled();
    act(() => tree.unmount());
  });

  // A clip a feed streams only the head of (over thirty seconds) is not looped
  // in a grid either: it plays on for thirty seconds of itself, or to its end,
  // and rests there (lib/returned-long-clip.ts). The owner asked what a tile's
  // clip costs; a short clip loops out of the cache, a long one is still being
  // fetched as it plays.
  it('rests a long clip once thirty seconds of it have played on', () => {
    const tree = mount();
    const { player } = clipPlayer(95, 6);
    handBack(tree, player);
    land(player);
    expect(player.play).toHaveBeenCalledTimes(1);

    player.currentTime = 35.5;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(player.pause).not.toHaveBeenCalled();

    player.currentTime = 36.2;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(player.pause).toHaveBeenCalledTimes(1);
    // Still the tile's to draw, on the frame it reached.
    expect(videoViews(tree)).toHaveLength(1);
    expect(player.release).not.toHaveBeenCalled();
    act(() => tree.unmount());
  });

  it('rests a long clip that reaches its end rather than looping it', () => {
    const tree = mount();
    const { player, listeners } = clipPlayer(38, 30);
    handBack(tree, player);
    land(player);

    // The reel loops what it plays: looping on, the end was heard only once the
    // clip had gone back to its first frame, and the tile rested there (max
    // review of PR 1057, finding 10).
    expect((player as unknown as { loop: boolean }).loop).toBe(false);
    act(() => listeners.get('playToEnd')?.());
    expect(player.pause).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  // The tile's layer can outlive a second reel (the test above this block's
  // sibling, "plays on again after the tile lent it to a second reel"): each
  // hand-back is its own thirty seconds, counted from the frame that reel left.
  it('plays a long clip on again when a second reel hands it back, for thirty seconds of its own', () => {
    const tree = mount();
    const { player } = clipPlayer(95, 6);
    handBack(tree, player);
    land(player);
    player.currentTime = 36.5;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(player.pause).toHaveBeenCalledTimes(1);
    player.play.mockClear();

    // Tapped again: the reel takes the tile's player, plays on, and hands it back.
    act(() => {
      expect(lendVideoPlayer(player, () => {})).toBe(true);
      expect(adoptVideoPlayer(player)).toBe(true);
    });
    player.currentTime = 60;
    act(() => {
      expect(handBackVideoPlayer(player, TILE, URL)).toBe(true);
    });
    act(() => {
      videoViews(tree)[0].props.onFirstFrameRender();
    });
    land(player);
    expect(player.play).toHaveBeenCalledTimes(1);

    player.currentTime = 80;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(player.pause).toHaveBeenCalledTimes(1);

    player.currentTime = 90.5;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(player.pause).toHaveBeenCalledTimes(2);
    act(() => tree.unmount());
  });

  it('lets a short clip loop for as long as the grid stands still', () => {
    const tree = mount();
    const { player, listeners } = clipPlayer(12, 6);
    (player as unknown as { loop: boolean }).loop = true;
    handBack(tree, player);
    land(player);
    expect((player as unknown as { loop: boolean }).loop).toBe(true);

    act(() => listeners.get('playToEnd')?.());
    player.currentTime = 2;
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(player.pause).not.toHaveBeenCalled();
    act(() => tree.unmount());
  });

  it('rests at the landing where preview clips do not play (Autoplay previews off, Reduce Motion)', () => {
    state.previewsAllowed = false;
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);

    land(player);

    expect(player.play).not.toHaveBeenCalled();
    expect(player.pause).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  it('plays on again after the tile lent it to a second reel that closed', () => {
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);
    land(player);
    act(() => restReturnedVideos());
    expect(player.pause).toHaveBeenCalledTimes(1);
    player.play.mockClear();

    // Tapped again: the reel takes the tile's player, and hands it back.
    act(() => {
      expect(lendVideoPlayer(player, () => {})).toBe(true);
      expect(adoptVideoPlayer(player)).toBe(true);
    });
    act(() => {
      expect(handBackVideoPlayer(player, TILE, URL)).toBe(true);
    });
    act(() => {
      videoViews(tree)[0].props.onFirstFrameRender();
    });
    land(player);

    expect(player.play).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  it('is paused and released when its screen loses the focus', () => {
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);
    land(player);

    state.focused = false;
    act(() => {
      tree.update(
        <MediaZoomTileKeyContext.Provider value={TILE}>
          <ReturnedVideoPreview url={URL} />
        </MediaZoomTileKeyContext.Provider>,
      );
    });

    expect(videoViews(tree)).toHaveLength(0);
    expect(player.pause).toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(player.release).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  // The feeds' previews pause when the app is left and play on when it is back
  // (lib/use-native-preview-playback.ts, components/feed-video-preview.tsx).
  it('pauses while the app is away and plays on once it is back', () => {
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);
    land(player);
    expect(player.play).toHaveBeenCalledTimes(1);

    appSays('change', 'background');
    expect(player.pause).toHaveBeenCalledTimes(1);
    expect(isReturnedVideoPlaying(TILE)).toBe(false);

    appSays('change', 'active');
    expect(player.play).toHaveBeenCalledTimes(2);
    expect(isReturnedVideoPlaying(TILE)).toBe(true);
    act(() => tree.unmount());
  });

  // Max review of PR 1057, finding 9: a glance at Control Center or the
  // notification centre (`inactive` and back) rested the clip for good.
  it('plays on after a glance at Control Center', () => {
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);
    land(player);

    appSays('change', 'inactive');
    appSays('change', 'active');

    expect(player.play).toHaveBeenCalledTimes(2);
    act(() => tree.unmount());
  });

  it('stays at rest when the app is back if the grid was dragged before it left', () => {
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);
    land(player);
    act(() => restReturnedVideos());

    appSays('change', 'background');
    appSays('change', 'active');

    expect(player.play).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  // Android: the notification shade, a system dialog or a Modal over the page
  // is the activity's window losing the focus, and no change of state.
  it('pauses on Android while something is over the page, and plays on once it has gone', () => {
    state.os = 'android';
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);
    land(player);
    expect(player.play).toHaveBeenCalledTimes(1);

    appSays('blur');
    expect(player.pause).toHaveBeenCalledTimes(1);

    appSays('focus');
    expect(player.play).toHaveBeenCalledTimes(2);
    act(() => tree.unmount());
  });

  // .claude/rules/mobile-runtime.md: anything that reads `blur` as "covered"
  // asks `useInModalWindow` first. A grid drawn in a Modal is in the window
  // that took the focus, and its own Modal opening is the `blur` it would hear.
  it('does not read the window as covered on Android when the grid is drawn inside a Modal', () => {
    state.os = 'android';
    const tree = mount({ inModal: true });
    const player = fakePlayer();
    handBack(tree, player);
    land(player);
    expect(player.play).toHaveBeenCalledTimes(1);

    expect(appListenerCount('blur')).toBe(0);
    // The app leaving still rests it.
    expect(appListenerCount('change')).toBe(1);
    act(() => tree.unmount());
  });

  it('listens for the window only on Android, and for nothing once the tile has let the clip go', () => {
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);
    land(player);

    expect(appListenerCount('change')).toBe(1);
    expect(appListenerCount('blur')).toBe(0);

    act(() => tree.unmount());
    expect(appListenerCount('change')).toBe(0);
  });

  it('survives a player released under it', () => {
    const tree = mount();
    const player = fakePlayer();
    player.play.mockImplementation(() => {
      throw new Error('released');
    });
    handBack(tree, player);

    expect(() => land(player)).not.toThrow();
    act(() => tree.unmount());
  });

  // Max review of PR 1057, findings 3 and 11: the tile's ▶ stands aside while
  // the clip moves, and so does a grid's own clip (lib/returned-video-rest.ts).
  // It moves from the hand-back on, the reel playing it into the tile: said only
  // once the reel had gone, the ▶ stood on the moving clip for 0.7 s after the
  // close had landed, then faded (iPhone 17 Pro simulator, 2026-12-10).
  it('says while its clip is moving, from the hand-back on, and stops saying so at rest and once it has gone', () => {
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);
    expect(isReturnedVideoPlaying(TILE)).toBe(true);

    land(player);
    expect(isReturnedVideoPlaying(TILE)).toBe(true);
    expect(isAnyReturnedVideoPlaying()).toBe(true);

    act(() => restReturnedVideos());
    expect(isReturnedVideoPlaying(TILE)).toBe(false);

    act(() => tree.unmount());
    expect(isAnyReturnedVideoPlaying()).toBe(false);
  });

  it('says nothing of a clip handed back where previews may not play, which rests once the reel has gone', () => {
    state.previewsAllowed = false;
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);
    expect(isReturnedVideoPlaying(TILE)).toBe(false);

    land(player);
    expect(isReturnedVideoPlaying(TILE)).toBe(false);
    act(() => tree.unmount());
  });

  it('stops saying so when its screen loses the focus', () => {
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);
    land(player);

    state.focused = false;
    act(() => tree.update(
      <MediaZoomTileKeyContext.Provider value={TILE}>
        <ReturnedVideoPreview url={URL} />
      </MediaZoomTileKeyContext.Provider>,
    ));

    expect(isAnyReturnedVideoPlaying()).toBe(false);
    act(() => tree.unmount());
  });

  // Max review of PR 1057, finding 12: lent to a reel that never took it up
  // (Back during the opening flight), the player left the tile's view, and
  // Android draws a player in one view at a time: the tile stood on a frozen
  // frame until the next drag.
  it('takes its player up in a new view when a loan ends unadopted, and plays on', () => {
    const offers: MediaZoomVideoOffer[] = [];
    const tree = mount({ offers });
    const player = fakePlayer();
    handBack(tree, player);
    land(player);
    const made = offers.at(-1);
    expect(made?.player).toBe(player);
    const viewBefore = videoViews(tree)[0];

    act(() => {
      expect(lendVideoPlayer(player, made!.reattach)).toBe(true);
    });
    act(() => returnVideoPlayer(player));

    const viewAfter = videoViews(tree)[0];
    expect(viewAfter).not.toBe(viewBefore);
    expect(viewAfter.props.player).toBe(player);
    expect(player.play).toHaveBeenCalledTimes(2);
    act(() => tree.unmount());
  });

  it('keeps touches off the clip\'s view, so the tile under it still opens', () => {
    // expo-video's Android view answers every touch that reaches it, whatever
    // its own `pointerEvents` says: only a React view that takes none keeps a
    // press for the tile. On the Pixel 9a emulator a creator tile holding the
    // clip the reel had left it did not open again (2026-12-09).
    const tree = mount();
    const player = fakePlayer();
    handBack(tree, player);
    land(player);

    // The nearest host view above the clip's own.
    let frame = videoViews(tree)[0].parent;
    while (frame && typeof frame.type !== 'string') frame = frame.parent;
    expect(frame?.type).toBe('view');
    expect(frame?.props.pointerEvents).toBe('none');
    // Never flattened away: the native view it wraps must stay under it.
    expect(frame?.props.collapsable).toBe(false);
    act(() => tree.unmount());
  });
});
