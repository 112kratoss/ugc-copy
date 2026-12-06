import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import {
  WEB_APP_OPENED_STORAGE_KEY,
  WEB_INSTALLATION_ID_NAMESPACE,
  recordWebAppOpen,
  utcDayOf,
  webInstallationIdFor,
} from '@/lib/web-app-open';
import { isValidOnboardingClientEventId, isValidOnboardingInstallationId } from '@/lib/onboarding';

const USER_ID = '00000000-0000-4000-8000-000000000001';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

function okFetch(status = 200) {
  return vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response('{}', { status }));
}

describe('web app open', () => {
  it('derives the installation id the server gives the web sign-in', async () => {
    const expected = `fid_${createHash('sha256').update(`web-auth:${USER_ID}`).digest('hex')}`;
    const id = await webInstallationIdFor(USER_ID);
    expect(id).toBe(expected);
    expect(isValidOnboardingInstallationId(id)).toBe(true);
    const postAuth = readFileSync('src/app/auth/post-auth.ts', 'utf8');
    expect(postAuth).toContain('.update(`${WEB_INSTALLATION_ID_NAMESPACE}${userId}`)');
    expect(WEB_INSTALLATION_ID_NAMESPACE).toBe('web-auth:');
  });

  it('sends one app_opened the route accepts, with the session, and marks the day', async () => {
    const storage = memoryStorage();
    const fetch = okFetch();
    const sent = await recordWebAppOpen(
      { userId: USER_ID, accessToken: 'token-1' },
      { fetch, storage, now: () => new Date('2026-12-06T10:00:00Z') },
    );
    expect(sent).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/api/onboarding/events');
    expect(init?.method).toBe('POST');
    expect(init?.keepalive).toBe(true);
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer token-1', 'Content-Type': 'application/json' });
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({ eventName: 'app_opened', platform: 'web', installationId: await webInstallationIdFor(USER_ID) });
    expect(isValidOnboardingClientEventId(body.clientEventId)).toBe(true);
    expect(storage.values.get(WEB_APP_OPENED_STORAGE_KEY)).toBe(`2026-12-06:${USER_ID}`);
  });

  it('sends nothing more that UTC day for that account, and again the next day or for another', async () => {
    const storage = memoryStorage({ [WEB_APP_OPENED_STORAGE_KEY]: `2026-12-06:${USER_ID}` });
    const fetch = okFetch();
    expect(await recordWebAppOpen({ userId: USER_ID, accessToken: 't' }, { fetch, storage, now: () => new Date('2026-12-06T23:59:00Z') })).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(await recordWebAppOpen({ userId: USER_ID, accessToken: 't' }, { fetch, storage, now: () => new Date('2026-12-07T00:00:01Z') })).toBe(true);
    expect(await recordWebAppOpen({ userId: '00000000-0000-4000-8000-000000000002', accessToken: 't' }, { fetch, storage, now: () => new Date('2026-12-07T01:00:00Z') })).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('marks nothing when the route refuses or the network fails, and never throws', async () => {
    const storage = memoryStorage();
    const now = () => new Date('2026-12-06T10:00:00Z');
    expect(await recordWebAppOpen({ userId: USER_ID, accessToken: 't' }, { fetch: okFetch(429), storage, now })).toBe(false);
    expect(await recordWebAppOpen({ userId: USER_ID, accessToken: 't' }, {
      fetch: vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
      storage,
      now,
    })).toBe(false);
    expect(storage.values.has(WEB_APP_OPENED_STORAGE_KEY)).toBe(false);
  });

  it('still sends where storage is refused', async () => {
    const fetch = okFetch();
    const refusing = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(await recordWebAppOpen({ userId: USER_ID, accessToken: 't' }, { fetch, storage: refusing })).toBe(true);
    expect(await recordWebAppOpen({ userId: USER_ID, accessToken: 't' }, { fetch, storage: null })).toBe(true);
  });

  it('reads the day in UTC', () => {
    expect(utcDayOf(new Date('2026-12-07T04:00:00+05:30'))).toBe('2026-12-06');
  });

  it('is sent only from production builds and never under the E2E session', () => {
    const provider = readFileSync('src/components/AuthProvider.tsx', 'utf8');
    expect(provider).toContain("const appOpenUserId = !clientE2EAuth && process.env.NODE_ENV === 'production'");
  });
});
