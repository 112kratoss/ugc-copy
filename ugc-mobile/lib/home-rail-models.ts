import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

import type { createApiClient } from './api-client';
import type { HomeRailCatalogStatus } from './home-context-rail-view-model';
import {
  ModelCatalogSession,
  type CatalogDescriptorIdentity,
  type CatalogPersistence,
  type CatalogTransport,
} from './model-catalog/session';
import type { ModelCatalogKind, ModelCatalogSummary } from './model-catalog/protocol';

/**
 * The models Home's context rail lists, read from the catalog the creators
 * keep on the phone (`lib/use-generation-model-catalog.ts`, which stores its
 * session under `model-catalog:transport-v1`). The rail adds no route and no
 * second copy: it restores what the creator stored, asks `/current` whether
 * that revision still stands (a 304 when it does), and pages only the kinds
 * the stored copy is short of, which the creator would read the same way when
 * it opens. It never writes the store, which stays the creator's: two sessions
 * writing one key would leave whichever wrote last.
 *
 * Nothing here runs at import or on a phone. The reader is made the first time
 * a rail asks for it (`homeRailModelsReaderFor`), and only a frame that holds
 * two panes mounts the rail, so a compact window never asks the catalog
 * anything on Home's account.
 */

const KINDS: readonly ModelCatalogKind[] = ['image', 'video', 'motion'];
/** A kind is paged until the server says there is no more; this bounds a server that never does. */
const MAX_PAGES_PER_KIND = 4;

export interface HomeRailModelsSnapshot {
  status: HomeRailCatalogStatus;
  summaries: ModelCatalogSummary[];
}

// The rail reads no model's settings, so a stored descriptor is never parsed:
// the session drops each one as it restores the copy, and the copy is never
// written back.
function skipDescriptor(): CatalogDescriptorIdentity {
  throw new Error('The rail reads no model settings.');
}

const readOnly = (storage: CatalogPersistence): CatalogPersistence => ({
  getItem: (key) => storage.getItem(key),
  setItem: () => undefined,
});

export class HomeRailModelsReader {
  private session: ModelCatalogSession<CatalogDescriptorIdentity>;
  private starting: Promise<void> | null = null;
  private settled = false;
  private paging = false;
  private snapshot: HomeRailModelsSnapshot = { status: 'loading', summaries: [] };
  private listeners = new Set<() => void>();

  constructor(transport: CatalogTransport, storage?: CatalogPersistence) {
    this.session = new ModelCatalogSession(transport, skipDescriptor, storage ? readOnly(storage) : undefined, 'mobile');
    this.session.subscribe(() => this.publish());
  }

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Restores the stored copy, asks whether it stands, and pages what it lacks. Once. */
  start = (): Promise<void> => {
    this.starting ??= this.read(() => this.session.initialize());
    return this.starting;
  };

  /** After a failure: the revision again, then what is still missing. */
  retry = (): Promise<void> => this.read(() => this.session.retry());

  private async read(revision: () => Promise<void>) {
    try {
      await revision();
      // The stored copy stands when the revision could not be read: paging
      // would fail the same way.
      if (!this.session.getSnapshot().error) await this.pageWhatIsMissing();
    } finally {
      this.settled = true;
      this.publish();
    }
  }

  private async pageWhatIsMissing() {
    this.paging = true;
    this.publish();
    try {
      for (let page = 0; page < MAX_PAGES_PER_KIND; page += 1) {
        const { current, summaries, nextCursors, error } = this.session.getSnapshot();
        if (!current || error) return;
        const short = KINDS.filter((kind) => nextCursors[kind] !== null
          && summaries.filter((model) => model.kind === kind).length < current.counts[kind]);
        if (short.length === 0) return;
        await Promise.all(short.map((kind) => this.session.loadPage(kind)));
      }
    } finally {
      this.paging = false;
    }
  }

  private publish() {
    const state = this.session.getSnapshot();
    const status: HomeRailCatalogStatus = !this.settled || state.loading || this.paging
      ? 'loading'
      : state.summaries.length === 0 && (state.error || !state.current)
        ? 'unavailable'
        : 'ready';
    if (status === this.snapshot.status && state.summaries === this.snapshot.summaries) return;
    this.snapshot = { status, summaries: state.summaries };
    for (const listener of this.listeners) listener();
  }
}

type CatalogApi = Pick<ReturnType<typeof createApiClient>, 'fetchModelCatalogCurrent' | 'fetchModelCatalogPage'>;

let shared: { api: CatalogApi; reader: HomeRailModelsReader } | null = null;

/**
 * The one reader for this api client, made on first use: a fold, a turn or a
 * sidebar fold that mounts the rail again finds the catalog already read.
 */
export function homeRailModelsReaderFor(api: CatalogApi): HomeRailModelsReader {
  if (shared?.api !== api) {
    const transport: CatalogTransport = (path, etag) => {
      const query = path.slice(path.indexOf('?') + 1);
      if (path.includes('/current?')) return api.fetchModelCatalogCurrent(query, etag);
      if (path.includes('/models?')) return api.fetchModelCatalogPage(query);
      return Promise.reject(new Error('The rail reads no model settings.'));
    };
    shared = { api, reader: new HomeRailModelsReader(transport, AsyncStorage) };
  }
  return shared.reader;
}

/** The rail's models and a retry, read once per api client for the app's life. */
export function useHomeRailModels(api: CatalogApi): HomeRailModelsSnapshot & { retry: () => void } {
  const reader = homeRailModelsReaderFor(api);
  const snapshot = useSyncExternalStore(reader.subscribe, reader.getSnapshot, reader.getSnapshot);
  useEffect(() => {
    void reader.start();
  }, [reader]);
  return { ...snapshot, retry: () => void reader.retry() };
}
