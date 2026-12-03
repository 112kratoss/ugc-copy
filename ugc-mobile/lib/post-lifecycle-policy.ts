/**
 * Which owner actions on a post deserve a confirmation step, and what it says.
 *
 * A copy of the web app's `src/lib/post-lifecycle-policy.ts`, kept in step by
 * hand: the two apps share no package, and the answer must be the same on
 * both so a creator meets the same friction wherever they manage a post.
 * Return `null` for "just do it".
 */

export type PostLifecycleVisibility = 'public' | 'unlisted' | 'private';

export type PostLifecycleAction =
  | { type: 'visibility'; next: PostLifecycleVisibility }
  | { type: 'archive' }
  | { type: 'restore' }
  | { type: 'delete' };

export interface PostLifecycleSubject {
  visibility: PostLifecycleVisibility;
  archivedAt: string | null;
  bundle: {
    accessMode: 'free' | 'paid';
    status: 'draft' | 'published';
    /** Completed paid orders. A sold bundle is frozen server-side. */
    salesCount: number;
    /** Free unlocks; a surface that does not send it counts none. */
    freeUnlockCount?: number;
  } | null;
}

/**
 * Whether anyone holds an unlock of the recipe. Free unlocks stopped counting
 * as sales on 2026-10-17, but their owners keep them all the same and the
 * server asks again before deleting a post that has one.
 */
function hasUnlocks(bundle: NonNullable<PostLifecycleSubject['bundle']>): boolean {
  return bundle.salesCount + (bundle.freeUnlockCount ?? 0) > 0;
}

export interface PostLifecycleConfirmation {
  title: string;
  message: string;
  confirmLabel: string;
  /** `danger` styles the confirm button as destructive. */
  tone?: 'default' | 'danger';
}

export function getPostLifecycleConfirmation(
  action: PostLifecycleAction,
  post: PostLifecycleSubject,
): PostLifecycleConfirmation | null {
  switch (action.type) {
    case 'archive':
      return {
        title: 'Archive this post?',
        message: 'It will disappear from public surfaces until you restore it.',
        confirmLabel: 'Archive',
      };

    case 'restore':
      return null;

    case 'delete':
      return {
        title: 'Delete this post permanently?',
        message: post.bundle && hasUnlocks(post.bundle)
          ? 'People have bought its recipe. Archive keeps it resolvable for them; you will be asked again before a forced delete.'
          : 'This cannot be undone.',
        confirmLabel: 'Delete',
        tone: 'danger',
      };

    case 'visibility': {
      // The one visibility change with a cost worth a pause is taking a post
      // with a listed recipe off public: the recipe leaves the marketplace
      // for as long as the post is not public. It comes back on its own when
      // the post does, so the cost is the time away, not the listing itself.
      // Every other transition is reversible in place or fails loudly (going
      // public runs the quality gate), so it stays one click.
      const leavingPublic = post.visibility === 'public' && action.next !== 'public';
      if (!leavingPublic || post.bundle?.status !== 'published') {
        return null;
      }
      const recipeLeaves = `Its recipe comes off the marketplace until the post is public again${
        hasUnlocks(post.bundle) ? '; buyers keep their unlock' : ''
      }.`;
      if (action.next === 'unlisted') {
        // Shared by link ("Anyone with the link", owner 2026-12-02). A paid recipe
        // guards the prompt only while it is live, so while it is not, the post
        // has no Remix for anyone but its creator (the server's `remix-access.ts`).
        return {
          title: 'Share this post by link only?',
          message: post.bundle.accessMode === 'paid'
            ? `${recipeLeaves} People with the link can view the post, but not remix it, while its paid recipe is off.`
            : recipeLeaves,
          confirmLabel: 'Share by link only',
        };
      }
      return {
        title: 'Make this post private?',
        message: recipeLeaves,
        confirmLabel: 'Make private',
      };
    }
  }
}
