/**
 * A return visit for the launch funnel, from the website (owner, 2026-12-06): a browser holding a
 * session (an account's or a guest's) sends `app_opened` to the onboarding events route at most once
 * per account per UTC day, in idle time after a page opens (`AuthProvider`). The app sends the same
 * event per installation (`ugc-mobile/lib/app-open-tracker.ts`); `npm run ops:launch-funnel` reads
 * day-1 and day-7 retention from both. A visitor with no session is not counted here: the events
 * route takes a session, and Google Analytics counts visits.
 *
 * The website's "installation" is the account: the id is the one the server gives the web's
 * `auth_succeeded` (`src/app/auth/post-auth.ts`), so a sign-in and the visits after it share a key.
 */

/** Hashed with the account id, as `post-auth.ts` does with Node's crypto. */
export const WEB_INSTALLATION_ID_NAMESPACE = 'web-auth:';

export const WEB_APP_OPENED_STORAGE_KEY = 'magicbooklet.appOpened.web';

type WebAppOpenDependencies = {
  fetch?: typeof fetch;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  now?: () => Date;
  digestHex?: (text: string) => Promise<string>;
  randomUUID?: () => string;
};

export function utcDayOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function webInstallationIdFor(
  userId: string,
  digestHex: (text: string) => Promise<string> = sha256Hex,
): Promise<string> {
  return `fid_${await digestHex(`${WEB_INSTALLATION_ID_NAMESPACE}${userId}`)}`;
}

function browserStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    // A private window or a storage policy can refuse even the read of `localStorage`.
    return null;
  }
}

/**
 * Sends today's `app_opened` for the account unless this browser already did. Resolves `true` only
 * when it sent one the server kept; never throws. A day is marked only once the server has the
 * event, so a failed send is tried again on the next page.
 */
export async function recordWebAppOpen(
  { userId, accessToken }: { userId: string; accessToken: string },
  dependencies: WebAppOpenDependencies = {},
): Promise<boolean> {
  try {
    const storage = dependencies.storage === undefined ? browserStorage() : dependencies.storage;
    const day = utcDayOf((dependencies.now ?? (() => new Date()))());
    const mark = `${day}:${userId}`;
    let stored: string | null = null;
    try {
      stored = storage?.getItem(WEB_APP_OPENED_STORAGE_KEY) ?? null;
    } catch {
      stored = null;
    }
    if (stored === mark) return false;

    const installationId = await webInstallationIdFor(userId, dependencies.digestHex);
    const response = await (dependencies.fetch ?? fetch)('/api/onboarding/events', {
      method: 'POST',
      keepalive: true,
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientEventId: (dependencies.randomUUID ?? (() => globalThis.crypto.randomUUID()))(),
        installationId,
        eventName: 'app_opened',
        platform: 'web',
        occurredAt: new Date().toISOString(),
      }),
    });
    if (!response.ok) return false;
    try {
      storage?.setItem(WEB_APP_OPENED_STORAGE_KEY, mark);
    } catch {
      // Unmarked: the next page sends again, and the report counts a day once.
    }
    return true;
  } catch {
    return false;
  }
}
