import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

import {
  clearPendingPresetAttempt,
  clearPresetAttemptsForUser,
  loadPendingPresetAttempt,
  PENDING_PRESET_ATTEMPT_MAX_AGE_MS,
  presetAttemptStorageKey,
  savePendingPresetAttempt,
  type PendingPresetAttempt,
} from '../lib/preset-attempts';
import { pendingGenerationAttemptStorageKey } from '../lib/generation-attempts';

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: async (key: string) => items.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      items.set(key, value);
    },
    removeItem: async (key: string) => {
      items.delete(key);
    },
    getAllKeys: async () => [...items.keys()],
    multiRemove: async (keys: readonly string[]) => {
      for (const key of keys) items.delete(key);
    },
  };
}

const attempt: PendingPresetAttempt = {
  version: 1,
  identityUserId: 'user-1',
  slug: 'cosplay-transition',
  presetVersion: 3,
  idempotencyKey: 'preset-key-1',
  requestJson: '{"version":3,"inputs":[],"expectedCostCredits":168}',
  createdAt: '2026-12-01T10:00:00.000Z',
};
const now = Date.parse('2026-12-01T10:05:00.000Z');

describe('a one-tap template\'s unconfirmed start, kept on the phone', () => {
  it('is kept under the identity and template that sent it, beside the creators\' own', async () => {
    const storage = memoryStorage();
    await savePendingPresetAttempt(attempt, { storage });
    await expect(loadPendingPresetAttempt('user-1', 'cosplay-transition', { storage, now })).resolves.toEqual(attempt);
    await expect(loadPendingPresetAttempt('user-2', 'cosplay-transition', { storage, now })).resolves.toBeNull();
    await expect(loadPendingPresetAttempt('user-1', 'dance-swap', { storage, now })).resolves.toBeNull();
    expect(presetAttemptStorageKey('user-1', 'cosplay-transition')).not.toBe(pendingGenerationAttemptStorageKey('user-1'));
  });

  it('is dropped a day on, or when it no longer reads, and once an answer settles it', async () => {
    const storage = memoryStorage();
    await savePendingPresetAttempt(attempt, { storage });
    await expect(loadPendingPresetAttempt('user-1', 'cosplay-transition', { storage, now: now + PENDING_PRESET_ATTEMPT_MAX_AGE_MS })).resolves.toBeNull();
    expect(storage.items.size).toBe(0);

    storage.items.set(presetAttemptStorageKey('user-1', 'cosplay-transition'), '{not json');
    await expect(loadPendingPresetAttempt('user-1', 'cosplay-transition', { storage, now })).resolves.toBeNull();
    expect(storage.items.size).toBe(0);

    await savePendingPresetAttempt(attempt, { storage });
    await clearPendingPresetAttempt('user-1', 'cosplay-transition', { storage });
    expect(storage.items.size).toBe(0);
  });

  it('goes with an account that leaves, every template\'s, and nobody else\'s', async () => {
    const storage = memoryStorage();
    await savePendingPresetAttempt(attempt, { storage });
    await savePendingPresetAttempt({ ...attempt, slug: 'dance-swap' }, { storage });
    await savePendingPresetAttempt({ ...attempt, identityUserId: 'user-10' }, { storage });
    await clearPresetAttemptsForUser('user-1', { storage });
    expect([...storage.items.keys()]).toEqual([presetAttemptStorageKey('user-10', 'cosplay-transition')]);
  });
});
