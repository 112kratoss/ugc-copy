import { describe, expect, it } from 'vitest';

import {
  HOME_RAIL_RECENT_LIMIT,
  HOME_RAIL_RUNNING_LIMIT,
  homeRailBlocks,
  homeRailModelHref,
  homeRailModels,
  homeRailWorkspace,
  type HomeRailModels,
  type HomeRailWorkspace,
} from '../lib/home-context-rail-view-model';
import type { ModelCatalogSummary } from '../lib/model-catalog/protocol';
import { generationToProfileMediaCard } from '../lib/profile-view-model';
import type { GenerationListItem } from '../lib/types';

function run(id: string, overrides: Partial<GenerationListItem> = {}): GenerationListItem {
  return {
    id,
    output_url: null,
    status: 'processing',
    created_at: '2026-12-03T10:00:00Z',
    model: 'kling-3.0-video',
    category: 'video',
    ...overrides,
  };
}

function made(id: string, overrides: Partial<GenerationListItem> = {}): GenerationListItem {
  return run(id, {
    status: 'succeeded',
    category: 'image',
    model: 'nano-banana-pro',
    output_url: `https://example.test/${id}.png`,
    completed_at: '2026-12-03T10:02:00Z',
    ...overrides,
  });
}

function summary(id: string, kind: ModelCatalogSummary['kind'], sortOrder: number, badge: string | null = null): ModelCatalogSummary {
  return { id, kind, displayName: id, description: `${id} description`, badge, recommended: false, sortOrder };
}

describe("the rail's workspace block", () => {
  it('is not drawn for a visitor with no library: no account and no guest', () => {
    expect(homeRailWorkspace({ ownerId: undefined, items: undefined, isError: false })).toEqual({ state: 'none' });
  });

  it('waits on bones until the library has an answer, and offers a retry when it has none', () => {
    expect(homeRailWorkspace({ ownerId: 'u1', items: undefined, isError: false })).toEqual({ state: 'loading' });
    expect(homeRailWorkspace({ ownerId: 'u1', items: undefined, isError: true })).toEqual({ state: 'error' });
  });

  it("lists the runs Profile's Rendering strip lists and the creations its grid starts with, in the library's order", () => {
    const items = [
      run('queued', { status: 'pending' }),
      made('newest'),
      run('working'),
      run('failed', { status: 'failed' }),
      made('archived', { archived_at: '2026-12-03T11:00:00Z' }),
      run('archived-run', { archived_at: '2026-12-03T11:00:00Z' }),
      made('second'),
      made('third'),
    ];

    const workspace = homeRailWorkspace({ ownerId: 'u1', items, isError: false });
    if (workspace.state !== 'ready') throw new Error(workspace.state);
    expect(workspace.running.map((item) => item.id)).toEqual(['queued', 'working']);
    expect(workspace.moreRunning).toBe(0);
    // A creation as Profile's grid draws it, failed and archived runs left out.
    expect(workspace.recent.map((card) => card.id)).toEqual(['newest', 'second', 'third'].map((id) => generationToProfileMediaCard(made(id)).id));
    expect(workspace.recent.every((card) => card.isGridReady && !card.isArchived)).toBe(true);
  });

  it('keeps a stale answer on screen when a refresh fails', () => {
    expect(homeRailWorkspace({ ownerId: 'u1', items: [made('a')], isError: true }).state).toBe('ready');
  });

  it(`shows ${HOME_RAIL_RUNNING_LIMIT} runs and counts the rest, and the newest ${HOME_RAIL_RECENT_LIMIT} creations`, () => {
    const items = [
      ...Array.from({ length: 5 }, (_, index) => run(`run-${index}`)),
      ...Array.from({ length: 9 }, (_, index) => made(`made-${index}`)),
    ];
    const workspace = homeRailWorkspace({ ownerId: 'u1', items, isError: false });
    if (workspace.state !== 'ready') throw new Error(workspace.state);
    expect(workspace.running.map((item) => item.id)).toEqual(['run-0', 'run-1', 'run-2']);
    expect(workspace.moreRunning).toBe(2);
    expect(workspace.recent).toHaveLength(6);
    expect(workspace.recent[0].id).toBe(generationToProfileMediaCard(made('made-0')).id);
  });

  it('has nothing to say for a library with no run going and nothing made', () => {
    expect(homeRailWorkspace({ ownerId: 'u1', items: [], isError: false })).toEqual({ state: 'empty' });
    expect(homeRailWorkspace({ ownerId: 'u1', items: [run('failed', { status: 'failed' })], isError: false })).toEqual({ state: 'empty' });
  });
});

