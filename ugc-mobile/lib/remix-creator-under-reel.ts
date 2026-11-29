/** The root stack, as far as finding the screen under a reel goes. */
export type RemixStackState = {
  routes: readonly { key: string; name: string; params?: object }[];
};

/** The creator route (`app/create/[tool].tsx`) and the post route a shared link resolves through. */
const CREATOR_ROUTE = 'create/[tool]';
const POST_ROUTE = 'post/[id]';

function firstParam(value: unknown): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first.trim() ? first.trim() : null;
}

/**
 * Whether the screen under this reel is a creator already remixing the post it shows.
 *
 * The remix row opens its source post from the creator (`RemixSourceRow`), and the
 * reel that post opens in offers Remix. Pushed again, that tap stacked a second creator
 * on the first, both on the same saved remix draft (`remixDraftScope`), so whichever
 * saved last won and Back reached the first with a draft gone stale (review of #973,
 * reproduced on the iPhone simulator 2026-11-29). So Remix there goes back to the
 * creator, as Back does. A post route left in between is passed over; a creator for
 * another post, or for another creation of it, is not this remix.
 */
export function remixCreatorUnderReel(
  state: RemixStackState | undefined,
  reelKey: string,
  post: { postId: string | null | undefined; generationId: string | null | undefined },
): boolean {
  const postId = post.postId?.trim();
  if (!state || !postId) return false;
  let below = state.routes.findIndex((route) => route.key === reelKey) - 1;
  while (below >= 0 && state.routes[below].name === POST_ROUTE) below -= 1;
  const route = below >= 0 ? state.routes[below] : null;
  if (!route || route.name !== CREATOR_ROUTE) return false;
  const params = (route.params ?? {}) as Record<string, unknown>;
  if (firstParam(params.remixPost) !== postId) return false;
  const creatorGeneration = firstParam(params.remix);
  const generationId = post.generationId?.trim();
  return !creatorGeneration || !generationId || creatorGeneration === generationId;
}
