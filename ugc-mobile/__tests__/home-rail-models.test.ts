(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

const asyncStorage = vi.hoisted(() => ({ getItem: vi.fn(), setItem: vi.fn() }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: asyncStorage }));
const foreground = vi.hoisted(() => ({ listeners: new Set<(foreground: boolean) => void>() }));
vi.mock('../lib/app-foreground', () => ({
  subscribeToAppForeground: (listener: (foreground: boolean) => void) => {
    foreground.listeners.add(listener);
    return () => foreground.listeners.delete(listener);
  },
}));

import { HomeRailModelsReader, homeRailModelsReaderFor, useHomeRailModels } from '../lib/home-rail-models';
import type { CatalogTransport } from '../lib/model-catalog/session';
import type { ModelCatalogKind, ModelCatalogSummary } from '../lib/model-catalog/protocol';

const REVISION = 'rev-1';
const STORAGE_KEY = 'model-catalog:transport-v1';
type Counts = Record<ModelCatalogKind, number>;

function current(counts: Counts, revision = REVISION) {
  return { transportVersion: 1, descriptorSchemaVersion: 3, revision, defaults: { image: null, video: null, motion: null }, counts };
}

function summary(id: string, kind: ModelCatalogKind, sortOrder: number, badge: string | null = null): ModelCatalogSummary {
  return { id, kind, displayName: id, description: `${id} description`, badge, recommended: false, sortOrder };
}

const CATALOG = [
  summary('image-a', 'image', 0),
  summary('image-b', 'image', 1, 'New'),
  summary('video-a', 'video', 0, 'New'),
  summary('motion-a', 'motion', 0),
];
const COUNTS: Counts = { image: 2, video: 1, motion: 1 };

/** What the creator's session leaves on the phone (`ModelCatalogSession.flush`). */
function creatorCopy(models: ModelCatalogSummary[], counts: Counts = COUNTS, revision = REVISION) {
  return JSON.stringify({
    current: current(counts, revision),
    etag: '"stored"',
    descriptorVersion: 2,
    entries: [],
    page: { transportVersion: 1, revision, models, nextCursor: null },
  });
}

function phone(copy: string | null) {
  return { getItem: vi.fn(async () => copy), setItem: vi.fn(async () => undefined) };
}

/** The catalog routes: `/current` answers 304 to the stored ETag while the revision is unchanged. */
function server({ revision = REVISION, counts = COUNTS, models = CATALOG }: { revision?: string; counts?: Counts; models?: ModelCatalogSummary[] } = {}) {
  return vi.fn<CatalogTransport>(async (path, etag) => {
    if (path.includes('/current?')) {
      if (etag === '"stored"' && revision === REVISION) return { body: null, etag: '"stored"', notModified: true };
      return { body: current(counts, revision), etag: '"fresh"', notModified: false };
    }
    if (path.includes('/models?')) {
      const kind = new URLSearchParams(path.slice(path.indexOf('?') + 1)).get('kind');
      return {
        body: { transportVersion: 1, revision, models: models.filter((model) => !kind || model.kind === kind), nextCursor: null },
        etag: null,
        notModified: false,
      };
    }
    throw new Error(`The rail asked for ${path}`);
  });
}

const pageKinds = (request: ReturnType<typeof server>) => request.mock.calls
  .map(([path]) => path)
  .filter((path) => path.includes('/models?'))
  .map((path) => new URLSearchParams(path.slice(path.indexOf('?') + 1)).get('kind'));

const ids = (reader: HomeRailModelsReader) => reader.getSnapshot().summaries.map((model) => model.id).sort();

