import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoPlayer } from 'expo-video';

import {
  acceptVideoReturn,
  ownViewerVideoPlayer,
  peekReturnedVideoPlayer,
  adoptVideoPlayer,
  claimReturnedVideoPlayer,
  endVideoReturn,
  handBackVideoPlayer,
  holdVideoLoan,
  isVideoLoanHeld,
  isVideoPlayerHandedBack,
  isVideoPlayerOnLoan,
  isVideoPlayerUnusable,
  isVideoReturnPending,
  lenderUnmounting,
  lendVideoPlayer,
  reclaimVideoPlayer,
  RELEASED_LOAN_GRACE_MS,
  releaseAdoptedVideoPlayer,
  releaseVideoLoanHold,
  reportReturnedVideoDrawn,
  resetVideoPlayerLoans,
  returnVideoPlayer,
  subscribeToVideoReturns,
  subscribeToVideoLoanHolds,
  tileAcceptsVideoReturn,
  VIDEO_LOAN_HOLD_TIMEOUT_MS,
  VIDEO_LOAN_TIMEOUT_MS,
  VIDEO_RETURN_STILL_MS,
  VIDEO_RETURN_TIMEOUT_MS,
  whenReturnedVideoDrawn,
  zoomTileKey,
} from '../lib/video-player-loans';
import { markVideoPlayerFailed } from '../lib/video-player-failures';

function fakePlayer() {
  return { pause: vi.fn(), release: vi.fn() } as unknown as VideoPlayer & {
    pause: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  resetVideoPlayerLoans();
  vi.useRealTimers();
});

describe('a player the reel adopts', () => {
  it('belongs to the reel once the tile has gone, and is released by it exactly once', () => {
    const player = fakePlayer();
    const giveBack = vi.fn();

    expect(lendVideoPlayer(player, giveBack)).toBe(true);
    // The reel is pushed; Home loses focus and the tile unmounts.
    expect(lenderUnmounting(player)).toBe(true);
    expect(adoptVideoPlayer(player)).toBe(true);

    // Nothing is released while the reel is using it, however long that is.
    vi.advanceTimersByTime(VIDEO_LOAN_TIMEOUT_MS * 3);
    expect(player.pause).not.toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();

    releaseAdoptedVideoPlayer(player);
    expect(player.pause).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(RELEASED_LOAN_GRACE_MS);
    expect(player.release).toHaveBeenCalledTimes(1);
    expect(giveBack).not.toHaveBeenCalled();
    expect(isVideoPlayerOnLoan(player)).toBe(false);
  });

  it('is never released by a late return from the flight that carried it', () => {
    const player = fakePlayer();
    lendVideoPlayer(player, vi.fn());
    lenderUnmounting(player);
    adoptVideoPlayer(player);

    // The layer lets go of its copy after the hand-off.
    returnVideoPlayer(player);
    vi.advanceTimersByTime(RELEASED_LOAN_GRACE_MS * 2);

    expect(player.release).not.toHaveBeenCalled();
    expect(isVideoPlayerOnLoan(player)).toBe(true);
  });

  it('goes back to a tile that is still mounted when the reel is done', () => {
    const player = fakePlayer();
    const giveBack = vi.fn();
    lendVideoPlayer(player, giveBack);
    adoptVideoPlayer(player);

    releaseAdoptedVideoPlayer(player);
    vi.advanceTimersByTime(RELEASED_LOAN_GRACE_MS * 2);

    expect(giveBack).toHaveBeenCalledTimes(1);
    expect(player.release).not.toHaveBeenCalled();
  });
});

