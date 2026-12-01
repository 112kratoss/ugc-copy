/**
 * A one-tap template's start the page sent but has no answer to: kept, with its key and the exact
 * body, until an answer says whether it started, as the creators keep theirs (`PendingWebStart` in
 * `generation-model-client.ts`). Asking again under the same key and body answers with the run
 * that started, or starts it once; a new key would start, and charge, a second run (#992's review).
 *
 * sessionStorage: one tab's start, so another tab never replays it, and it lasts through the
 * reload a deploy or a lost session can bring. A page reads it through `useSyncExternalStore`
 * (`subscribePendingPresetStarts`, `readPendingPresetStartRaw`), which every save and clear wakes.
 */

export type PendingPresetStart = {
  version: 1;
  slug: string;
  /** The template version the body names. */
  presetVersion: number;
  idempotencyKey: string;
  body: Record<string, unknown>;
  /** The account that sent it: a tab that changes account never replays another's start. */
  userId: string;
  createdAt: string;
};

const STORAGE_PREFIX = 'magicbooklet:pending-preset-start:v1';
/** Past this a start is no longer worth a second look. */
export const PENDING_PRESET_START_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const listeners = new Set<() => void>();

function storageKey(slug: string) {
  return `${STORAGE_PREFIX}:${slug}`;
}

function sessionStore(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function notify() {
  for (const listener of listeners) listener();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Wakes a page whenever a kept start is saved or cleared. */
export function subscribePendingPresetStarts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The kept start's stored text for a template, or null: a stable snapshot for `useSyncExternalStore`. */
export function readPendingPresetStartRaw(slug: string): string | null {
  try {
    return sessionStore()?.getItem(storageKey(slug)) ?? null;
  } catch {
    return null;
  }
}

/**
 * The kept start a page may ask again with, or null: one this account sent for this template
 * within the last day. Anything else stays unread.
 */
export function parsePendingPresetStart(
  raw: string | null,
  { slug, userId, now = Date.now() }: { slug: string; userId: string | null; now?: number },
): PendingPresetStart | null {
  if (!raw || !userId) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingPresetStart>;
    const createdAt = typeof value.createdAt === 'string' ? Date.parse(value.createdAt) : Number.NaN;
    if (
      value.version !== 1
      || value.slug !== slug
      || value.userId !== userId
      || typeof value.presetVersion !== 'number'
      || typeof value.idempotencyKey !== 'string' || !value.idempotencyKey
      || !isRecord(value.body)
      || !Number.isFinite(createdAt)
      || now - createdAt > PENDING_PRESET_START_MAX_AGE_MS
    ) {
      return null;
    }
    return value as PendingPresetStart;
  } catch {
    return null;
  }
}

/**
 * Keeps the start before it is sent. False when the browser refused the write: the page then
 * holds it in memory, which still covers asking again from the same page.
 */
export function savePendingPresetStart(start: PendingPresetStart): boolean {
  const store = sessionStore();
  let saved = false;
  try {
    store?.setItem(storageKey(start.slug), JSON.stringify(start));
    saved = Boolean(store);
  } catch {
    saved = false;
  }
  notify();
  return saved;
}

/** Drops the kept start once an answer settled it; with a key, only while the kept one is that start. */
export function clearPendingPresetStart(slug: string, idempotencyKey?: string): void {
  try {
    const store = sessionStore();
    if (store) {
      const raw = store.getItem(storageKey(slug));
      const kept = raw ? (JSON.parse(raw) as Partial<PendingPresetStart>) : null;
      if (!idempotencyKey || kept?.idempotencyKey === idempotencyKey) store.removeItem(storageKey(slug));
    }
  } catch {
    // Nothing to clear in a tab whose storage is unavailable, or whose record does not read.
  }
  notify();
}
