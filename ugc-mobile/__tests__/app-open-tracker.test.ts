import { describe, expect, it, vi } from 'vitest';

import { APP_OPENED_DAY_STORAGE_KEY, createAppOpenTracker, utcDayOf } from '../lib/app-open-tracker';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: vi.fn(async (key: string) => values.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      values.set(key, value);
    }),
  };
}

describe('app open tracker', () => {
  it('reads the day in UTC, not the phone’s zone', () => {
    expect(utcDayOf(new Date('2026-12-06T23:30:00-05:00'))).toBe('2026-12-07');
    expect(utcDayOf(new Date('2026-12-07T04:00:00+05:30'))).toBe('2026-12-06');
  });

  it('sends once a day and marks the day once the server kept it', async () => {
    const storage = memoryStorage();
    let now = new Date('2026-12-06T10:00:00Z');
    const tracker = createAppOpenTracker({ storage, now: () => now });
    const send = vi.fn(async () => true);

    expect(await tracker.recordOpen(send)).toBe(true);
    expect(await tracker.recordOpen(send)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(storage.values.get(APP_OPENED_DAY_STORAGE_KEY)).toBe('2026-12-06');

    now = new Date('2026-12-07T00:01:00Z');
    expect(await tracker.recordOpen(send)).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('remembers the day across launches through storage', async () => {
    const storage = memoryStorage({ [APP_OPENED_DAY_STORAGE_KEY]: '2026-12-06' });
    const tracker = createAppOpenTracker({ storage, now: () => new Date('2026-12-06T20:00:00Z') });
    const send = vi.fn(async () => true);
    expect(await tracker.recordOpen(send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('tries again later when the send failed or was refused, and marks nothing', async () => {
    const storage = memoryStorage();
    const tracker = createAppOpenTracker({ storage, now: () => new Date('2026-12-06T10:00:00Z') });
    expect(await tracker.recordOpen(async () => {
      throw new Error('offline');
    })).toBe(false);
    expect(await tracker.recordOpen(async () => false)).toBe(false);
    expect(storage.values.has(APP_OPENED_DAY_STORAGE_KEY)).toBe(false);
    expect(await tracker.recordOpen(async () => true)).toBe(true);
  });

  it('shares one send between opens that overlap', async () => {
    const storage = memoryStorage();
    const tracker = createAppOpenTracker({ storage, now: () => new Date('2026-12-06T10:00:00Z') });
    let release: (value: boolean) => void = () => undefined;
    const send = vi.fn(() => new Promise<boolean>((resolve) => {
      release = resolve;
    }));
    const first = tracker.recordOpen(send);
    const second = tracker.recordOpen(send);
    await Promise.resolve();
    await Promise.resolve();
    release(true);
    expect(await first).toBe(true);
    expect(await second).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('still sends when storage cannot be read or written', async () => {
    const tracker = createAppOpenTracker({
      storage: {
        getItem: async () => {
          throw new Error('storage unavailable');
        },
        setItem: async () => {
          throw new Error('storage unavailable');
        },
      },
      now: () => new Date('2026-12-06T10:00:00Z'),
    });
    const send = vi.fn(async () => true);
    expect(await tracker.recordOpen(send)).toBe(true);
    expect(await tracker.recordOpen(send)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
