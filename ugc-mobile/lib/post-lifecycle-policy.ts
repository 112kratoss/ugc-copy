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
      // A visibility change worth a pause is one that takes a recipe on offer
      // off somewhere it sells from. Off public, it leaves the marketplace for
      // as long as the post is not public, and comes back on its own when the
      // post does: the cost is the time away. To private from a post shared by
      // link, nobody new can unlock it and the link stops working. Every other
      // transition is reversible in place or fails loudly (going public runs
      // the quality gate), so it stays one click.
      if (post.bundle?.status !== 'published' || action.next === post.visibility) {
        return null;
      }
      const buyersKeep = hasUnlocks(post.bundle) ? '; buyers keep their unlock' : '';
      const recipeLeaves = `Its recipe comes off the marketplace until the post is public again${buyersKeep}.`;
      if (post.visibility === 'public' && action.next === 'unlisted') {
        // Shared by link ("Anyone with the link", owner 2026-12-02). Its recipe
        // stays on offer from the link (decision D5, 2026-12-04), in no list.
        return {
          title: 'Share this post by link only?',
          message: `${recipeLeaves} People with the link can still unlock it.`,
          confirmLabel: 'Share by link only',
        };
      }
      if (post.visibility === 'public' && action.next === 'private') {
        return {
          title: 'Make this post private?',
          message: recipeLeaves,
          confirmLabel: 'Make private',
        };
      }
      if (post.visibility === 'unlisted' && action.next === 'private') {
        return {
          title: 'Make this post private?',
          message: `Its link stops working, and its recipe cannot be unlocked until you share the post again${buyersKeep}.`,
          confirmLabel: 'Make private',
        };
      }
      return null;
    }
  }
}
