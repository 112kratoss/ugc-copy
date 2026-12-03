import type { InfiniteData, QueryClient } from '@tanstack/react-query';

import type { MagicbookletApiClient } from '@/lib/api-client';
import {
  buildCreationMadeWithRow,
  buildOptimisticOwnerPostListItem,
  buildPublishGenerationPostPayload,
  getCreationPostTitleSuggestion,
  upsertOptimisticOwnerPostInfiniteData,
  validatePostComposerDraft,
  willAttachGenerationReferences,
  withCreationRecipeDefaults,
  type PostComposerDraft,
  type PostComposerValidationOptions,
  type PostComposerValidationResult,
} from '@/lib/post-new-view-model';
import { truncateInfiniteDataToFirstPage } from '@/lib/profile-media-query';
import { adjustProfileStats, invalidateProfileStats } from '@/lib/profile-stats';
import { refreshShowcaseFeedTimelines } from '@/lib/showcase-feed-lane-refresh';
import type { GenerationListItem, OwnerPostsResponse } from '@/lib/types';

/**
 * A creation's post: what its draft starts as, how it is sent and what a publish moves in the
 * caches. Lifted out of the composer (`app/post/new.tsx`) so anything else that publishes a
 * creation holds the composer's own draft and sends it the composer's own way (the creator's
 * publish card on wide windows, W5 of the large-screen plan). One publish path:
 * `__tests__/creation-publish.test.ts` fails if the composer grows a second copy.
 */

/**
 * Where a post of a creation starts: the creation as media, made with Magic Booklet and its model,
 * a title suggested for the recipe it starts on, and (for a new post) a free recipe with the exact
 * prompt in it (owner, 2026-11-03). A draft that already holds this creation is returned as it is.
 * `keepsRecipe` is an edit's: a saved post's recipe is the post's own, never the defaults.
 */
export function startCreationDraft(
  current: PostComposerDraft,
  creation: GenerationListItem,
  options: { keepsRecipe?: boolean } = {},
): PostComposerDraft {
  if (current.selectedGenerationId === creation.id) return current;
  const category = creation.category === 'video' || creation.category === 'motion' || creation.category === 'ugc-ad'
    ? 'video'
    : 'image';
  const withRecipe = options.keepsRecipe ? current : withCreationRecipeDefaults(current, creation);
  return {
    ...withRecipe,
    mode: 'creation',
    proofMode: 'media',
    selectedGenerationId: creation.id,
    title: current.title || getCreationPostTitleSuggestion(creation, withRecipe.resource.accessMode).title,
    contentText: '',
    sourceTool: 'Magic Booklet',
    sourceToolSlug: 'magicbooklet',
    madeWithRows: [buildCreationMadeWithRow(creation.model)],
    category,
  };
}

/**
 * Whether a draft can be sent, and the words for what stops it: the composer's checks, with the
 * creation's saved inputs counted as recipe items where a publish copies them in, and a creation's
 * post held until its creation is read (`skipCreationRead` for an edit, whose post has it already).
 */
export function validateDraftForPublish(
  draft: PostComposerDraft,
  creation: GenerationListItem | null,
  skipCreationRead = false,
  options: PostComposerValidationOptions = {},
): PostComposerValidationResult {
  const result = validatePostComposerDraft(draft, {
    ...options,
    // A publish or an edit's save copies the creation's saved inputs into its recipe.
    includesCreationReferences: willAttachGenerationReferences(creation, draft),
  });
  if (!result.valid) return result;
  if (draft.mode === 'creation' && !creation && !skipCreationRead) {
    return { valid: false, message: 'Choose a finished creation before publishing.' };
  }
  return result;
}

/**
 * Publishes a creation as the draft says, through `/api/showcase/publish`. The server holds one
 * post per creation (`posts.generation_id` is unique), so a repeat writes over that post; the
 * idempotency key and its refusals are `POST /api/posts`'s, the upload and text branch's.
 */
export function publishCreationDraft(
  api: Pick<MagicbookletApiClient, 'publishGeneration'>,
  creation: GenerationListItem,
  draft: PostComposerDraft,
) {
  return api.publishGeneration(buildPublishGenerationPostPayload(creation, draft));
}

/** What a post just made changes on screen before any read comes back. */
export function applyNewPostToCaches(
  queryClient: QueryClient,
  userId: string | null | undefined,
  postId: string | null | undefined,
  draft: PostComposerDraft,
) {
  // The header's Posts count moves now; the profile refetch confirms it.
  adjustProfileStats(queryClient, userId, { posts: 1 });
  const optimisticPost = buildOptimisticOwnerPostListItem(postId, draft);
  if (optimisticPost) {
    queryClient.setQueryData<InfiniteData<OwnerPostsResponse>>(
      ['profile-owner-posts', userId],
      (current) => upsertOptimisticOwnerPostInfiniteData(current, optimisticPost)
    );
  }
  // Your Sales keeps the list it read, so a post made with a recipe, a new
  // listing, was missing from it; an edit refreshes it with the screens it
  // returns to.
  void queryClient.invalidateQueries({ queryKey: ['seller-dashboard-posts', userId] });
}

/** The reads a new or saved post makes stale. */
export async function invalidatePostCaches(queryClient: QueryClient, userId: string | null | undefined) {
  // Collapse the paginated profile caches first — invalidating them while several pages are
  // loaded would refetch every one of those pages.
  queryClient.setQueryData(['profile-generations', userId], truncateInfiniteDataToFirstPage);
  queryClient.setQueryData(['profile-owner-posts', userId], truncateInfiniteDataToFirstPage);

  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['post-new-generations', userId] }),
    queryClient.invalidateQueries({ queryKey: ['profile-generations', userId] }),
    queryClient.invalidateQueries({ queryKey: ['profile-owner-posts', userId] }),
    // The header's post count and the seller total ride on the profile.
    invalidateProfileStats(queryClient, userId),
    queryClient.invalidateQueries({ queryKey: ['generations', userId] }),
    // Only the Recent timeline is read again, where the new post belongs at
    // the top. Reading a ranked lane again re-ranked every loaded page of Home
    // and Explore behind the composer (`showcase-feed-lane-refresh.ts`).
    refreshShowcaseFeedTimelines(queryClient),
    // Home's shelf asks a member who has never posted to post; after a first
    // post it offers the next thing instead.
    queryClient.invalidateQueries({ queryKey: ['home-shelf'] }),
  ]);
}
