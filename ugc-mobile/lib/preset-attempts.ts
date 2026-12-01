import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * A one-tap template's start whose outcome the phone does not know yet, kept as the creators keep
 * theirs (`generation-attempts.ts`, audit finding A3): saved under the identity making it before
 * the request leaves the phone, and cleared only by a definitive answer. Until then the screen's
 * Check again sends the exact request under the exact key, so the server answers with the run it
 * already started, or starts it once; a new key would start, and charge, a second run (#990's
 * review). One per template and identity, beside the creators' own, which it never touches.
 */

export const PRESET_ATTEMPT_STORAGE_PREFIX = 'magicbooklet.preset.pendingAttempt.v1';
/** Past this an unconfirmed start is dropped: it is no longer worth a second look. */
export const PENDING_PRESET_ATTEMPT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type PendingPresetAttempt = {
  version: 1;
  identityUserId: string;
  slug: string;
  /** The template version the request names. */
  presetVersion: number;
  idempotencyKey: string;
  /** Exactly what was sent, so a check sends the request the server hashed. */
  requestJson: string;
  createdAt: string;
};

type AttemptStorage = Pick<typeof AsyncStorage, 'getItem' | 'setItem' | 'removeItem' | 'getAllKeys' | 'multiRemove'>;

export function presetAttemptStorageKey(identityUserId: string, slug: string) {
  return `${PRESET_ATTEMPT_STORAGE_PREFIX}:${encodeURIComponent(identityUserId)}:${slug}`;
}

function parseAttempt(raw: string): PendingPresetAttempt | null {
  try {
    const value = JSON.parse(raw) as Partial<PendingPresetAttempt>;
    if (
      value.version !== 1
      || typeof value.identityUserId !== 'string'
      || typeof value.slug !== 'string'
      || typeof value.presetVersion !== 'number'
      || typeof value.idempotencyKey !== 'string' || !value.idempotencyKey
      || typeof value.requestJson !== 'string'
      || typeof value.createdAt !== 'string'
    ) {
      return null;
    }
    return value as PendingPresetAttempt;
  } catch {
    return null;
  }
}

/** The template's unconfirmed start for this identity, or null; anything else under its key is dropped. */
export async function loadPendingPresetAttempt(
  identityUserId: string,
  slug: string,
  { storage = AsyncStorage, now = Date.now() }: { storage?: AttemptStorage; now?: number } = {},
): Promise<PendingPresetAttempt | null> {
  const key = presetAttemptStorageKey(identityUserId, slug);
  const raw = await storage.getItem(key);
  if (!raw) return null;
  const attempt = parseAttempt(raw);
  const createdAt = attempt ? Date.parse(attempt.createdAt) : Number.NaN;
  if (
    !attempt
    || attempt.identityUserId !== identityUserId
    || attempt.slug !== slug
    || !Number.isFinite(createdAt)
    || now - createdAt > PENDING_PRESET_ATTEMPT_MAX_AGE_MS
  ) {
    await storage.removeItem(key).catch(() => undefined);
    return null;
  }
  return attempt;
}

export async function savePendingPresetAttempt(
  attempt: PendingPresetAttempt,
  { storage = AsyncStorage }: { storage?: AttemptStorage } = {},
) {
  await storage.setItem(presetAttemptStorageKey(attempt.identityUserId, attempt.slug), JSON.stringify(attempt));
}

export async function clearPendingPresetAttempt(
  identityUserId: string,
  slug: string,
  { storage = AsyncStorage }: { storage?: AttemptStorage } = {},
) {
  await storage.removeItem(presetAttemptStorageKey(identityUserId, slug));
}

/**
 * Forgets every unconfirmed template start of an account that left, request bodies and all, as
 * `clearGenerationAttemptForUser` does for the creators'. Never rejects: a deletion must not fail
 * over a saved request.
 */
export async function clearPresetAttemptsForUser(
  userId: string,
  { storage = AsyncStorage }: { storage?: AttemptStorage } = {},
) {
  try {
    const prefix = `${PRESET_ATTEMPT_STORAGE_PREFIX}:${encodeURIComponent(userId)}:`;
    const keys = (await storage.getAllKeys()).filter((key) => key.startsWith(prefix));
    if (keys.length > 0) await storage.multiRemove(keys);
  } catch (error) {
    console.warn('Could not clear the saved template starts of an account that left', error);
  }
}
