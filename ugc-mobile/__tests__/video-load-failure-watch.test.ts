import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { VIDEO_FAILURE_EVENT_WAIT_MS, watchVideoLoadFailure } from '../lib/video-load-failure-watch';

type StatusEvent = { status: string; error?: { message: string } };

function fakePlayer(status = 'loading') {
  const listeners: Array<(event: StatusEvent) => void> = [];
  const remove = vi.fn();
  const player = {
    status,
    addListener: vi.fn((name: string, listener: (event: StatusEvent) => void) => {
      if (name === 'statusChange') listeners.push(listener);
      return { remove };
    }),
  };
  return {
    player: player as never,
    emit: (event: StatusEvent) => listeners.forEach((listener) => listener(event)),
    remove,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('watching a player for the failure of its load', () => {
  it('tells the failure by the cause its error names', () => {
    const { player, emit } = fakePlayer();
    const onFailure = vi.fn();
    watchVideoLoadFailure(player, onFailure);

    emit({ status: 'readyToPlay' });
    expect(onFailure).not.toHaveBeenCalled();
    emit({ status: 'error', error: { message: 'Failed to load the player item: The request timed out.' } });

    expect(onFailure).toHaveBeenCalledExactlyOnceWith('timeout');
  });

  it('waits for the event of a player that failed before it listened, and takes that cause', () => {
    // The simulator, 2026-12-04: a refused connection failed within 77 ms,
    // before the screen subscribed; its event came after.
    const { player, emit } = fakePlayer('error');
    const onFailure = vi.fn();
    watchVideoLoadFailure(player, onFailure);
    expect(onFailure).not.toHaveBeenCalled();

    vi.advanceTimersByTime(10);
    emit({ status: 'error', error: { message: 'Failed to load the player item: Could not connect to the server.' } });

    expect(onFailure).toHaveBeenCalledExactlyOnceWith('network');
    vi.advanceTimersByTime(VIDEO_FAILURE_EVENT_WAIT_MS);
    expect(onFailure).toHaveBeenCalledOnce();
  });

  it('files a failure whose event never comes as other, once the wait is over', () => {
    const { player } = fakePlayer('error');
    const onFailure = vi.fn();
    watchVideoLoadFailure(player, onFailure);

    vi.advanceTimersByTime(VIDEO_FAILURE_EVENT_WAIT_MS - 1);
    expect(onFailure).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(onFailure).toHaveBeenCalledExactlyOnceWith('other');
  });

  it('tells a failure once, however many error events follow', () => {
    const { player, emit } = fakePlayer();
    const onFailure = vi.fn();
    watchVideoLoadFailure(player, onFailure);

    emit({ status: 'error', error: { message: 'Failed to load the player item: The network connection was lost.' } });
    emit({ status: 'error' });

    expect(onFailure).toHaveBeenCalledExactlyOnceWith('network');
  });

  it('says nothing once unsubscribed: no event, no late fallback', () => {
    const { player, emit, remove } = fakePlayer('error');
    const onFailure = vi.fn();
    const unsubscribe = watchVideoLoadFailure(player, onFailure);

    unsubscribe();
    expect(remove).toHaveBeenCalledOnce();
    emit({ status: 'error', error: { message: 'Failed to load the player item: The request timed out.' } });
    vi.advanceTimersByTime(VIDEO_FAILURE_EVENT_WAIT_MS);

    expect(onFailure).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