describe("the rail's models reader", () => {
  it('draws the catalog the creator stored and only asks whether it changed', async () => {
    const request = server();
    const storage = phone(creatorCopy(CATALOG));
    const reader = new HomeRailModelsReader(request, storage);
    expect(reader.getSnapshot()).toEqual({ status: 'loading', summaries: [] });

    await reader.start();

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toContain('/api/model-catalog/v1/current?platform=mobile');
    expect(request.mock.calls[0][1]).toBe('"stored"');
    expect(reader.getSnapshot().status).toBe('ready');
    expect(ids(reader)).toEqual(['image-a', 'image-b', 'motion-a', 'video-a']);
    expect(storage.getItem).toHaveBeenCalledWith(STORAGE_KEY);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('reads only the kinds the stored copy is short of, and never writes the creator’s copy', async () => {
    const request = server();
    const storage = phone(creatorCopy(CATALOG.filter((model) => model.kind === 'image')));
    const reader = new HomeRailModelsReader(request, storage);

    await reader.start();

    expect(pageKinds(request).sort()).toEqual(['motion', 'video']);
    expect(ids(reader)).toEqual(['image-a', 'image-b', 'motion-a', 'video-a']);
    expect(reader.getSnapshot().status).toBe('ready');
    await Promise.resolve();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('reads a new revision whole, skipping a kind with no models', async () => {
    const request = server({ revision: 'rev-2', counts: { image: 2, video: 1, motion: 0 }, models: CATALOG.filter((model) => model.kind !== 'motion') });
    const reader = new HomeRailModelsReader(request, phone(creatorCopy(CATALOG)));

    await reader.start();

    expect(pageKinds(request).sort()).toEqual(['image', 'video']);
    expect(ids(reader)).toEqual(['image-a', 'image-b', 'video-a']);
  });

  it('reads the whole catalog on a phone whose creator never opened', async () => {
    const request = server();
    const reader = new HomeRailModelsReader(request, phone(null));

    await reader.start();

    expect(pageKinds(request).sort()).toEqual(['image', 'motion', 'video']);
    expect(ids(reader)).toEqual(['image-a', 'image-b', 'motion-a', 'video-a']);
  });

  it('stops paging a kind the server says has no more, whatever its count says', async () => {
    const request = server({ counts: { image: 5, video: 1, motion: 1 } });
    const reader = new HomeRailModelsReader(request, phone(null));

    await reader.start();

    expect(pageKinds(request).sort()).toEqual(['image', 'motion', 'video']);
    expect(reader.getSnapshot().status).toBe('ready');
  });

  it('keeps the stored copy offline, says unavailable with none, and reads again on a retry', async () => {
    const offline = vi.fn<CatalogTransport>(async () => {
      throw new Error('Network request failed');
    });
    const withCopy = new HomeRailModelsReader(offline, phone(creatorCopy(CATALOG)));
    await withCopy.start();
    expect(withCopy.getSnapshot().status).toBe('ready');
    expect(ids(withCopy)).toHaveLength(4);
    // Offline, nothing is paged after the revision could not be read.
    expect(offline).toHaveBeenCalledTimes(1);

    let online = false;
    const request = server();
    const flaky = vi.fn<CatalogTransport>(async (path, etag) => {
      if (!online) throw new Error('Network request failed');
      return request(path, etag);
    });
    const empty = new HomeRailModelsReader(flaky, phone(null));
    await empty.start();
    expect(empty.getSnapshot()).toEqual({ status: 'unavailable', summaries: [] });

    online = true;
    await empty.retry();
    expect(empty.getSnapshot().status).toBe('ready');
    expect(ids(empty)).toHaveLength(4);
  });

  // #1025's review, finding 6: a read that failed part-way (one kind's page)
  // left what loaded as the catalog for the app's life.
  it('reads on where a read failed when the rail is shown again, spaced, drawing what loaded meanwhile', async () => {
    let videoFails = true;
    const request = server();
    const flaky = vi.fn<CatalogTransport>(async (path, etag) => {
      if (videoFails && path.includes('kind=video')) throw new Error('Network request failed');
      return request(path, etag);
    });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      const reader = new HomeRailModelsReader(flaky, phone(null));
      await reader.start();
      expect(ids(reader)).toEqual(['image-a', 'image-b', 'motion-a']);
      expect(reader.getSnapshot().status).toBe('ready');

      // Shown again at once: nothing is asked inside the spacing.
      videoFails = false;
      const asked = flaky.mock.calls.length;
      await reader.heal();
      expect(flaky.mock.calls.length).toBe(asked);

      clock.mockReturnValue(1_030_000);
      await reader.heal();
      expect(ids(reader)).toEqual(['image-a', 'image-b', 'motion-a', 'video-a']);
      expect(pageKinds(flaky).slice(-1)).toEqual(['video']);

      // Whole now: being shown again later asks nothing.
      clock.mockReturnValue(1_120_000);
      const whole = flaky.mock.calls.length;
      await reader.heal();
      expect(flaky.mock.calls.length).toBe(whole);
    } finally {
      clock.mockRestore();
    }
  });

  it('reads on from nothing, and asks nothing on a heal while a read is going', async () => {
    let online = false;
    const request = server();
    const flaky = vi.fn<CatalogTransport>(async (path, etag) => {
      if (!online) throw new Error('Network request failed');
      return request(path, etag);
    });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(2_000_000);
    try {
      const reader = new HomeRailModelsReader(flaky, phone(null));
      const starting = reader.start();
      await reader.heal();
      await starting;
      expect(flaky).toHaveBeenCalledTimes(1);
      expect(reader.getSnapshot()).toEqual({ status: 'unavailable', summaries: [] });

      online = true;
      clock.mockReturnValue(2_030_000);
      await reader.heal();
      expect(reader.getSnapshot().status).toBe('ready');
      expect(ids(reader)).toHaveLength(4);
    } finally {
      clock.mockRestore();
    }
  });

  it('is told to read on when Home is shown again or the app comes back, and only then', async () => {
    const api = { fetchModelCatalogCurrent: vi.fn(), fetchModelCatalogPage: vi.fn() };
    const reader = homeRailModelsReaderFor(api);
    const start = vi.spyOn(reader, 'start').mockResolvedValue(undefined);
    const heal = vi.spyOn(reader, 'heal').mockResolvedValue(undefined);
    const comeBack = (to: boolean) => {
      for (const listener of foreground.listeners) listener(to);
    };
    function Rail({ focused }: { focused: boolean }) {
      useHomeRailModels(api, focused);
      return null;
    }

    let tree!: renderer.ReactTestRenderer;
    await renderer.act(async () => {
      tree = renderer.create(React.createElement(Rail, { focused: false }));
    });
    expect(start).toHaveBeenCalledTimes(1);
    comeBack(true);
    expect(heal).not.toHaveBeenCalled();

    await renderer.act(async () => {
      tree.update(React.createElement(Rail, { focused: true }));
    });
    expect(heal).toHaveBeenCalledTimes(1);
    comeBack(false);
    comeBack(true);
    expect(heal).toHaveBeenCalledTimes(2);

    await renderer.act(async () => {
      tree.update(React.createElement(Rail, { focused: false }));
    });
    comeBack(true);
    expect(heal).toHaveBeenCalledTimes(2);
    expect(start).toHaveBeenCalledTimes(1);
    await renderer.act(async () => {
      tree.unmount();
    });
    expect(foreground.listeners.size).toBe(0);
  });

  it('starts once however often a rail mounts, and tells its readers when it changes', async () => {
    const request = server();
    const reader = new HomeRailModelsReader(request, phone(creatorCopy(CATALOG)));
    const listener = vi.fn();
    const unsubscribe = reader.subscribe(listener);

    await Promise.all([reader.start(), reader.start()]);
    await reader.start();

    expect(request).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });

  it('is made for an api client on first use, once, and asks nothing until a rail starts it', () => {
    const api = {
      fetchModelCatalogCurrent: vi.fn(),
      fetchModelCatalogPage: vi.fn(),
    };
    const reader = homeRailModelsReaderFor(api);

    expect(homeRailModelsReaderFor(api)).toBe(reader);
    expect(homeRailModelsReaderFor({ ...api })).not.toBe(reader);
    expect(api.fetchModelCatalogCurrent).not.toHaveBeenCalled();
    expect(api.fetchModelCatalogPage).not.toHaveBeenCalled();
    expect(asyncStorage.getItem).not.toHaveBeenCalled();
  });
});