describe('a player the reel never adopts', () => {
  it('goes back to the tile while the tile is mounted', () => {
    const player = fakePlayer();
    const giveBack = vi.fn();
    lendVideoPlayer(player, giveBack);

    returnVideoPlayer(player);

    expect(giveBack).toHaveBeenCalledTimes(1);
    expect(player.pause).not.toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();
    expect(isVideoPlayerOnLoan(player)).toBe(false);
  });

  it('is released when the tile has gone, so no decoder is left behind', () => {
    const player = fakePlayer();
    const giveBack = vi.fn();
    lendVideoPlayer(player, giveBack);
    lenderUnmounting(player);

    returnVideoPlayer(player);
    vi.advanceTimersByTime(RELEASED_LOAN_GRACE_MS);

    expect(player.pause).toHaveBeenCalledTimes(1);
    expect(player.release).toHaveBeenCalledTimes(1);
    expect(giveBack).not.toHaveBeenCalled();
  });

  it('comes back by itself when nothing takes it up', () => {
    const player = fakePlayer();
    lendVideoPlayer(player, vi.fn());
    lenderUnmounting(player);

    vi.advanceTimersByTime(VIDEO_LOAN_TIMEOUT_MS - 1);
    expect(player.release).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1 + RELEASED_LOAN_GRACE_MS);
    expect(player.release).toHaveBeenCalledTimes(1);
    expect(isVideoPlayerOnLoan(player)).toBe(false);
  });

  it('cannot be adopted once it has gone back', () => {
    const player = fakePlayer();
    lendVideoPlayer(player, vi.fn());
    returnVideoPlayer(player);

    expect(adoptVideoPlayer(player)).toBe(false);
  });

  // A tile's clip that failed during the flight was adopted all the same, and
  // the reel filed its failure as `other` (re-review of PR 1038, finding 3).
  it('is not adopted once it has failed on its way, and goes back by itself', () => {
    const marked = fakePlayer();
    const giveBack = vi.fn();
    lendVideoPlayer(marked, giveBack);
    markVideoPlayerFailed(marked, 'network');
    const errored = fakePlayer();
    lendVideoPlayer(errored, vi.fn());
    Object.assign(errored, { status: 'error' });

    expect(adoptVideoPlayer(marked)).toBe(false);
    expect(adoptVideoPlayer(errored)).toBe(false);
    vi.advanceTimersByTime(VIDEO_LOAN_TIMEOUT_MS);
    expect(giveBack).toHaveBeenCalledOnce();
    expect(isVideoPlayerOnLoan(marked)).toBe(false);
  });
});

describe('a player that is not on loan', () => {
  it('is the tile’s own to pause and release', () => {
    expect(lenderUnmounting(fakePlayer())).toBe(false);
  });

  // A tile waiting to try again keeps its failed player under the poster, and
  // a tap then opened the reel on a dead picture (review, 2026-12-04).
  it('is never a player that failed, nor one whose native side is gone', () => {
    const failed = Object.assign(fakePlayer(), { status: 'error' });
    const gone = fakePlayer();
    Object.defineProperty(gone, 'status', { get: () => { throw new Error('released'); } });

    expect(isVideoPlayerUnusable(failed)).toBe(true);
    expect(isVideoPlayerUnusable(gone)).toBe(true);
    expect(isVideoPlayerUnusable(Object.assign(fakePlayer(), { status: 'readyToPlay' }))).toBe(false);
    expect(lendVideoPlayer(failed, vi.fn())).toBe(false);
    expect(isVideoPlayerOnLoan(failed)).toBe(false);
  });

  // A failed player's status does not stay `error`: expo-video's iOS buffer
  // observers can set `loading` after it, and the load deadline empties it to
  // `idle`, then `readyToPlay` (simulator, 2026-12-04). Read as healthy, it was
  // handed back to its tile, which showed nothing (re-review of PR 1038).
  it('is never a player marked failed, whatever its status says since', () => {
    const player = Object.assign(fakePlayer(), { status: 'error' });
    markVideoPlayerFailed(player, 'deadline');

    for (const status of ['loading', 'idle', 'readyToPlay']) {
      Object.assign(player, { status });
      expect(isVideoPlayerUnusable(player)).toBe(true);
    }
    expect(lendVideoPlayer(player, vi.fn())).toBe(false);
  });

  it('cannot be lent twice or adopted twice', () => {
    const player = fakePlayer();

    expect(lendVideoPlayer(player, vi.fn())).toBe(true);
    expect(lendVideoPlayer(player, vi.fn())).toBe(false);
    expect(adoptVideoPlayer(player)).toBe(true);
    expect(adoptVideoPlayer(player)).toBe(false);
  });

  it('ignores every ending', () => {
    const player = fakePlayer();

    returnVideoPlayer(player);
    releaseAdoptedVideoPlayer(player);
    vi.advanceTimersByTime(RELEASED_LOAN_GRACE_MS * 2);

    expect(player.pause).not.toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();
  });
});

/** Lent by its tile, the tile gone, adopted by the reel: where every close starts. */
function adoptedPlayer() {
  const player = fakePlayer();
  lendVideoPlayer(player, vi.fn());
  lenderUnmounting(player);
  adoptVideoPlayer(player);
  return player;
}

const TILE = zoomTileKey('home-surface', 'post-1');
const STREAM = 'https://cdn.example/clip.mp4';

