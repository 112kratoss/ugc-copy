/** The root stack, as far as finding a creator under a reel goes. */
export type RemixStackState = {
  key: string;
  routes: readonly { key: string; name: string; params?: object }[];
};

/** A creator already remixing the reel's post, and how many screens stand on it, the reel included. */
export type RemixCreatorBelow = { key: string; depth: number };

/** A stack action addressed to one route of one stack (React Navigation's `source` and `target`). */
export type RemixStackPop = { type: 'POP'; payload: { count: number }; source: string; target: string };

/** The creator route (`app/create/[tool].tsx`). */
const CREATOR_ROUTE = 'create/[tool]';

function firstParam(value: unknown): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first.trim() ? first.trim() : null;
}

/**
 * The creator already remixing the post this reel shows, anywhere under the reel.
 *
 * The remix row opens its source post from the creator (`RemixSourceRow`), and the
 * reel that post opens in offers Remix. Pushed again, that tap stacked a second creator
 * on the first, both on the same saved remix draft (`remixDraftScope`), so whichever
 * saved last won and Back reached the first with a draft gone stale (review of #973,
 * reproduced on the iPhone simulator 2026-11-29). The same post can be reached again
 * through other screens on the way (its creator's profile, its remixes, a search), so
 * the whole stack under the reel is searched, nearest first. A creator for another
 * post, or for another creation of it, is not this remix.
 */
export function remixCreatorBelowReel(
  state: RemixStackState | undefined,
  reelKey: string,
  post: { postId: string | null | undefined; generationId: string | null | undefined },
): RemixCreatorBelow | null {
  const postId = post.postId?.trim();
  if (!state || !postId) return null;
  const reelIndex = state.routes.findIndex((route) => route.key === reelKey);
  const generationId = post.generationId?.trim();
  for (let index = reelIndex - 1; index >= 0; index -= 1) {
    const route = state.routes[index];
    if (route.name !== CREATOR_ROUTE) continue;
    const params = (route.params ?? {}) as Record<string, unknown>;
    if (firstParam(params.remixPost) !== postId) continue;
    const creatorGeneration = firstParam(params.remix);
    if (creatorGeneration && generationId && creatorGeneration !== generationId) continue;
    return { key: route.key, depth: reelIndex - index };
  }
  return null;
}

/**
 * Back to that creator: every screen standing on it goes, the reel included, counted
 * from the reel's own route so a screen pushed meanwhile is not the one counted from
 * (StackRouter's POP with a `source`, as `lib/reel-leave.ts` sends it).
 */
export function popToRemixCreator(state: RemixStackState, reelKey: string, creator: RemixCreatorBelow): RemixStackPop {
  return { type: 'POP', payload: { count: creator.depth }, source: reelKey, target: state.key };
}

/**
 * Takes that creator out of the stack, leaving the screens above it. For a creator that
 * could not read its source before the reel's unlock (a paid recipe, opened by a link):
 * a new creator reads it now in its place (review of #973).
 */
export function removeRemixCreator(state: RemixStackState, creator: RemixCreatorBelow): RemixStackPop {
  return { type: 'POP', payload: { count: 1 }, source: creator.key, target: state.key };
}
