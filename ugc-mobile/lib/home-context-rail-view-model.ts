import type { ModelCatalogSummary } from './model-catalog/protocol';
import { selectRenderingCreations } from './profile-media-query';
import { generationToProfileMediaCard, type ProfileMediaCard } from './profile-view-model';
import type { GenerationListItem } from './types';
import { hasNewBadge, inCatalogOrder, selectWhatsNewModels, WHATS_NEW_LIMIT } from './whats-new-models';

/**
 * What Home's context rail says (W2 of the foldables and tablets plan): the
 * web's rail beside its feed (`src/app/home/page.tsx`), read from what the app
 * already loads. The workspace block is Profile's Creations library (the same
 * query and cache, `lib/profile-media-query.ts`); the models block is the
 * creators' model catalog as the phone stored it (`lib/home-rail-models.ts`).
 * Every block has a loading and an error state, and one with nothing to say is
 * not drawn: a rail with no block is not drawn either, and Home's column is
 * then centred as in one pane (`homeColumnPlace` in `lib/readable-column.ts`).
 */

/** Runs listed by name, as Home's renders line counts them; the rest are counted. */
export const HOME_RAIL_RUNNING_LIMIT = 3;
/** Two rows of three tiles: the newest of Profile's grid, which the block opens onto. */
export const HOME_RAIL_RECENT_LIMIT = 6;

export type HomeRailWorkspace =
  | { state: 'none' }
  | { state: 'loading' }
  | { state: 'error' }
  | { state: 'empty' }
  | {
    state: 'ready';
    /** Profile's Rendering strip, in the library's order: queued and running, never archived. */
    running: GenerationListItem[];
    /** Runs past `HOME_RAIL_RUNNING_LIMIT`, which the block counts and Profile lists. */
    moreRunning: number;
    /** The first tiles of Profile's Active grid, as the grid draws them. */
    recent: ProfileMediaCard[];
  };

/**
 * The workspace block, from Profile's Creations library. `ownerId` is the
 * signed-in account's: a visitor, a guest included, has no library here. Until
 * the first page answers the block waits on bones, and a first page that failed
 * offers a retry; an answer already on screen stays when a refresh fails.
 */
export function homeRailWorkspace({
  ownerId,
  items,
  isError,
}: {
  ownerId: string | null | undefined;
  items: GenerationListItem[] | undefined;
  isError: boolean;
}): HomeRailWorkspace {
  if (!ownerId) return { state: 'none' };
  if (!items) return { state: isError ? 'error' : 'loading' };

  const running = selectRenderingCreations(items);
  // The grid's own rule (`profile-dashboard.tsx`): a card the grid would draw,
  // in the Active scope. Read until six, not over the whole library.
  const recent: ProfileMediaCard[] = [];
  for (const item of items) {
    if (recent.length >= HOME_RAIL_RECENT_LIMIT) break;
    if (item.archived_at) continue;
    const card = generationToProfileMediaCard(item);
    if (card.isGridReady && !card.isArchived) recent.push(card);
  }

  if (running.length === 0 && recent.length === 0) return { state: 'empty' };
  return {
    state: 'ready',
    running: running.slice(0, HOME_RAIL_RUNNING_LIMIT),
    moreRunning: Math.max(0, running.length - HOME_RAIL_RUNNING_LIMIT),
    recent,
  };
}

export type HomeRailModelsHeading = 'What’s new' | 'Models';

export type HomeRailModels =
  | { state: 'loading' }
  | { state: 'error' }
  | { state: 'empty' }
  | { state: 'ready'; heading: HomeRailModelsHeading; models: ModelCatalogSummary[] };

export type HomeRailCatalogStatus = 'loading' | 'ready' | 'unavailable';

/**
 * The models block: the web's What's new selection (`selectWhatsNewModels`,
 * held to the web by `contracts/whats-new-models-v1.json`) over the catalog the
 * phone holds. The web's card says "What's new" over its fallback too; here a
 * catalog with no New badge is headed "Models", since nothing in it is news.
 * What the phone stored is drawn while the catalog is asked again.
 */
export function homeRailModels({
  status,
  summaries,
}: {
  status: HomeRailCatalogStatus;
  summaries: readonly ModelCatalogSummary[];
}): HomeRailModels {
  if (summaries.length === 0) {
    if (status === 'loading') return { state: 'loading' };
    if (status === 'unavailable') return { state: 'error' };
    return { state: 'empty' };
  }
  return {
    state: 'ready',
    heading: summaries.some(hasNewBadge) ? 'What’s new' : 'Models',
    models: selectWhatsNewModels(inCatalogOrder(summaries), WHATS_NEW_LIMIT),
  };
}

/** The creator of the model's kind with the model chosen: search's model row opens the same. */
export function homeRailModelHref(model: Pick<ModelCatalogSummary, 'id' | 'kind'>): string {
  return `/create/${model.kind}?model=${encodeURIComponent(model.id)}`;
}

export type HomeRailBlock = 'sign-up' | 'workspace' | 'models';

/**
 * The rail's blocks in reading order: the sign-up ask (a visitor's, which Home's
 * top bar carries in one pane), the workspace, then the models. A block that is
 * loading or failed is drawn, so the rail holds its place while it waits; one
 * with nothing to say is left out. No block: no rail.
 */
export function homeRailBlocks({
  signUp,
  workspace,
  models,
}: {
  signUp: boolean;
  workspace: HomeRailWorkspace;
  models: HomeRailModels;
}): HomeRailBlock[] {
  const blocks: HomeRailBlock[] = [];
  if (signUp) blocks.push('sign-up');
  if (workspace.state !== 'none' && workspace.state !== 'empty') blocks.push('workspace');
  if (models.state !== 'empty') blocks.push('models');
  return blocks;
}