describe('a player the reel hands back to the tile it came from', () => {
  it('is taken by that tile for that stream only, and is then the tile’s own', () => {
    const player = adoptedPlayer();
    expect(handBackVideoPlayer(player, TILE, STREAM)).toBe(true);

    expect(claimReturnedVideoPlayer(zoomTileKey('explore-surface', 'post-1'), STREAM)).toBeNull();
    expect(claimReturnedVideoPlayer(TILE, 'https://cdn.example/other.mp4')).toBeNull();
    expect(claimReturnedVideoPlayer(TILE, STREAM)).toBe(player);
    // Once only.
    expect(claimReturnedVideoPlayer(TILE, STREAM)).toBeNull();

    // The tile pauses and releases its own player when it unmounts again.
    expect(lenderUnmounting(player)).toBe(false);
    // And nothing the reel does on its way out touches it.
    releaseAdoptedVideoPlayer(player);
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS * 2);
    expect(player.pause).not.toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();
  });

  it('stays pending, so its tile keeps a player while unfocused, until the reel has gone and the tile has drawn it', () => {
    const player = adoptedPlayer();
    const changes = vi.fn();
    const unsubscribe = subscribeToVideoReturns(changes);
    handBackVideoPlayer(player, TILE, STREAM);
    expect(changes).toHaveBeenCalledTimes(1);
    expect(isVideoReturnPending(TILE, STREAM)).toBe(true);

    claimReturnedVideoPlayer(TILE, STREAM);
    endVideoReturn(player);
    // Not drawn yet: a close may still be waiting on the tile.
    expect(isVideoReturnPending(TILE, STREAM)).toBe(true);

    reportReturnedVideoDrawn(player);
    expect(isVideoReturnPending(TILE, STREAM)).toBe(false);
    expect(changes).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('tells whoever waits when the tile has drawn it, and at once to a late waiter', () => {
    const player = adoptedPlayer();
    handBackVideoPlayer(player, TILE, STREAM);
    const reel = vi.fn();
    const cancelled = vi.fn();
    whenReturnedVideoDrawn(player, reel);
    const cancel = whenReturnedVideoDrawn(player, cancelled);
    cancel();

    claimReturnedVideoPlayer(TILE, STREAM);
    reportReturnedVideoDrawn(player);
    reportReturnedVideoDrawn(player);

    expect(reel).toHaveBeenCalledTimes(1);
    expect(cancelled).not.toHaveBeenCalled();
    const late = vi.fn();
    whenReturnedVideoDrawn(player, late);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('is released when no tile takes it, once a close could no longer be drawing it', () => {
    const player = adoptedPlayer();
    handBackVideoPlayer(player, TILE, STREAM);
    endVideoReturn(player);

    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS - 1);
    expect(player.pause).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(player.pause).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(RELEASED_LOAN_GRACE_MS);
    expect(player.release).toHaveBeenCalledTimes(1);
    expect(isVideoPlayerOnLoan(player)).toBe(false);
    expect(isVideoReturnPending(TILE, STREAM)).toBe(false);
  });

  it('is never released once taken, even if its tile never reports a frame', () => {
    const player = adoptedPlayer();
    handBackVideoPlayer(player, TILE, STREAM);
    claimReturnedVideoPlayer(TILE, STREAM);

    // No clock runs while the reel is up: a gesture may hold it half-shrunk
    // over the tile for as long as the finger likes.
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS * 10);
    expect(isVideoReturnPending(TILE, STREAM)).toBe(true);

    endVideoReturn(player);
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS + RELEASED_LOAN_GRACE_MS);
    expect(player.release).not.toHaveBeenCalled();
    expect(isVideoReturnPending(TILE, STREAM)).toBe(false);
  });

  // Back under UIKit's zoom: the reel is a single frame from the press on
  // (react-native-screens pops a picture of it), and UIKit crossfades that
  // frame into the tile. A tile playing on underneath showed a later moment of
  // the clip through it: two poses of a dancer at once, filmed on the simulator.
  describe('handed back to stand still', () => {
    it('stops on the frame it is showing, and its tile leaves it there until the crossfade is over', () => {
      const player = adoptedPlayer();
      expect(handBackVideoPlayer(player, TILE, STREAM, true)).toBe(true);
      expect(player.pause).toHaveBeenCalledTimes(1);

      // Taken, drawn and the reel gone: all that ends a playing hand-back.
      claimReturnedVideoPlayer(TILE, STREAM);
      reportReturnedVideoDrawn(player);
      endVideoReturn(player);
      vi.advanceTimersByTime(VIDEO_RETURN_STILL_MS - 1);
      // Still pending, which is what keeps the tile from starting it.
      expect(isVideoReturnPending(TILE, STREAM)).toBe(true);

      const changes = vi.fn();
      const unsubscribe = subscribeToVideoReturns(changes);
      vi.advanceTimersByTime(1);
      expect(isVideoReturnPending(TILE, STREAM)).toBe(false);
      expect(changes).toHaveBeenCalledTimes(1);
      unsubscribe();
      // The tile's own to play from here: never paused again, never released.
      vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS + RELEASED_LOAN_GRACE_MS);
      expect(player.pause).toHaveBeenCalledTimes(1);
      expect(player.release).not.toHaveBeenCalled();
    });

    it('lets its tile carry on once that is over, even if the tile\'s view reported no frame', () => {
      const player = adoptedPlayer();
      handBackVideoPlayer(player, TILE, STREAM, true);
      claimReturnedVideoPlayer(TILE, STREAM);
      endVideoReturn(player);

      vi.advanceTimersByTime(VIDEO_RETURN_STILL_MS);
      // Not the two seconds a playing hand-back waits for a frame.
      expect(isVideoReturnPending(TILE, STREAM)).toBe(false);
      expect(player.release).not.toHaveBeenCalled();
    });

    it('still waits for a tile that has not taken it, and for a reel that has not gone', () => {
      const untaken = adoptedPlayer();
      handBackVideoPlayer(untaken, TILE, STREAM, true);
      endVideoReturn(untaken);
      vi.advanceTimersByTime(VIDEO_RETURN_STILL_MS);
      expect(isVideoReturnPending(TILE, STREAM)).toBe(true);
      expect(claimReturnedVideoPlayer(TILE, STREAM)).toBe(untaken);
      resetVideoPlayerLoans();

      const underReel = adoptedPlayer();
      handBackVideoPlayer(underReel, TILE, STREAM, true);
      claimReturnedVideoPlayer(TILE, STREAM);
      reportReturnedVideoDrawn(underReel);
      vi.advanceTimersByTime(VIDEO_RETURN_STILL_MS);
      expect(isVideoReturnPending(TILE, STREAM)).toBe(true);
      endVideoReturn(underReel);
      expect(isVideoReturnPending(TILE, STREAM)).toBe(false);
    });

    it('plays on untouched when it is handed back the ordinary way', () => {
      const player = adoptedPlayer();
      handBackVideoPlayer(player, TILE, STREAM);
      expect(player.pause).not.toHaveBeenCalled();
      claimReturnedVideoPlayer(TILE, STREAM);
      reportReturnedVideoDrawn(player);
      endVideoReturn(player);
      expect(isVideoReturnPending(TILE, STREAM)).toBe(false);
    });

    it('keeps no timer once the reel has taken it back', () => {
      const player = adoptedPlayer();
      handBackVideoPlayer(player, TILE, STREAM, true);
      expect(reclaimVideoPlayer(player)).toBe(true);
      // Handed back again, playing: the earlier hold must not end this one.
      handBackVideoPlayer(player, TILE, STREAM);
      vi.advanceTimersByTime(VIDEO_RETURN_STILL_MS);
      expect(isVideoReturnPending(TILE, STREAM)).toBe(true);
    });
  });

  it('waits on a tile that has not taken it for as long as the reel is up', () => {
    const player = adoptedPlayer();
    handBackVideoPlayer(player, TILE, STREAM);

    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS * 10);
    expect(player.pause).not.toHaveBeenCalled();
    expect(isVideoReturnPending(TILE, STREAM)).toBe(true);
    // Its tile can still take it.
    expect(claimReturnedVideoPlayer(TILE, STREAM)).toBe(player);
  });

  it('goes back to the reel when the dismissal that handed it over is let go of', () => {
    const player = adoptedPlayer();
    const listener = vi.fn();
    subscribeToVideoReturns(listener);
    handBackVideoPlayer(player, TILE, STREAM);
    // The tile has taken it and drawn it under the shrinking reel.
    claimReturnedVideoPlayer(TILE, STREAM);
    reportReturnedVideoDrawn(player);
    listener.mockClear();

    expect(reclaimVideoPlayer(player)).toBe(true);

    // The reel's adopted player again, which the reel alone pauses and ends.
    expect(isVideoReturnPending(TILE, STREAM)).toBe(false);
    expect(isVideoPlayerHandedBack(player)).toBe(false);
    expect(isVideoPlayerOnLoan(player)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    // The tile lets go of it without a pause or a release, as it does a player out on loan.
    expect(lenderUnmounting(player)).toBe(true);
    expect(player.pause).not.toHaveBeenCalled();
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS + RELEASED_LOAN_GRACE_MS);
    expect(player.release).not.toHaveBeenCalled();
    // And a later close hands it back again.
    expect(handBackVideoPlayer(player, TILE, STREAM)).toBe(true);
    expect(isVideoReturnPending(TILE, STREAM)).toBe(true);
  });

  it('goes back to the reel before the tile has taken it, without a release', () => {
    const player = adoptedPlayer();
    handBackVideoPlayer(player, TILE, STREAM);

    expect(reclaimVideoPlayer(player)).toBe(true);

    expect(claimReturnedVideoPlayer(TILE, STREAM)).toBeNull();
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS + RELEASED_LOAN_GRACE_MS);
    expect(player.pause).not.toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();
    releaseAdoptedVideoPlayer(player);
    expect(player.pause).toHaveBeenCalledTimes(1);
  });

  it('cannot be reclaimed unless it is the one handed back', () => {
    const player = adoptedPlayer();
    expect(reclaimVideoPlayer(player)).toBe(false);
    handBackVideoPlayer(player, TILE, STREAM);
    expect(reclaimVideoPlayer(fakePlayer())).toBe(false);
    expect(isVideoReturnPending(TILE, STREAM)).toBe(true);
  });

  it('can only be a player the reel adopted', () => {
    const lent = fakePlayer();
    lendVideoPlayer(lent, vi.fn());
    expect(handBackVideoPlayer(lent, TILE, STREAM)).toBe(false);
    expect(handBackVideoPlayer(fakePlayer(), TILE, STREAM)).toBe(false);
    expect(isVideoReturnPending(TILE, STREAM)).toBe(false);
  });

  it('is marked as handed back until the tile lends it to a new reel', () => {
    const player = adoptedPlayer();
    expect(isVideoPlayerHandedBack(player)).toBe(false);
    handBackVideoPlayer(player, TILE, STREAM);
    expect(isVideoPlayerHandedBack(player)).toBe(true);
    claimReturnedVideoPlayer(TILE, STREAM);
    endVideoReturn(player);

    expect(lendVideoPlayer(player, vi.fn())).toBe(true);
    expect(isVideoPlayerHandedBack(player)).toBe(false);
  });
});

