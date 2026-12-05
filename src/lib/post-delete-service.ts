import 'server-only';
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';

import type { SupabaseClient } from '@supabase/supabase-js';

import { readIsOwnOrLinkedAccountId } from '@/lib/account-identity';
import {
  BackendRateLimitError,
  POST_MUTATION_RATE_LIMIT,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import {
  getPostResourceKinds,
  normalizePostResourceAttachments,
  normalizePostResourceItems,
  normalizePostResourceSections,
  type PostResourceBundleResources,
} from '@/lib/post-resource-bundles';
import {
  isMissingPostResourceBundlesSchemaError,
  isMissingPostResourceItemsColumnError,
} from '@/lib/posts-server';
import {
  normalizeShowcaseSourceKind,
  type RawShowcaseSourceKind,
  type ShowcaseVisibility,
} from '@/lib/showcase';
import { invalidateShowcaseFeedCache } from '@/lib/showcase-feed-cache';
import {
  getCanonicalStoredMediaLocation,
  parseCanonicalStorageObjectPath,
} from '@/lib/storage-ownership';

import {
  POST_MEDIA_PATH_COLUMNS,
  removePostMediaObjects,
  type PostMediaPathColumn,
} from '@/lib/post-media-storage';
import { removeQueuedPostMediaPublicCopies } from '@/lib/post-media-public-copies';

export function getCanonicalPostShowcaseAssetPath(
  storagePath: string | null | undefined,
  postId: string,
  generationId: string | null,
): string | null {
  if (!storagePath) return null;
  const canonicalPath = parseCanonicalStorageObjectPath(storagePath, { minimumSegments: 3 });
  if (!canonicalPath) return null;
  if (canonicalPath.startsWith(`posts/${postId}/`) || canonicalPath.startsWith(`private-posts/${postId}/`)) return canonicalPath;
  return generationId && canonicalPath.startsWith(`showcase/${generationId}/`)
    ? canonicalPath
    : null;
}

/**
 * What a creation post's media rows name in the creation's public folder: the
 * copy, and the preview, display, rendition and teaser the sweeps built from
 * it. The delete cascades to the rows, so they are read before it. A failed
 * read leaves them to the revocation queue, which the posts trigger fills in
 * the delete's own statement. Of the creation's private folder (a creation
 * marked NSFW) only what the sweeps built: a failed read leaves those in the
 * private bucket, named by nothing, where no read is authorized.
 */
async function loadCreationMediaPaths(
  adminSupabase: SupabaseClient,
  postId: string,
  creationId: string,
): Promise<string[]> {
  const { data, error } = await adminSupabase
    .from('post_media')
    .select(POST_MEDIA_PATH_COLUMNS.join(', '))
    .eq('post_id', postId);

  if (error) {
    logBackendWarning('failed_to_load_post_media_before_post_delete', { error });
    return [];
  }

  const paths: string[] = [];
  for (const row of (data ?? []) as unknown as Array<Record<PostMediaPathColumn, string | null>>) {
    for (const column of POST_MEDIA_PATH_COLUMNS) {
      const canonicalPath = row[column]
        ? parseCanonicalStorageObjectPath(row[column], { minimumSegments: 3 })
        : null;
      if (canonicalPath?.startsWith(`showcase/${creationId}/`)) paths.push(canonicalPath);
      // A creation marked NSFW has its copy in the private bucket, and the
      // sweeps build its preview, display, rendition and teaser beside it
      // there. This row alone names those, and neither queue takes them
      // (`posts_queue_deleted_post_media` reads `showcase/` paths,
      // `post_media_private_cleanup` the post's own folder), so they go here.
      // The copy itself is not taken: the posts trigger queues the one the
      // post's `showcase_asset_path` names, and that job keeps a copy a
      // republish of the creation names again.
      else if (column !== 'storage_path' && canonicalPath?.startsWith(`private-posts/${creationId}/`)) {
        paths.push(canonicalPath);
      }
    }
  }
  return paths;
}

type DeletablePostRow = {
  id: string;
  user_id: string;
  generation_id: string | null;
  /** The creation whose delete unlinked the post; the database writes it. */
  deleted_generation_id: string | null;
  visibility: ShowcaseVisibility;
  title: string | null;
  source_kind: RawShowcaseSourceKind;
  showcase_asset_path: string | null;
  /** A creation post's private original, which its creation's delete kept for it. */
  output_url?: string | null;
};

/** The buckets a creation's original is written to. */
const GENERATED_MEDIA_BUCKETS = ['generated_images', 'generated_videos', 'generated_audio'] as const;

/**
 * Deleting a creation that has a post keeps the creation's private original
 * for the post (`posts.output_url`): a private post plays it, and making the
 * post private again serves it (generation-delete-service). Once that post is
 * deleted too, nothing names the original. It goes now, unless:
 * - the creation still exists (its own delete decides),
 * - the path is outside the generated buckets or the folders of the owner and
 *   the guests linked to them, or the link cannot be read,
 * - another creation or post names it, or that cannot be read.
 * A failed removal is logged; the post is deleted either way.
 */
async function removeDeletedCreationOriginal(
  adminSupabase: SupabaseClient,
  post: DeletablePostRow,
  ownerUserId: string,
): Promise<void> {
  if (post.generation_id || !post.deleted_generation_id || !post.output_url) return;
  const location = getCanonicalStoredMediaLocation(post.output_url, { allowedBuckets: GENERATED_MEDIA_BUCKETS });
  if (!location) return;

  const ownedByPostOwner = await readIsOwnOrLinkedAccountId(
    adminSupabase,
    ownerUserId,
    location.filePath.split('/')[0],
  );
  if (ownedByPostOwner !== true) return;

  const storedValues = [...new Set([post.output_url, `${location.bucket}/${location.filePath}`])];
  const [generations, posts] = await Promise.all([
    adminSupabase.from('generations').select('id').in('output_url', storedValues).limit(1),
    adminSupabase.from('posts').select('id').in('output_url', storedValues).limit(1),
  ]);
  if (generations.error || posts.error) {
    logBackendWarning('failed_to_check_deleted_creation_original_references', {
      error: generations.error ?? posts.error,
      postId: post.id,
    });
    return;
  }
  if ((generations.data ?? []).length > 0 || (posts.data ?? []).length > 0) return;

  try {
    const { error } = await adminSupabase.storage.from(location.bucket).remove([location.filePath]);
    if (error) throw error;
  } catch (error) {
    logBackendError('failed_to_remove_deleted_creation_original', {
      error,
      postId: post.id,
      bucket: location.bucket,
      path: location.filePath,
    });
  }
}

type DeletableBundleRow = {
  id: string;
  access_mode: 'free' | 'paid';
  status: 'draft' | 'published';
  price_usd_cents: number;
  sales_count: number;
  earnings_usd_cents: number;
  prompt_text: string | null;
  notes_markdown: string | null;
  workflow_share_url: string | null;
  workflow_snapshot: unknown;
  attachments: unknown;
  resource_sections?: unknown;
  resource_items?: unknown;
  allow_remix: boolean;
};

export type PostDeleteRouteResult =
  | {
      ok: true;
      body: {
        success: true;
        deleted: true;
        /**
         * True when the post had buyers and was tombstoned instead of removed:
         * gone from every public surface, still resolvable for the people who
         * paid for its unlock.
         */
        tombstoned?: true;
      };
    }
  | {
      ok: false;
      status: 404 | 409 | 500;
      body: {
        error: string;
        requiresForceDelete?: true;
      };
    }
  | {
      ok: false;
      status: 429;
      rateLimitError: BackendRateLimitError;
      body: {
        error: string;
        code: 'RATE_LIMITED';
        retryAfterSeconds: number;
        limit: number;
        resetAt: string;
      };
    };

function normalizeText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

async function loadOwnedPost(
  adminSupabase: SupabaseClient,
  postId: string,
  ownerUserId: string,
): Promise<DeletablePostRow | null> {
  const { data, error } = await adminSupabase
    .from('posts')
    .select('id, user_id, generation_id, deleted_generation_id, visibility, title, source_kind, showcase_asset_path, output_url')
    .eq('id', postId)
    .eq('user_id', ownerUserId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return (data as DeletablePostRow | null) ?? null;
}

/**
 * Entitlements, not revenue: a free unlock is as much a purchase as a paid one,
 * and both must survive the creator removing the post. This deliberately reads
 * the purchase rows rather than trusting `sales_count`, which the refund path
 * decrements.
 */
async function countBundlePurchases(
  adminSupabase: SupabaseClient,
  bundleId: string,
): Promise<boolean> {
  const { data, error } = await adminSupabase
    .from('post_resource_bundle_purchases')
    .select('bundle_id')
    .eq('bundle_id', bundleId)
    .limit(1);

  if (error) {
    if (isMissingPostResourceBundlesSchemaError(error)) {
      return false;
    }

    logBackendError('failed_to_check_bundle_purchases_before_delete', { error: error });
    throw error;
  }

  return (data ?? []).length > 0;
}

async function hasPendingBundleCashOrder(
  adminSupabase: SupabaseClient,
  bundleId: string,
): Promise<boolean> {
  const { data, error } = await adminSupabase
    .from('post_resource_bundle_orders')
    .select('id')
    .eq('bundle_id', bundleId)
    .eq('status', 'created')
    .gt('amount_subunits', 0)
    .limit(1);

  if (error) {
    if (isMissingPostResourceBundlesSchemaError(error)) {
      return false;
    }

    logBackendError('failed_to_check_pending_bundle_cash_orders_before_delete', { error });
    throw error;
  }

  return (data ?? []).length > 0;
}

async function loadPostBundleForDelete(
  adminSupabase: SupabaseClient,
  postId: string,
): Promise<DeletableBundleRow | null> {
  const selectBundle = (selectColumns: string) =>
    adminSupabase
      .from('post_resource_bundles')
      .select(selectColumns)
      .eq('post_id', postId)
      .maybeSingle();

  let { data, error } = await selectBundle(
    'id, access_mode, status, price_usd_cents, sales_count, earnings_usd_cents, prompt_text, notes_markdown, workflow_share_url, workflow_snapshot, attachments, resource_sections, resource_items, allow_remix',
  );

  if (isMissingPostResourceItemsColumnError(error)) {
    ({ data, error } = await selectBundle(
      'id, access_mode, status, price_usd_cents, sales_count, earnings_usd_cents, prompt_text, notes_markdown, workflow_share_url, workflow_snapshot, attachments, allow_remix',
    ));
  }

  if (error && !isMissingPostResourceBundlesSchemaError(error)) {
    logBackendError('failed_to_load_post_bundle_before_delete', { error: error });
    throw error;
  }

  return (data as DeletableBundleRow | null) ?? null;
}

function getBundleResourcesForAudit(bundle: DeletableBundleRow): Partial<PostResourceBundleResources> {
  const legacyResources: PostResourceBundleResources = {
    promptText: bundle.prompt_text,
    notesMarkdown: bundle.notes_markdown,
    workflowShareUrl: bundle.workflow_share_url,
    workflowSnapshot: bundle.workflow_snapshot as PostResourceBundleResources['workflowSnapshot'],
    attachments: normalizePostResourceAttachments(bundle.attachments),
    allowRemix: bundle.allow_remix,
    sections: normalizePostResourceSections(bundle.resource_sections),
  };

  return {
    ...legacyResources,
    items: normalizePostResourceItems(bundle.resource_items, legacyResources),
  };
}

function createRateLimitResult(error: BackendRateLimitError): PostDeleteRouteResult {
  return {
    ok: false,
    status: 429,
    rateLimitError: error,
    body: {
      error: error.message,
      code: 'RATE_LIMITED',
      retryAfterSeconds: error.retryAfterSeconds,
      limit: error.state.limit,
      resetAt: error.state.resetAt,
    },
  };
}

/**
 * The tombstone or the delete queued the public copies of the post's
 * uploaded media in its own statement (post-media-public-copies.ts); they go
 * before the answer, and the job retries any that fail.
 */
async function removePublicCopiesAfterDelete(
  adminSupabase: SupabaseClient,
  postId: string,
  removeQueued: typeof removeQueuedPostMediaPublicCopies,
) {
  try {
    await removeQueued(adminSupabase, { postId });
  } catch (error) {
    logBackendError('failed_to_remove_public_post_media_after_delete', { error });
  }
}

export async function deleteOwnerPostForRoute({
  adminSupabase,
  ownerUserId,
  postId,
  forceDelete = false,
  removeQueuedPublicCopies = removeQueuedPostMediaPublicCopies,
}: {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  postId: string;
  forceDelete?: boolean;
  /** Test seam for the inline removal of the post's public media copies. */
  removeQueuedPublicCopies?: typeof removeQueuedPostMediaPublicCopies;
}): Promise<PostDeleteRouteResult> {
  try {
    await enforceBackendRateLimit(adminSupabase, {
      ...POST_MUTATION_RATE_LIMIT,
      key: ownerUserId,
    });
  } catch (error) {
    if (error instanceof BackendRateLimitError) {
      return createRateLimitResult(error);
    }

    logBackendError('failed_to_enforce_post_delete_rate_limit', { error: error });
    return { ok: false, status: 500, body: { error: 'Failed to delete post.' } };
  }

  const post = await loadOwnedPost(adminSupabase, postId, ownerUserId);
  if (!post) {
    return { ok: false, status: 404, body: { error: 'Post not found.' } };
  }

  let bundle: DeletableBundleRow | null;
  let hasPurchases = false;
  let hasPendingCashOrder = false;
  try {
    bundle = await loadPostBundleForDelete(adminSupabase, postId);
    if (bundle) {
      [hasPurchases, hasPendingCashOrder] = await Promise.all([
        countBundlePurchases(adminSupabase, bundle.id),
        hasPendingBundleCashOrder(adminSupabase, bundle.id),
      ]);
    }
  } catch {
    return { ok: false, status: 500, body: { error: 'Failed to delete post.' } };
  }
  const hasPaidOrders = Boolean(bundle && bundle.access_mode === 'paid' && bundle.sales_count > 0);

  if ((hasPurchases || hasPendingCashOrder) && !forceDelete) {
    return {
      ok: false,
      status: 409,
      body: {
        error: hasPurchases
          ? 'People have already unlocked this post. Deleting it removes it from your profile and every public surface, but buyers keep the version they unlocked. Archiving does the same and is reversible.'
          : 'A paid checkout for this unlock is still pending. Deleting it removes it from your profile and public surfaces while retaining the quoted version so any captured payment can still be fulfilled.',
        requiresForceDelete: true,
      },
    };
  }

  const bundleResources = bundle ? getBundleResourcesForAudit(bundle) : null;
  const { error: auditError } = await adminSupabase.from('post_deletion_audits').insert({
    post_id: post.id,
    owner_user_id: ownerUserId,
    generation_id: post.generation_id,
    title: normalizeText(post.title) ?? 'Deleted post',
    visibility: post.visibility,
    source_kind: normalizeShowcaseSourceKind(post.source_kind),
    bundle_access_mode: bundle?.access_mode ?? null,
    bundle_status: bundle?.status ?? null,
    bundle_price_usd_cents: bundle?.price_usd_cents ?? null,
    bundle_resource_kinds: bundle ? getPostResourceKinds(bundleResources) : [],
    sales_count: bundle?.sales_count ?? 0,
    earnings_usd_cents: bundle?.earnings_usd_cents ?? 0,
    had_paid_orders: hasPaidOrders,
  });

  if (auditError) {
    logBackendError('failed_to_snapshot_post_deletion_audit', { error: auditError });
    return { ok: false, status: 500, body: { error: 'Failed to delete post.' } };
  }

  let verifiedLinkedGenerationId: string | null = null;
  if (post.generation_id) {
    const { data: generation, error: generationError } = await adminSupabase
      .from('generations')
      .select('id, user_id')
      .eq('id', post.generation_id)
      .maybeSingle();

    if (generationError) {
      logBackendError('failed_to_load_linked_generation_before_post_delete', { error: generationError });
    } else if (generation) {
      // A creation made as a guest keeps the guest's id, and publish files its
      // post under the account the guest was linked to.
      const ownedByPostOwner = await readIsOwnOrLinkedAccountId(
        adminSupabase,
        ownerUserId,
        (generation as { user_id: string | null }).user_id,
      );
      if (ownedByPostOwner === null) {
        logBackendError('failed_to_load_linked_generation_before_post_delete', {
          error: new Error('The accounts linked to the post owner could not be read.'),
        });
      } else if (ownedByPostOwner) {
        // Tombstoning or deleting the post below takes this generation off
        // show in that same statement, through the posts trigger, and a
        // deleted post's public copy is queued for revocation there too.
        verifiedLinkedGenerationId = post.generation_id;
      }
    }
  }

  // A post whose creation was deleted keeps the creation's copy, and the
  // database recorded that creation when its delete unlinked the post. The
  // delete below queues that copy too.
  const creationId = verifiedLinkedGenerationId ?? post.deleted_generation_id;
  const removableShowcasePath = getCanonicalPostShowcaseAssetPath(
    post.showcase_asset_path,
    post.id,
    creationId,
  );

  // A post with buyers or a still-payable cash order is tombstoned, never
  // removed. The row keeps the quoted checkout fulfillable, while private +
  // archived takes it off every public read path. The database refuses the hard
  // delete too, so this is the agreeing half of an invariant rather than the
  // only guard.
  if (hasPurchases || hasPendingCashOrder) {
    const tombstonedAt = new Date().toISOString();
    const { error: tombstoneError } = await adminSupabase
      .from('posts')
      .update({
        tombstoned_at: tombstonedAt,
        archived_at: tombstonedAt,
        archived_by_user_id: ownerUserId,
        visibility: 'private',
      })
      .eq('id', postId)
      .eq('user_id', ownerUserId);

    if (tombstoneError) {
      logBackendError('failed_to_tombstone_post', { error: tombstoneError });
      return { ok: false, status: 500, body: { error: 'Failed to delete post.' } };
    }

    if (bundle) {
      const { error: retireError } = await adminSupabase
        .from('post_resource_bundles')
        .update({ status: 'draft', retired_at: tombstonedAt })
        .eq('id', bundle.id);

      if (retireError && !isMissingPostResourceBundlesSchemaError(retireError)) {
        logBackendError('failed_to_retire_bundle_on_tombstone', { error: retireError });
      }
    }

    invalidateShowcaseFeedCache();
    await removePublicCopiesAfterDelete(adminSupabase, postId, removeQueuedPublicCopies);

    // Media and resource files are deliberately retained: they are what the
    // buyer paid to keep. Only their public copies go: buyers read the
    // private objects through /api/media.
    return {
      ok: true,
      body: {
        success: true,
        deleted: true,
        tombstoned: true,
      },
    };
  }

  const creationMediaPaths = creationId
    ? await loadCreationMediaPaths(adminSupabase, post.id, creationId)
    : [];

  const { error: deleteError } = await adminSupabase
    .from('posts')
    .delete()
    .eq('id', postId)
    .eq('user_id', ownerUserId);

  if (deleteError) {
    logBackendError('failed_to_delete_post', { error: deleteError });
    return { ok: false, status: 500, body: { error: 'Failed to delete post.' } };
  }

  invalidateShowcaseFeedCache();
  await removePublicCopiesAfterDelete(adminSupabase, postId, removeQueuedPublicCopies);

  // Two calls, because `removePostMediaObjects` stops at the first bucket
  // that fails. A public path that stays is in the revocation queue, which
  // the posts trigger filled and whose job retries. A private one has no
  // queue: nothing names it once the rows are gone, so a failure there is
  // logged with its paths, which is the only record of them.
  const privateCreationPaths = creationMediaPaths.filter((path) => path.startsWith('private-posts/'));
  const publicPaths = [
    ...(removableShowcasePath ? [removableShowcasePath] : []),
    ...creationMediaPaths.filter((path) => !path.startsWith('private-posts/')),
  ];
  if (publicPaths.length > 0) {
    await removePostMediaObjects(adminSupabase, publicPaths);
  }
  if (privateCreationPaths.length > 0) {
    try {
      const { error } = await removePostMediaObjects(adminSupabase, privateCreationPaths);
      if (error) throw error;
    } catch (error) {
      logBackendError('failed_to_remove_private_creation_media_after_post_delete', {
        error,
        postId: post.id,
        paths: privateCreationPaths,
      });
    }
  }
  await removeDeletedCreationOriginal(adminSupabase, post, ownerUserId);

  return {
    ok: true,
    body: {
      success: true,
      deleted: true,
    },
  };
}
