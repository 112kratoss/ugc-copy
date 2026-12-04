import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ OS: 'ios' }));
vi.mock('react-native', () => ({ Platform: platform }));

import { useVideoLoadRecovery } from '@/lib/use-video-load-recovery';

type Loads = ReturnType<typeof useVideoLoadRecovery>;

// The reel's slide (`ActiveVideo` in app/viewer.tsx) and the result previews
// (components/recoverable-video-preview.tsx) both run their attempts on this
// hook. "Video couldn’t load" showed on iPhones for clips that played on
// Retry: one answer over expo-video's 5-second request limit failed the
// cached load (2026-12-04, reproduced on the simulator through a proxy).
let loads: Loads;
let tree: renderer.ReactTestRenderer | undefined;

function Harness({ subject }: { subject?: string }) {
  loads = useVideoLoadRecovery(subject);
  return null;
}

function mount(subject?: string) {
  renderer.act(() => { tree = renderer.create(<Harness subject={subject} />); });
}

function rerender(subject?: string) {
  renderer.act(() => tree!.update(<Harness subject={subject} />));
}

function fail(cause: Parameters<Loads['fail']>[0] = 'timeout') {
  let answer: ReturnType<Loads['fail']> | undefined;
  renderer.act(() => { answer = loads.fail(cause); });
  return answer!;
}

function wait(ms: number) {
  renderer.act(() => { vi.advanceTimersByTime(ms); });
}

beforeEach(() => {
  platform.OS = 'ios';
  vi.useFakeTimers();
});

afterEach(() => {
  renderer.act(() => tree?.unmount());
  tree = undefined;
  vi.useRealTimers();
});

describe('one clip\'s loads, attempt after attempt', () => {
  it('starts on the first attempt, through the cache, with nothing pending', () => {
    mount();

    expect(loads).toEqual(expect.objectContaining({ attempt: 0, uncached: false, retrying: false }));
  });

  it('starts the next attempt by itself half a second after a failure, around the iPhone\'s cache', () => {
    mount();

    expect(fail()).toEqual({ shown: false });
    expect(loads).toEqual(expect.objectContaining({ attempt: 0, uncached: true, retrying: true }));

    wait(499);
    expect(loads.attempt).toBe(0);
    wait(1);
    expect(loads).toEqual(expect.objectContaining({ attempt: 1, uncached: true, retrying: false }));
  });

  it('waits two seconds before the second, and shows the card at the third failure', () => {
    mount();
    fail();
    wait(500);

    expect(fail()).toEqual({ shown: false });
    wait(1_999);
    expect(loads.attempt).toBe(1);
    wait(1);
    expect(loads.attempt).toBe(2);

    expect(fail()).toEqual({ shown: true });
    expect(loads.retrying).toBe(false);
    wait(60_000);
    expect(loads.attempt).toBe(2);
  });

  it('shows the card at once when the 30-second deadline stopped the load', () => {
    mount();

    expect(fail('deadline')).toEqual({ shown: true });
    expect(loads.retrying).toBe(false);
    wait(60_000);
    expect(loads.attempt).toBe(0);
  });

  it('starts the next attempt at once on Retry, with a fresh round behind it, still around the cache', () => {
    mount();
    fail();
    wait(500);
    fail();
    wait(2_000);
    fail();

    renderer.act(() => loads.retry());
    expect(loads).toEqual(expect.objectContaining({ attempt: 3, uncached: true, retrying: false }));

    expect(fail()).toEqual({ shown: false });
    wait(500);
    expect(loads.attempt).toBe(4);
  });

  it('drops a pending retry when Retry is pressed first, so one press is one attempt', () => {
    mount();
    fail();

    renderer.act(() => loads.retry());
    expect(loads).toEqual(expect.objectContaining({ attempt: 1, retrying: false }));
    wait(60_000);
    expect(loads.attempt).toBe(1);
  });

  it('keeps the cache on Android, whose player has no such request limit', () => {
    platform.OS = 'android';
    mount();
    fail('network');
    wait(500);

    expect(loads).toEqual(expect.objectContaining({ attempt: 1, uncached: false }));
  });

  it('leaves no retry pending once the clip is gone', () => {
    mount();
    fail();
    expect(vi.getTimerCount()).toBe(1);

    renderer.act(() => tree!.unmount());
    tree = undefined;

    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps `fail` and `retry` the same functions across renders, so a player\'s listeners stay subscribed', () => {
    mount();
    const { fail: firstFail, retry: firstRetry } = loads;
    fail();
    wait(500);
    rerender('another clip');

    expect(loads.fail).toBe(firstFail);
    expect(loads.retry).toBe(firstRetry);
  });
});

// A Home feed cell is recycled for another post, and a tile that leaves the
// window has released its player (components/feed-video-preview.tsx): the
// loads it starts next belong to a clip of their own.
describe('a new subject', () => {
  it('starts a fresh round, through the cache again, dropping the retry the clip before had pending', () => {
    mount('clip a');
    fail();
    expect(loads).toEqual(expect.objectContaining({ uncached: true, retrying: true }));

    rerender('clip b');
    expect(loads).toEqual(expect.objectContaining({ attempt: 0, uncached: false, retrying: false }));
    wait(60_000);
    expect(loads.attempt).toBe(0);

    expect(fail()).toEqual({ shown: false });
    wait(500);
    expect(loads).toEqual(expect.objectContaining({ attempt: 1, uncached: true }));
  });

  it('gives a clip wanted again the two automatic retries of a clip seen for the first time', () => {
    mount('clip a');
    fail();
    wait(500);
    fail();
    wait(2_000);
    expect(fail()).toEqual({ shown: true });

    rerender('');
    rerender('clip a');

    expect(fail()).toEqual({ shown: false });
    expect(loads.retrying).toBe(true);
  });

  it('keeps counting attempts across subjects, so no attempt number is used twice', () => {
    mount('clip a');
    fail();
    wait(500);
    rerender('clip b');

    expect(loads.attempt).toBe(1);
  });
});