// A tile tapped again while the reel it was handed its player by was still
// closing (iOS simulator, 2026-12-09): the tile lent that player to the new
// reel, the closing reel's route removal handed it back a second time, from
// the new reel, and it was released two seconds after the closing reel had
// gone. The new reel's next render read the released player and threw, and
// the app showed its error page.
describe('a player its tile took back from a reel that is still closing', () => {
  it('is not lent again until that reel has gone', () => {
    const player = adoptedPlayer();
    handBackVideoPlayer(player, TILE, STREAM);
    expect(claimReturnedVideoPlayer(TILE, STREAM)).toBe(player);

    // The new reel opens without it, as it does from a tile that is not playing.
    expect(lendVideoPlayer(player, vi.fn())).toBe(false);
    expect(isVideoPlayerOnLoan(player)).toBe(false);
    expect(isVideoPlayerHandedBack(player)).toBe(true);

    endVideoReturn(player);
    expect(lendVideoPlayer(player, vi.fn())).toBe(true);
  });

  it('is never released under a reel that opened during the close', () => {
    const player = adoptedPlayer();
    handBackVideoPlayer(player, TILE, STREAM);
    claimReturnedVideoPlayer(TILE, STREAM);
    // Tapped again: the tile lends what it may, and the new reel adopts it.
    if (lendVideoPlayer(player, vi.fn())) {
      lenderUnmounting(player);
      adoptVideoPlayer(player);
    }

    // The closing reel's route removal, then its unmount (components/media-zoom.tsx).
    handBackVideoPlayer(player, TILE, STREAM, true);
    releaseAdoptedVideoPlayer(player);
    endVideoReturn(player);
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS * 2);
    expect(player.release).not.toHaveBeenCalled();
  });

  it('made by that reel, is never released under a reel that opened during the close', () => {
    const player = fakePlayer();
    ownViewerVideoPlayer(player);
    handBackVideoPlayer(player, TILE, STREAM);
    claimReturnedVideoPlayer(TILE, STREAM);
    if (lendVideoPlayer(player, vi.fn())) {
      lenderUnmounting(player);
      adoptVideoPlayer(player);
    }

    // The closing reel's route removal, then its player's unmount
    // (lib/use-viewer-video-player.ios.ts).
    handBackVideoPlayer(player, TILE, STREAM, true);
    if (isVideoPlayerHandedBack(player)) endVideoReturn(player);
    else releaseAdoptedVideoPlayer(player);
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS * 2);
    expect(player.release).not.toHaveBeenCalled();
  });
});