describe("the rail's models block", () => {
  it("lists the web's What's new: New models, newest first in each kind, the kinds taking turns", () => {
    const summaries = [
      summary('image-old', 'image', 0),
      summary('video-new-1', 'video', 7, 'New'),
      summary('image-new', 'image', 9, ' new '),
      summary('video-new-2', 'video', 8, 'NEW'),
      summary('motion', 'motion', 1),
    ];
    expect(homeRailModels({ status: 'ready', summaries })).toEqual({
      state: 'ready',
      heading: 'What’s new',
      models: [summaries[3], summaries[2], summaries[1]],
    });
  });

  it("falls back to the catalog's head under Models when nothing is badged New, as the web's card does", () => {
    const summaries = [summary('v', 'video', 2), summary('i', 'image', 0), summary('m', 'motion', 1), summary('i2', 'image', 3), summary('v2', 'video', 4)];
    const models = homeRailModels({ status: 'ready', summaries });
    expect(models).toMatchObject({ state: 'ready', heading: 'Models' });
    if (models.state !== 'ready') throw new Error(models.state);
    expect(models.models.map((model) => model.id)).toEqual(['i', 'm', 'v', 'i2']);
  });

  it('draws what the phone stored while the catalog is asked again, bones before that, and a retry when it never came', () => {
    expect(homeRailModels({ status: 'loading', summaries: [summary('a', 'image', 0, 'New')] }).state).toBe('ready');
    expect(homeRailModels({ status: 'loading', summaries: [] })).toEqual({ state: 'loading' });
    expect(homeRailModels({ status: 'unavailable', summaries: [] })).toEqual({ state: 'error' });
    expect(homeRailModels({ status: 'ready', summaries: [] })).toEqual({ state: 'empty' });
  });

  it("opens the creator of the model's kind with the model chosen, as search's row does", () => {
    expect(homeRailModelHref(summary('seedance-2', 'video', 0))).toBe('/create/video?model=seedance-2');
    expect(homeRailModelHref(summary('kling-2.6/motion', 'motion', 0))).toBe('/create/motion?model=kling-2.6%2Fmotion');
  });
});

describe("the rail's blocks", () => {
  const ready: HomeRailWorkspace = { state: 'ready', running: [], moreRunning: 0, recent: [generationToProfileMediaCard(made('a'))] };
  const models: HomeRailModels = { state: 'ready', heading: 'What’s new', models: [summary('a', 'image', 0, 'New')] };

  it('reads sign-up, then the workspace, then the models, and leaves out a block with nothing to say', () => {
    expect(homeRailBlocks({ signUp: true, workspace: ready, models })).toEqual(['sign-up', 'workspace', 'models']);
    expect(homeRailBlocks({ signUp: false, workspace: ready, models })).toEqual(['workspace', 'models']);
    expect(homeRailBlocks({ signUp: true, workspace: { state: 'none' }, models })).toEqual(['sign-up', 'models']);
    expect(homeRailBlocks({ signUp: false, workspace: { state: 'empty' }, models: { state: 'empty' } })).toEqual([]);
  });

  it('draws a block that is loading or failed, so the rail holds its place while it waits', () => {
    expect(homeRailBlocks({ signUp: false, workspace: { state: 'loading' }, models: { state: 'loading' } })).toEqual(['workspace', 'models']);
    expect(homeRailBlocks({ signUp: false, workspace: { state: 'error' }, models: { state: 'error' } })).toEqual(['workspace', 'models']);
  });
});
