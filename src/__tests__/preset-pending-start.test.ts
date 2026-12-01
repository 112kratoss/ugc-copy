// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  clearPendingPresetStart,
  parsePendingPresetStart,
  PENDING_PRESET_START_MAX_AGE_MS,
  readPendingPresetStartRaw,
  savePendingPresetStart,
  subscribePendingPresetStarts,
  type PendingPresetStart,
} from '@/lib/preset-pending-start';

const start: PendingPresetStart = {
  version: 1,
  slug: 'cosplay-transition',
  presetVersion: 3,
  idempotencyKey: '6f1c1e9a-7a0e-4b1f-9d8a-2b9c3f4e5a6b',
  body: { version: 3, inputs: [], expectedCostCredits: 168 },
  userId: 'user-1',
  createdAt: '2026-12-01T10:00:00.000Z',
};
const now = Date.parse('2026-12-01T10:05:00.000Z');

afterEach(() => {
  window.sessionStorage.clear();
});

describe('a one-tap template\'s unanswered start, kept by the tab', () => {
  it('is kept before it is sent and read back for the account that sent it, waking the page each time', () => {
    const woken = vi.fn();
    const stop = subscribePendingPresetStarts(woken);
    expect(savePendingPresetStart(start)).toBe(true);
    const raw = readPendingPresetStartRaw('cosplay-transition');
    expect(parsePendingPresetStart(raw, { slug: 'cosplay-transition', userId: 'user-1', now })).toEqual(start);
    // Another account in the same tab, another template, a day later: nothing to ask again with.
    expect(parsePendingPresetStart(raw, { slug: 'cosplay-transition', userId: 'user-2', now })).toBeNull();
    expect(parsePendingPresetStart(raw, { slug: 'dance-swap', userId: 'user-1', now })).toBeNull();
    expect(parsePendingPresetStart(raw, { slug: 'cosplay-transition', userId: 'user-1', now: now + PENDING_PRESET_START_MAX_AGE_MS })).toBeNull();
    expect(parsePendingPresetStart(raw, { slug: 'cosplay-transition', userId: null, now })).toBeNull();
    expect(parsePendingPresetStart('{not json', { slug: 'cosplay-transition', userId: 'user-1', now })).toBeNull();
    stop();
    expect(woken).toHaveBeenCalledTimes(1);
  });

  it('is dropped once an answer settles it, and only while it is still that start', () => {
    savePendingPresetStart(start);
    clearPendingPresetStart('cosplay-transition', 'another-key');
    expect(readPendingPresetStartRaw('cosplay-transition')).not.toBeNull();
    clearPendingPresetStart('cosplay-transition', start.idempotencyKey);
    expect(readPendingPresetStartRaw('cosplay-transition')).toBeNull();
  });
});