/**
 * Lent by its tile and adopted by the reel, the tile still mounted: iOS's zoom
 * holds the tile drawing the player until the push lands (`holdVideoLoan`), so
 * a dismissal begun before that hands the player back to a tile that never let
 * it go.
 */
function adoptedPlayerTileStillHolds() {
  const player = fakePlayer();
  const giveBack = vi.fn();
  lendVideoPlayer(player, giveBack);
  adoptVideoPlayer(player);
  return { player, giveBack };
}

describe('a player handed back to the tile that lent it, before that tile let go of it', () => {
  it('stays the tile’s: the return ends at once when the reel has gone, and releases nothing', () => {
    const { player, giveBack } = adoptedPlayerTileStillHolds();
    expect(handBackVideoPlayer(player, TILE, STREAM)).toBe(true);
    expect(isVideoReturnPending(TILE, STREAM)).toBe(true);
    // No other tile takes it: it never left this one.
    expect(claimReturnedVideoPlayer(TILE, STREAM)).toBeNull();
    // Still the reel's while it is up: the tile leaves its progress reports
    // alone (components/feed-video-preview.tsx).
    expect(isVideoPlayerOnLoan(player)).toBe(true);

    endVideoReturn(player);

    expect(isVideoReturnPending(TILE, STREAM)).toBe(false);
    expect(isVideoPlayerOnLoan(player)).toBe(false);
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS * 2);
    expect(player.pause).not.toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();
    // Never given back: the tile's view keeps drawing it as it was.
    expect(giveBack).not.toHaveBeenCalled();
    // The tile's own again: it pauses and releases it itself when it unmounts.
    expect(lenderUnmounting(player)).toBe(false);
  });

  it('is given back once the reel has gone if it failed meanwhile, so the tile tells the failure', () => {
    const { player, giveBack } = adoptedPlayerTileStillHolds();
    handBackVideoPlayer(player, TILE, STREAM);
    // The stream drops while the reel closes: the tile keeps the cause until the loan ends.
    markVideoPlayerFailed(player, 'network');
    expect(giveBack).not.toHaveBeenCalled();

    endVideoReturn(player);

    expect(giveBack).toHaveBeenCalledTimes(1);
    expect(isVideoPlayerOnLoan(player)).toBe(false);
    expect(player.release).not.toHaveBeenCalled();
  });

  it('is never released when a reel opened during the close hands back its own player', () => {
    // The owner's iPhone, 2026-12-09 (a82feacc): opened, closed within a second,
    // tapped again during the close; the Explore tile threw at its next play().
    const { player } = adoptedPlayerTileStillHolds();
    handBackVideoPlayer(player, TILE, STREAM);
    // Tapped again: the new reel opens without it and makes its own.
    expect(lendVideoPlayer(player, vi.fn())).toBe(false);
    const own = fakePlayer();
    ownViewerVideoPlayer(own);
    // The closing reel's route removal, then its unmount (components/media-zoom.tsx).
    expect(handBackVideoPlayer(player, TILE, STREAM, true)).toBe(false);
    releaseAdoptedVideoPlayer(player);
    endVideoReturn(player);
    // The new reel is dismissed in turn, its own player handed back to the
    // same tile, which still holds the first.
    expect(handBackVideoPlayer(own, TILE, STREAM)).toBe(true);
    endVideoReturn(own);
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS * 2);

    expect(player.pause).not.toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();
    // The new reel's player, which no tile took, is let go of instead.
    expect(own.release).toHaveBeenCalledTimes(1);
  });

  it('is drawn already, so nothing waits on its frame and a still close ends with the still', () => {
    const { player } = adoptedPlayerTileStillHolds();
    handBackVideoPlayer(player, TILE, STREAM, true);
    const drawn = vi.fn();
    whenReturnedVideoDrawn(player, drawn);
    expect(drawn).toHaveBeenCalledTimes(1);

    endVideoReturn(player);
    expect(isVideoReturnPending(TILE, STREAM)).toBe(true);
    vi.advanceTimersByTime(VIDEO_RETURN_STILL_MS);
    expect(isVideoReturnPending(TILE, STREAM)).toBe(false);
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS * 2);
    expect(player.release).not.toHaveBeenCalled();
  });

  it('is the reel’s again when the dismissal is let go of, and the tile lets it go untouched', () => {
    const { player } = adoptedPlayerTileStillHolds();
    handBackVideoPlayer(player, TILE, STREAM);
    expect(reclaimVideoPlayer(player)).toBe(true);
    expect(isVideoPlayerOnLoan(player)).toBe(true);
    // No longer receiving it, the tile's layer goes without a pause or a release.
    expect(lenderUnmounting(player)).toBe(true);

    // Dismissed again: handed back as any return is, and the tile's new layer takes it.
    expect(handBackVideoPlayer(player, TILE, STREAM)).toBe(true);
    expect(claimReturnedVideoPlayer(TILE, STREAM)).toBe(player);
    endVideoReturn(player);
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS * 2);
    expect(player.pause).not.toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();
  });

  it('is the reel’s to release when it ends after a dismissal let go of', () => {
    const { player, giveBack } = adoptedPlayerTileStillHolds();
    handBackVideoPlayer(player, TILE, STREAM);
    reclaimVideoPlayer(player);
    expect(lenderUnmounting(player)).toBe(true);
    expect(player.pause).not.toHaveBeenCalled();

    // The reel closes on another clip: no hand-back, and no tile holds this one.
    releaseAdoptedVideoPlayer(player);
    vi.advanceTimersByTime(RELEASED_LOAN_GRACE_MS);
    expect(player.release).toHaveBeenCalledTimes(1);
    expect(giveBack).not.toHaveBeenCalled();
  });

  it('is not the tile’s to release if its view goes while the reel is still up', () => {
    const { player } = adoptedPlayerTileStillHolds();
    handBackVideoPlayer(player, TILE, STREAM);
    // The finger still holds the reel; the tile's view goes (its election moved, say).
    expect(lenderUnmounting(player)).toBe(true);

    // Let go of: the reel plays on with it.
    expect(reclaimVideoPlayer(player)).toBe(true);
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS * 2);
    expect(player.pause).not.toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();
    releaseAdoptedVideoPlayer(player);
    vi.advanceTimersByTime(RELEASED_LOAN_GRACE_MS);
    expect(player.release).toHaveBeenCalledTimes(1);
  });

  it('waits for the tile’s next view once its view has gone, as any hand-back does', () => {
    const { player } = adoptedPlayerTileStillHolds();
    handBackVideoPlayer(player, TILE, STREAM);
    lenderUnmounting(player);

    expect(claimReturnedVideoPlayer(TILE, STREAM)).toBe(player);
    reportReturnedVideoDrawn(player);
    endVideoReturn(player);
    expect(isVideoReturnPending(TILE, STREAM)).toBe(false);
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS * 2);
    expect(player.release).not.toHaveBeenCalled();
  });

  it('is released once the reel has gone when the tile’s view went and none took it', () => {
    const { player } = adoptedPlayerTileStillHolds();
    handBackVideoPlayer(player, TILE, STREAM);
    lenderUnmounting(player);

    endVideoReturn(player);
    vi.advanceTimersByTime(VIDEO_RETURN_TIMEOUT_MS + RELEASED_LOAN_GRACE_MS);
    expect(player.release).toHaveBeenCalledTimes(1);
    expect(isVideoPlayerOnLoan(player)).toBe(false);
  });

  it('stays the tile’s when a dismissal let go of is followed by Back before the tile’s view has gone', () => {
    const { player } = adoptedPlayerTileStillHolds();
    handBackVideoPlayer(player, TILE, STREAM);
    reclaimVideoPlayer(player);

    expect(handBackVideoPlayer(player, TILE, STREAM, true)).toBe(true);
    // The view that never let go still has it: nothing new takes it up.
    expect(claimReturnedVideoPlayer(TILE, STREAM)).toBeNull();
    endVideoReturn(player);
    vi.advanceTimersByTime(VIDEO_RETURN_STILL_MS + VIDEO_RETURN_TIMEOUT_MS * 2);
    expect(player.release).not.toHaveBeenCalled();
    expect(isVideoPlayerOnLoan(player)).toBe(false);
  });
});

describe('a tile saying it would take a player back', () => {
  it('holds for as long as the tile says so, per stream', () => {
    expect(tileAcceptsVideoReturn(TILE, STREAM)).toBe(false);
    const first = acceptVideoReturn(TILE, STREAM);
    const second = acceptVideoReturn(TILE, STREAM);
    expect(tileAcceptsVideoReturn(TILE, STREAM)).toBe(true);
    expect(tileAcceptsVideoReturn(TILE, 'https://cdn.example/other.mp4')).toBe(false);

    first();
    expect(tileAcceptsVideoReturn(TILE, STREAM)).toBe(true);
    second();
    expect(tileAcceptsVideoReturn(TILE, STREAM)).toBe(false);
  });
});

describe('a player held on its tile while iOS\'s zoom carries it up', () => {
  const tile = zoomTileKey('home', 'post-1');
  const url = 'https://cdn.test/clip.mp4';

  it('is the tile\'s to draw until the reel lets go, or the hold runs out', () => {
    const player = fakePlayer();
    const listener = vi.fn();
    subscribeToVideoLoanHolds(listener);
    lendVideoPlayer(player, vi.fn());

    holdVideoLoan(player, tile, url);
    expect(isVideoLoanHeld(tile, url)).toBe(true);
    expect(isVideoLoanHeld(tile, 'https://cdn.test/other.mp4')).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);

    releaseVideoLoanHold(player);
    expect(isVideoLoanHeld(tile, url)).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
    // Releasing twice tells nobody anything.
    releaseVideoLoanHold(player);
    expect(listener).toHaveBeenCalledTimes(2);

    holdVideoLoan(player, tile, url);
    vi.advanceTimersByTime(VIDEO_LOAN_HOLD_TIMEOUT_MS);
    expect(isVideoLoanHeld(tile, url)).toBe(false);
  });

  it('ends with the loan', () => {
    const player = fakePlayer();
    lendVideoPlayer(player, vi.fn());
    holdVideoLoan(player, tile, url);
    adoptVideoPlayer(player);

    releaseAdoptedVideoPlayer(player);

    expect(isVideoLoanHeld(tile, url)).toBe(false);
  });
});

describe('a player leaving the reel', () => {
  // Feed tiles are silent; the reel turns a lent player's sound on.
  it('is silent the moment it is handed back, before any tile takes it', () => {
    const player = adoptedPlayer();
    player.muted = false;

    handBackVideoPlayer(player, TILE, STREAM);

    expect(player.muted).toBe(true);
  });

  it('goes back silent to a tile that still holds it', () => {
    const player = fakePlayer();
    const giveBack = vi.fn(() => expect(player.muted).toBe(true));
    lendVideoPlayer(player, giveBack);
    adoptVideoPlayer(player);
    player.muted = false;

    releaseAdoptedVideoPlayer(player);

    expect(giveBack).toHaveBeenCalledTimes(1);
    expect(player.muted).toBe(true);
  });

  it('is silent when released because its tile has gone', () => {
    const player = adoptedPlayer();
    player.muted = false;

    releaseAdoptedVideoPlayer(player);

    expect(player.muted).toBe(true);
    expect(player.pause).toHaveBeenCalledTimes(1);
  });
});


describe('a viewer-created player returning to a poster tile', () => {
  it('survives viewer teardown until its receiving tile owns it', () => {
    const player = fakePlayer();
    ownViewerVideoPlayer(player);
    expect(handBackVideoPlayer(player, 'saved', 'clip')).toBe(true);
    expect(peekReturnedVideoPlayer('saved', 'clip')).toBe(player);
    releaseAdoptedVideoPlayer(player);
    expect(claimReturnedVideoPlayer('saved', 'clip')).toBe(player);
    reportReturnedVideoDrawn(player);
    endVideoReturn(player);
    vi.runAllTimers();
    expect(player.release).not.toHaveBeenCalled();
  });

  it('returns ownership to the viewer when a close is cancelled', () => {
    const player = fakePlayer();
    ownViewerVideoPlayer(player);
    handBackVideoPlayer(player, 'saved', 'clip');
    claimReturnedVideoPlayer('saved', 'clip');
    expect(reclaimVideoPlayer(player)).toBe(true);
    expect(lenderUnmounting(player)).toBe(true);
    expect(peekReturnedVideoPlayer('saved', 'clip')).toBeNull();
    releaseAdoptedVideoPlayer(player);
    vi.runAllTimers();
    expect(player.release).toHaveBeenCalledTimes(1);
  });
});
