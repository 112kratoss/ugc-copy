import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const cacheMocks = vi.hoisted(() => ({
  invalidateShowcaseFeedCache: vi.fn(),
}));

vi.mock('@/lib/showcase-feed-cache', () => cacheMocks);

import { setBackendLogSink, type BackendLogRecord } from '@/lib/backend-logger';

import {
  deleteOwnerPostForRoute,
  getCanonicalPostShowcaseAssetPath,
} from '@/lib/post-delete-service';

type QueryOperation = 'select' | 'insert' | 'update' | 'delete';

type MockPost = {
  id: string;
  user_id: string;
  generation_id: string | null;
  /** The creation whose delete unlinked the post; the database writes it. */
  deleted_generation_id?: string | null;
  visibility: 'public' | 'unlisted' | 'private';
  title: string | null;
  source_kind: string;
  showcase_asset_path: string | null;
  /** The private original a creation post names; kept by its creation's delete. */
  output_url?: string | null;
};

type MockBundle = {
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

function createSupabaseMock({
  post,
  bundle,
  generation,
  bundleError = null,
  purchases = [],
  pendingOrders = [],
  profiles = [],
  profilesError = null,
  postMedia = [],
  postMediaError = null,
  deleteError = null,
  outputNamers = {},
  outputNamerError = null,
  removeError = null,
}: {
  post: MockPost | null;
  bundle: MockBundle | null;
  generation?: { id: string; user_id?: string; showcase_asset_path: string | null } | null;
  bundleError?: { message: string } | null;
  purchases?: Array<{ bundle_id: string }>;
  pendingOrders?: Array<{ id: string }>;
  /** Guest identities and the account each was linked to (`merged_into_user_id`). */
  profiles?: Array<Record<string, unknown>>;
  profilesError?: { message: string } | null;
  /** Media rows by post, until a post's delete cascades to its own. */
  postMedia?: Array<Record<string, unknown>>;
  postMediaError?: { message: string } | null;
  /** Answers the posts delete, as the database refusing it would. */
  deleteError?: { message: string } | null;
  /** Rows a read by `output_url` finds, by table. */
  outputNamers?: Partial<Record<'generations' | 'posts', Array<{ id: string }>>>;
  outputNamerError?: { message: string } | null;
  /** Answers every storage removal with this error. */
  removeError?: { message: string } | null;
}) {
  const calls = {
    rpc: [] as Array<{ name: string; args: Record<string, unknown> }>,
    /** Reads asking which rows name a stored original. */
    outputReads: [] as Array<{ table: string; values: unknown[] }>,
    audits: [] as Array<Record<string, unknown>>,
    updates: [] as Array<{ table: string; patch: Record<string, unknown>; filters: Record<string, unknown> }>,
    deletes: [] as Array<{ table: string; filters: Record<string, unknown> }>,
    removals: [] as Array<{ bucket: string; paths: string[] }>,
    /** Every table read or written, in order. */
    tables: [] as string[],
    /** Media-row reads, post deletes and storage removals, in the order they ran. */
    sequence: [] as string[],
  };
  let postDeleted = false;

  function createQuery(table: string) {
    calls.tables.push(table);
    let operation: QueryOperation = 'select';
    let patch: Record<string, unknown> = {};
    let selected: string[] | null = null;
    const filters: Record<string, unknown> = {};

    const resolve = async () => {
      if (operation === 'update') {
        calls.updates.push({ table, patch, filters });
      }

      if (operation === 'delete') {
        calls.deletes.push({ table, filters });
        if (table === 'posts') {
          calls.sequence.push('delete posts');
          if (deleteError) return { data: null, error: deleteError };
          postDeleted = true;
        }
      }

      if (table === 'post_media' && operation === 'select') {
        calls.sequence.push('read post_media');
        const rows = postMedia.filter((row) => (
          !(postDeleted && row.post_id === post?.id)
          && Object.entries(filters).every(([column, value]) => row[column] === value)
        ));
        return {
          data: postMediaError
            ? null
            : rows.map((row) => (selected
              ? Object.fromEntries(selected.map((column) => [column, row[column] ?? null]))
              : row)),
          error: postMediaError,
        };
      }

      if (table === 'profiles') {
        return {
          data: profilesError
            ? null
            : profiles.filter((row) => Object.entries(filters).every(([column, value]) => row[column] === value)),
          error: profilesError,
        };
      }

      return { data: null, error: null };
    };

    const query = {
      select(columns?: string) {
        operation = 'select';
        selected = columns ? columns.split(',').map((column) => column.trim()) : null;
        return query;
      },
      eq(column: string, value: unknown) {
        filters[column] = value;
        return query;
      },
      gt(column: string, value: unknown) {
        filters[`${column}:gt`] = value;
        return query;
      },
      in(column: string, values: unknown[]) {
        filters[`${column}:in`] = values;
        return query;
      },
      limit() {
        if (filters['output_url:in'] && (table === 'generations' || table === 'posts')) {
          calls.outputReads.push({ table, values: filters['output_url:in'] as unknown[] });
          return Promise.resolve(outputNamerError
            ? { data: null, error: outputNamerError }
            : { data: outputNamers[table] ?? [], error: null });
        }
        if (table === 'post_resource_bundle_purchases') {
          return Promise.resolve({ data: purchases, error: null });
        }
        if (table === 'post_resource_bundle_orders') {
          return Promise.resolve({ data: pendingOrders, error: null });
        }

        return Promise.resolve({ data: [], error: null });
      },
      maybeSingle() {
        if (table === 'posts') {
          // Only the columns the read asked for, as PostgREST answers.
          return Promise.resolve({
            data: post && selected
              ? Object.fromEntries(selected.map((column) => [column, (post as Record<string, unknown>)[column]]))
              : post,
            error: null,
          });
        }

        if (table === 'post_resource_bundles') {
          return Promise.resolve({ data: bundle, error: bundleError });
        }

        if (table === 'generations') {
          const matchesOwner = !filters.user_id
            || !generation?.user_id
            || generation.user_id === filters.user_id;
          const row = matchesOwner ? generation ?? null : null;
          // Only the columns the read asked for, as PostgREST answers.
          return Promise.resolve({
            data: row && selected
              ? Object.fromEntries(selected.map((column) => [column, (row as Record<string, unknown>)[column]]))
              : row,
            error: null,
          });
        }

        return Promise.resolve({ data: null, error: null });
      },
      insert(value: Record<string, unknown>) {
        operation = 'insert';
        if (table === 'post_deletion_audits') {
          calls.audits.push(value);
        }
        return Promise.resolve({ data: null, error: null });
      },
      update(value: Record<string, unknown>) {
        operation = 'update';
        patch = value;
        return query;
      },
      delete() {
        operation = 'delete';
        return query;
      },
      then(resolveThen: (value: { data: unknown; error: unknown }) => unknown, rejectThen?: (reason: unknown) => unknown) {
        return resolve().then(resolveThen, rejectThen);
      },
    };

    return query;
  }

  const client = {
    from: vi.fn(createQuery),
    rpc: vi.fn((name: string, args: Record<string, unknown>) => {
      calls.rpc.push({ name, args });
      return Promise.resolve({
        data: {
          allowed: true,
          limit: 60,
          remaining: 59,
          retryAfterSeconds: 0,
          resetAt: '2026-06-22T06:30:00.000Z',
        },
        error: null,
      });
    }),
    storage: {
      from: vi.fn((bucket: string) => ({
        remove: vi.fn((paths: string[]) => {
          calls.removals.push({ bucket, paths });
          calls.sequence.push(`remove ${bucket}`);
          return Promise.resolve({ data: null, error: removeError });
        }),
      })),
    },
  };

  return { client: client as unknown as SupabaseClient, calls };
}

describe('deleteOwnerPostForRoute', () => {
  beforeEach(() => {
    cacheMocks.invalidateShowcaseFeedCache.mockClear();
  });

  it('canonicalizes only the selected post or linked-generation showcase path', () => {
    expect(getCanonicalPostShowcaseAssetPath(
      'posts/post-1/cover.webp',
      'post-1',
      'generation-1',
    )).toBe('posts/post-1/cover.webp');
    expect(getCanonicalPostShowcaseAssetPath(
      'showcase/generation-1/output.webp',
      'post-1',
      'generation-1',
    )).toBe('showcase/generation-1/output.webp');

    for (const storagePath of [
      'posts/post-2/private.webp',
      'showcase/generation-2/private.webp',
      'posts/post-1/../post-2/private.webp',
      'posts/post-1/%252fpost-2/private.webp',
      'posts/post-1/%255cpost-2/private.webp',
    ]) {
      expect(getCanonicalPostShowcaseAssetPath(
        storagePath,
        'post-1',
        'generation-1',
      )).toBeNull();
    }
  });

  it('blocks posts with unlocks unless force delete is explicitly requested', async () => {
    const { client, calls } = createSupabaseMock({
      purchases: [{ bundle_id: 'bundle-1' }],
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'public',
        title: 'Launch prompt',
        source_kind: 'manual',
        showcase_asset_path: 'posts/post-1/cover.jpg',
      },
      bundle: {
        id: 'bundle-1',
        access_mode: 'paid',
        status: 'published',
        price_usd_cents: 500,
        sales_count: 2,
        earnings_usd_cents: 1000,
        prompt_text: 'Reusable launch prompt',
        notes_markdown: null,
        workflow_share_url: null,
        workflow_snapshot: null,
        attachments: [],
        allow_remix: false,
      },
    });

    const result = await deleteOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      forceDelete: false,
    });

    expect(result).toEqual({
      ok: false,
      status: 409,
      body: {
        error: 'People have already unlocked this post. Deleting it removes it from your profile and every public surface, but buyers keep the version they unlocked. Archiving does the same and is reversible.',
        requiresForceDelete: true,
      },
    });
    expect(calls.rpc).toEqual([
      {
        name: 'check_backend_rate_limit',
        args: {
          p_scope: 'post:mutate',
          p_subject_key: 'user-1',
          p_limit: 60,
          p_window_seconds: 600,
        },
      },
    ]);
    expect(calls.audits).toHaveLength(0);
    expect(calls.deletes).toHaveLength(0);
    expect(calls.removals).toHaveLength(0);
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
  });

  it('tombstones a sold post instead of destroying buyer entitlements', async () => {
    const { client, calls } = createSupabaseMock({
      purchases: [{ bundle_id: 'bundle-1' }],
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: 'generation-1',
        visibility: 'public',
        title: ' Launch prompt ',
        source_kind: 'generation',
        showcase_asset_path: 'posts/post-1/cover.jpg',
      },
      bundle: {
        id: 'bundle-1',
        access_mode: 'paid',
        status: 'published',
        price_usd_cents: 500,
        sales_count: 2,
        earnings_usd_cents: 1000,
        prompt_text: 'Reusable launch prompt',
        notes_markdown: 'Buyer notes',
        workflow_share_url: null,
        workflow_snapshot: null,
        attachments: [],
        allow_remix: false,
      },
      generation: {
        id: 'generation-1',
        user_id: 'user-1',
        showcase_asset_path: 'posts/post-1/cover.jpg',
      },
    });

    const result = await deleteOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      forceDelete: true,
    });

    expect(result).toEqual({
      ok: true,
      body: {
        success: true,
        deleted: true,
        tombstoned: true,
      },
    });
    expect(calls.audits).toEqual([
      expect.objectContaining({
        post_id: 'post-1',
        owner_user_id: 'user-1',
        generation_id: 'generation-1',
        title: 'Launch prompt',
        bundle_access_mode: 'paid',
        bundle_status: 'published',
        bundle_price_usd_cents: 500,
        bundle_resource_kinds: ['prompt', 'notes'],
        sales_count: 2,
        earnings_usd_cents: 1000,
        had_paid_orders: true,
      }),
    ]);

    // The post row survives, private and archived, so the buyer's library keeps
    // the title and cover that give their purchase context.
    const tombstone = calls.updates.find((update) => update.table === 'posts');
    expect(tombstone?.patch).toMatchObject({
      visibility: 'private',
      archived_by_user_id: 'user-1',
    });
    expect(tombstone?.patch.tombstoned_at).toEqual(expect.any(String));
    expect(tombstone?.patch.archived_at).toEqual(expect.any(String));

    // The unlock is delisted so it can never be sold again.
    const retirement = calls.updates.find((update) => update.table === 'post_resource_bundles');
    expect(retirement?.patch).toMatchObject({ status: 'draft' });
    expect(retirement?.filters).toEqual({ id: 'bundle-1' });

    // Nothing is destroyed: no delete, and the media buyers paid for stays.
    expect(calls.deletes).toHaveLength(0);
    expect(calls.removals).toHaveLength(0);
    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
  });

  it('tombstones a post with a still-payable cash order so its frozen quote can settle', async () => {
    const { client, calls } = createSupabaseMock({
      purchases: [],
      pendingOrders: [{ id: 'order-pending-1' }],
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'public',
        title: 'Launch prompt',
        source_kind: 'manual',
        showcase_asset_path: 'posts/post-1/cover.jpg',
      },
      bundle: {
        id: 'bundle-1',
        access_mode: 'paid',
        status: 'published',
        price_usd_cents: 500,
        sales_count: 0,
        earnings_usd_cents: 0,
        prompt_text: 'Reusable launch prompt',
        notes_markdown: null,
        workflow_share_url: null,
        workflow_snapshot: null,
        attachments: [],
        allow_remix: false,
      },
    });

    const result = await deleteOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      forceDelete: true,
    });

    expect(result).toEqual({
      ok: true,
      body: { success: true, deleted: true, tombstoned: true },
    });
    expect(calls.updates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        table: 'posts',
        patch: expect.objectContaining({ visibility: 'private' }),
      }),
      expect.objectContaining({
        table: 'post_resource_bundles',
        patch: expect.objectContaining({ status: 'draft' }),
      }),
    ]));
    expect(calls.deletes).toEqual([]);
    expect(calls.removals).toEqual([]);
  });

  it('hard deletes a post whose unlock was never bought', async () => {
    const { client, calls } = createSupabaseMock({
      purchases: [],
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: 'generation-1',
        visibility: 'public',
        title: ' Launch prompt ',
        source_kind: 'generation',
        showcase_asset_path: 'posts/post-1/cover.jpg',
      },
      bundle: {
        id: 'bundle-1',
        access_mode: 'paid',
        status: 'published',
        price_usd_cents: 500,
        sales_count: 0,
        earnings_usd_cents: 0,
        prompt_text: 'Reusable launch prompt',
        notes_markdown: null,
        workflow_share_url: null,
        workflow_snapshot: null,
        attachments: [],
        allow_remix: false,
      },
      generation: {
        id: 'generation-1',
        user_id: 'user-1',
        showcase_asset_path: 'posts/post-1/cover.jpg',
      },
    });

    const result = await deleteOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      forceDelete: false,
    });

    expect(result).toEqual({
      ok: true,
      body: {
        success: true,
        deleted: true,
      },
    });
    expect(calls.deletes).toEqual([
      {
        table: 'posts',
        filters: {
          id: 'post-1',
          user_id: 'user-1',
        },
      },
    ]);
    expect(calls.removals).toEqual([
      {
        bucket: 'showcase_media',
        paths: ['posts/post-1/cover.jpg'],
      },
    ]);
  });

  // The tombstone or delete queued them in its own statement (post-media-public-copies.ts).
  describe('the public copies of its uploaded media', () => {
    const uploadPost = {
      id: 'post-1',
      user_id: 'user-1',
      generation_id: null,
      visibility: 'public' as const,
      title: 'Studio shots',
      source_kind: 'external',
      showcase_asset_path: 'private-posts/post-1/0/photo.jpg',
    };
    const paidBundle = {
      id: 'bundle-1',
      access_mode: 'paid' as const,
      status: 'published' as const,
      price_usd_cents: 500,
      sales_count: 1,
      earnings_usd_cents: 500,
      prompt_text: 'Prompt',
      notes_markdown: null,
      workflow_share_url: null,
      workflow_snapshot: null,
      attachments: [],
      allow_remix: false,
    };
    const removal = { due: 2, held: 0, released: 0, removed: 2, served: 0, gone: 0, rescheduled: 0, stuck: 0 };

    it('go before the answer when the post is deleted', async () => {
      const { client } = createSupabaseMock({ purchases: [], post: uploadPost, bundle: null });
      const removeQueuedPublicCopies = vi.fn(async () => removal);

      const result = await deleteOwnerPostForRoute({
        adminSupabase: client, ownerUserId: 'user-1', postId: 'post-1', removeQueuedPublicCopies,
      });

      expect(result).toMatchObject({ ok: true, body: { deleted: true } });
      expect(removeQueuedPublicCopies).toHaveBeenCalledWith(client, { postId: 'post-1' });
    });

    it('go before the answer when the post is tombstoned for its buyers, whose private media stays', async () => {
      const { client, calls } = createSupabaseMock({
        purchases: [{ bundle_id: 'bundle-1' }], post: uploadPost, bundle: paidBundle,
      });
      const removeQueuedPublicCopies = vi.fn(async () => removal);

      const result = await deleteOwnerPostForRoute({
        adminSupabase: client, ownerUserId: 'user-1', postId: 'post-1', forceDelete: true, removeQueuedPublicCopies,
      });

      expect(result).toMatchObject({ ok: true, body: { tombstoned: true } });
      expect(removeQueuedPublicCopies).toHaveBeenCalledWith(client, { postId: 'post-1' });
      expect(calls.removals).toHaveLength(0);
    });

    it('are left to the job when Storage refuses, without failing the delete', async () => {
      const { client } = createSupabaseMock({ purchases: [], post: uploadPost, bundle: null });

      const result = await deleteOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        removeQueuedPublicCopies: vi.fn(async () => { throw new Error('storage unavailable'); }),
      });

      expect(result).toMatchObject({ ok: true, body: { deleted: true } });
    });
  });

  it('does not remove a foreign generation showcase path referenced by an owned post', async () => {
    const foreignGenerationId = 'generation-2';
    const { client, calls } = createSupabaseMock({
      purchases: [],
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: foreignGenerationId,
        visibility: 'public',
        title: 'Tampered link',
        source_kind: 'generation',
        showcase_asset_path: `showcase/${foreignGenerationId}/private.jpg`,
      },
      bundle: null,
      generation: {
        id: foreignGenerationId,
        user_id: 'user-2',
        showcase_asset_path: `showcase/${foreignGenerationId}/private.jpg`,
      },
    });

    await expect(deleteOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
    })).resolves.toMatchObject({ ok: true });

    expect(calls.removals).toEqual([]);
    expect(calls.updates.some((update) => update.table === 'generations')).toBe(false);
  });

  it("removes the public copy of the owner's own creation straight away, asking no link", async () => {
    const { client, calls } = createSupabaseMock({
      purchases: [],
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: 'generation-1',
        visibility: 'public',
        title: 'Own creation',
        source_kind: 'generation',
        showcase_asset_path: 'showcase/generation-1/public.jpg',
      },
      bundle: null,
      generation: {
        id: 'generation-1',
        user_id: 'user-1',
        showcase_asset_path: 'showcase/generation-1/public.jpg',
      },
    });

    await expect(deleteOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
    })).resolves.toMatchObject({ ok: true });

    expect(calls.removals).toEqual([
      { bucket: 'showcase_media', paths: ['showcase/generation-1/public.jpg'] },
    ]);
    expect(calls.tables).not.toContain('profiles');
  });

  // The cover row publish gives a creation post names what the sweeps built
  // from its copy, beside it in the creation's folder. The delete cascades to
  // the row, so the paths are read first.
  describe('the media the sweeps made from a creation’s copy', () => {
    const creationPost: MockPost = {
      id: 'post-1',
      user_id: 'user-1',
      generation_id: 'generation-1',
      visibility: 'public',
      title: 'Own creation',
      source_kind: 'generation',
      showcase_asset_path: 'showcase/generation-1/public.abc.mp4',
    };
    const coverRow = {
      post_id: 'post-1',
      storage_path: 'showcase/generation-1/public.abc.mp4',
      preview_storage_path: 'showcase/generation-1/public.abc.preview.p1.webp',
      display_storage_path: 'showcase/generation-1/public.abc.display.d1.webp',
      rendition_storage_path: 'showcase/generation-1/public.abc.feed.r1.mp4',
      teaser_storage_path: 'showcase/generation-1/public.abc.teaser.t1.mp4',
    };
    // Another post's row naming the same folder: only the deleted post's rows go.
    const otherPostRow = {
      post_id: 'post-2',
      storage_path: 'showcase/generation-1/other.abc.jpg',
      preview_storage_path: 'showcase/generation-1/other.abc.preview.p2.webp',
    };

    async function deleteCreationPost(options: Partial<Parameters<typeof createSupabaseMock>[0]> = {}) {
      const mock = createSupabaseMock({
        post: creationPost,
        bundle: null,
        generation: { id: 'generation-1', user_id: 'user-1', showcase_asset_path: creationPost.showcase_asset_path },
        postMedia: [coverRow, otherPostRow],
        ...options,
      });
      await expect(deleteOwnerPostForRoute({
        adminSupabase: mock.client,
        ownerUserId: 'user-1',
        postId: 'post-1',
      })).resolves.toMatchObject({ ok: true });
      return mock.calls;
    }

    it('go with the copy straight away, read before the delete takes the row', async () => {
      const calls = await deleteCreationPost();

      expect(calls.removals).toEqual([{
        bucket: 'showcase_media',
        paths: [
          'showcase/generation-1/public.abc.mp4',
          'showcase/generation-1/public.abc.preview.p1.webp',
          'showcase/generation-1/public.abc.display.d1.webp',
          'showcase/generation-1/public.abc.feed.r1.mp4',
          'showcase/generation-1/public.abc.teaser.t1.mp4',
        ],
      }]);
      expect(calls.sequence).toEqual(['read post_media', 'delete posts', 'remove showcase_media']);
    });

    it('stay while the database refuses the delete', async () => {
      // A purchase landing after the checks: posts_reject_sold_delete raises,
      // and the buyer keeps what they paid for.
      const mock = createSupabaseMock({
        post: creationPost,
        bundle: null,
        generation: { id: 'generation-1', user_id: 'user-1', showcase_asset_path: creationPost.showcase_asset_path },
        postMedia: [coverRow],
        deleteError: { message: 'Post has retained unlocks' },
      });

      await expect(deleteOwnerPostForRoute({
        adminSupabase: mock.client,
        ownerUserId: 'user-1',
        postId: 'post-1',
      })).resolves.toMatchObject({ ok: false, status: 500 });

      expect(mock.calls.removals).toEqual([]);
      expect(mock.calls.sequence).toEqual(['read post_media', 'delete posts']);
    });

    it('leave whatever a row names outside the creation’s folder', async () => {
      const calls = await deleteCreationPost({
        postMedia: [
          coverRow,
          {
            post_id: 'post-1',
            // An upload's private copy (post_media_private_cleanup owns it), and
            // another creation's folder.
            storage_path: 'private-posts/post-1/upload.jpg',
            preview_storage_path: 'showcase/generation-2/upload.preview.p2.webp',
            display_storage_path: 'posts/post-1/upload.display.d2.webp',
          },
        ],
      });

      expect(calls.removals).toHaveLength(1);
      expect(calls.removals[0].paths).toEqual([
        'showcase/generation-1/public.abc.mp4',
        'showcase/generation-1/public.abc.preview.p1.webp',
        'showcase/generation-1/public.abc.display.d1.webp',
        'showcase/generation-1/public.abc.feed.r1.mp4',
        'showcase/generation-1/public.abc.teaser.t1.mp4',
      ]);
    });

    it('go with a deleted creation’s copy, under the creation the post recorded', async () => {
      const calls = await deleteCreationPost({
        post: { ...creationPost, generation_id: null, deleted_generation_id: 'generation-1' },
        generation: null,
      });

      expect(calls.removals).toEqual([{
        bucket: 'showcase_media',
        paths: [
          'showcase/generation-1/public.abc.mp4',
          'showcase/generation-1/public.abc.preview.p1.webp',
          'showcase/generation-1/public.abc.display.d1.webp',
          'showcase/generation-1/public.abc.feed.r1.mp4',
          'showcase/generation-1/public.abc.teaser.t1.mp4',
        ],
      }]);
    });

    it('are left to the revocation queue when the rows cannot be read', async () => {
      // The posts trigger queued them in the delete's own statement.
      const calls = await deleteCreationPost({ postMediaError: { message: 'post_media unavailable' } });

      expect(calls.deletes).toEqual([{ table: 'posts', filters: { id: 'post-1', user_id: 'user-1' } }]);
      expect(calls.removals).toEqual([
        { bucket: 'showcase_media', paths: ['showcase/generation-1/public.abc.mp4'] },
      ]);
    });

    it('are not read for another account’s creation', async () => {
      const calls = await deleteCreationPost({
        generation: { id: 'generation-1', user_id: 'user-2', showcase_asset_path: creationPost.showcase_asset_path },
      });

      expect(calls.removals).toEqual([]);
      expect(calls.tables).not.toContain('post_media');
    });

    // A creation marked NSFW is published from a copy in the private bucket,
    // filed under the creation, and the sweeps build beside it there. The copy
    // is the revocation queue's (the posts trigger names it, and the job keeps
    // one a republish names again); what was built from it is this row's alone.
    describe('of a creation marked NSFW, in its private folder', () => {
      const privateCopy = 'private-posts/generation-1/private.abc.mp4';
      const privateRow = {
        post_id: 'post-1',
        storage_path: privateCopy,
        preview_storage_path: 'private-posts/generation-1/private.abc.preview.p1.webp',
        display_storage_path: 'private-posts/generation-1/private.abc.display.d1.webp',
        rendition_storage_path: 'private-posts/generation-1/private.abc.feed.r1.mp4',
        teaser_storage_path: 'private-posts/generation-1/private.abc.teaser.t1.mp4',
      };
      const built = [
        'private-posts/generation-1/private.abc.preview.p1.webp',
        'private-posts/generation-1/private.abc.display.d1.webp',
        'private-posts/generation-1/private.abc.feed.r1.mp4',
        'private-posts/generation-1/private.abc.teaser.t1.mp4',
      ];

      it('go from the private bucket, and the copy is left to the queue', async () => {
        const calls = await deleteCreationPost({
          post: { ...creationPost, showcase_asset_path: privateCopy },
          generation: { id: 'generation-1', user_id: 'user-1', showcase_asset_path: privateCopy },
          postMedia: [privateRow],
        });

        expect(calls.removals).toEqual([{ bucket: 'post_media', paths: built }]);
      });

      it('go under the deleted creation the post recorded', async () => {
        const calls = await deleteCreationPost({
          post: { ...creationPost, showcase_asset_path: privateCopy, generation_id: null, deleted_generation_id: 'generation-1' },
          generation: null,
          postMedia: [privateRow],
        });

        expect(calls.removals).toEqual([{ bucket: 'post_media', paths: built }]);
      });

      it('leave another creation’s private folder, and another post’s', async () => {
        const calls = await deleteCreationPost({
          post: { ...creationPost, showcase_asset_path: privateCopy },
          generation: { id: 'generation-1', user_id: 'user-1', showcase_asset_path: privateCopy },
          postMedia: [{
            post_id: 'post-1',
            storage_path: privateCopy,
            preview_storage_path: 'private-posts/generation-2/private.abc.preview.p1.webp',
            display_storage_path: 'private-posts/post-2/0/upload.display.d1.webp',
          }],
        });

        expect(calls.removals).toEqual([]);
      });

      it('are not read for another account’s creation', async () => {
        const calls = await deleteCreationPost({
          post: { ...creationPost, showcase_asset_path: privateCopy },
          generation: { id: 'generation-1', user_id: 'user-2', showcase_asset_path: privateCopy },
          postMedia: [privateRow],
        });

        expect(calls.removals).toEqual([]);
        expect(calls.tables).not.toContain('post_media');
      });

      // No queue holds these, so a failed removal is logged with its paths:
      // once the rows are gone that record is the only one that names them.
      it('are named in the log when Storage refuses the removal, and the post is deleted all the same', async () => {
        const records: BackendLogRecord[] = [];
        const restore = setBackendLogSink((record) => { records.push(record); });
        try {
          const calls = await deleteCreationPost({
            post: { ...creationPost, showcase_asset_path: privateCopy },
            generation: { id: 'generation-1', user_id: 'user-1', showcase_asset_path: privateCopy },
            postMedia: [privateRow],
            removeError: { message: 'storage unavailable' },
          });

          expect(calls.removals).toEqual([{ bucket: 'post_media', paths: built }]);
        } finally {
          restore();
        }
        expect(records).toContainEqual(expect.objectContaining({
          level: 'error',
          msg: 'failed_to_remove_private_creation_media_after_post_delete',
          postId: 'post-1',
          paths: built,
        }));
      });

      // `removePostMediaObjects` stops at the first bucket that fails.
      it('are still removed when the public bucket’s removal fails first', async () => {
        const calls = await deleteCreationPost({
          postMedia: [coverRow, { ...privateRow, storage_path: null }],
          removeError: { message: 'storage unavailable' },
        });

        expect(calls.removals.map(({ bucket }) => bucket)).toEqual(['showcase_media', 'post_media']);
        expect(calls.removals[1].paths).toEqual(built);
      });
    });
  });

  // Publish files a creation made as a guest under the account the guest was
  // linked to, and the generation keeps the guest's id.
  describe('a creation its owner made as a guest', () => {
    const guestPost: MockPost = {
      id: 'post-1',
      user_id: 'user-1',
      generation_id: 'generation-3',
      visibility: 'public',
      title: 'Made as a guest',
      source_kind: 'generation',
      showcase_asset_path: 'showcase/generation-3/public.jpg',
    };
    const guestGeneration = {
      id: 'generation-3',
      user_id: 'guest-1',
      showcase_asset_path: 'showcase/generation-3/public.jpg',
    };

    it('removes its public copy straight away', async () => {
      const { client, calls } = createSupabaseMock({
        post: guestPost,
        bundle: null,
        generation: guestGeneration,
        profiles: [{ id: 'guest-1', merged_into_user_id: 'user-1' }],
      });

      await expect(deleteOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
      })).resolves.toMatchObject({ ok: true });

      expect(calls.removals).toEqual([
        { bucket: 'showcase_media', paths: ['showcase/generation-3/public.jpg'] },
      ]);
    });

    it('leaves the copy to the revocation queue when the link cannot be read', async () => {
      // The posts trigger queued it in the delete's own statement.
      const { client, calls } = createSupabaseMock({
        post: guestPost,
        bundle: null,
        generation: guestGeneration,
        profilesError: { message: 'profiles unavailable' },
      });

      await expect(deleteOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
      })).resolves.toMatchObject({ ok: true });

      expect(calls.deletes).toEqual([{ table: 'posts', filters: { id: 'post-1', user_id: 'user-1' } }]);
      expect(calls.removals).toEqual([]);
    });
  });

  // Deleting a creation keeps its post and the copy the post serves, and
  // unlinks the post (`generation_id` is ON DELETE SET NULL); the post records
  // the creation in `deleted_generation_id`.
  describe('whose creation was deleted', () => {
    const unlinkedPost: MockPost = {
      id: 'post-1',
      user_id: 'user-1',
      generation_id: null,
      deleted_generation_id: 'generation-4',
      visibility: 'public',
      title: 'Creation since deleted',
      source_kind: 'magicbooklet',
      showcase_asset_path: 'showcase/generation-4/public.jpg',
    };

    async function deletePost(post: MockPost, options: Omit<Parameters<typeof createSupabaseMock>[0], 'post' | 'bundle'> = {}) {
      const mock = createSupabaseMock({ post, bundle: null, ...options });
      await expect(deleteOwnerPostForRoute({
        adminSupabase: mock.client,
        ownerUserId: 'user-1',
        postId: 'post-1',
      })).resolves.toMatchObject({ ok: true });
      return mock.calls;
    }

    it('removes the public copy filed under the creation it recorded, straight away', async () => {
      const calls = await deletePost(unlinkedPost);

      expect(calls.removals).toEqual([
        { bucket: 'showcase_media', paths: ['showcase/generation-4/public.jpg'] },
      ]);
      // The database wrote the record when the creation went; there is no row
      // left to ask.
      expect(calls.tables).not.toContain('generations');
    });

    it('leaves a path outside that folder', async () => {
      const calls = await deletePost({ ...unlinkedPost, showcase_asset_path: 'showcase/generation-5/public.jpg' });

      expect(calls.removals).toEqual([]);
    });

    it('leaves a creation folder the post did not record', async () => {
      const calls = await deletePost({ ...unlinkedPost, deleted_generation_id: null });

      expect(calls.removals).toEqual([]);
    });

    // The creation's delete kept its private original for the post
    // (`posts.output_url`): a private post plays it, and making the post
    // private again needs it. Nothing else names it once the post is gone.
    describe('the private original its creation left it', () => {
      const withOriginal: MockPost = {
        ...unlinkedPost,
        output_url: 'generated_images/user-1/generated_p1.png',
      };

      it('goes with the post', async () => {
        const calls = await deletePost(withOriginal);

        expect(calls.removals).toEqual([
          { bucket: 'showcase_media', paths: ['showcase/generation-4/public.jpg'] },
          { bucket: 'generated_images', paths: ['user-1/generated_p1.png'] },
        ]);
        // Asked of both tables by the stored value, after the post was gone.
        expect(calls.outputReads).toEqual([
          { table: 'generations', values: ['generated_images/user-1/generated_p1.png'] },
          { table: 'posts', values: ['generated_images/user-1/generated_p1.png'] },
        ]);
        expect(calls.sequence.indexOf('delete posts')).toBeLessThan(calls.sequence.indexOf('remove generated_images'));
      });

      it.each(['generations', 'posts'] as const)('stays while a row of %s names it', async (table) => {
        const calls = await deletePost(withOriginal, { outputNamers: { [table]: [{ id: 'other' }] } });

        expect(calls.removals).toEqual([
          { bucket: 'showcase_media', paths: ['showcase/generation-4/public.jpg'] },
        ]);
      });

      it('stays when the rows naming it cannot be read', async () => {
        const calls = await deletePost(withOriginal, { outputNamerError: { message: 'database unavailable' } });

        expect(calls.removals).toEqual([
          { bucket: 'showcase_media', paths: ['showcase/generation-4/public.jpg'] },
        ]);
      });

      it("goes when a guest the account was linked to made the creation", async () => {
        const calls = await deletePost(
          { ...withOriginal, output_url: 'generated_videos/guest-1/generated_p2.mp4' },
          { profiles: [{ id: 'guest-1', merged_into_user_id: 'user-1' }] },
        );

        expect(calls.removals).toContainEqual({ bucket: 'generated_videos', paths: ['guest-1/generated_p2.mp4'] });
      });

      it.each([
        ['another account', 'generated_images/user-2/generated_p1.png'],
        ['a bucket no creation writes', 'generation_inputs/user-1/gen-4/00-reference.png'],
        ['a provider link', 'https://tempfile.example.com/p1.png'],
        ['an escaping path', 'generated_images/user-1/..%252fuser-2/p1.png'],
      ])('stays when it is in %s', async (_label, outputUrl) => {
        const calls = await deletePost({ ...withOriginal, output_url: outputUrl });

        expect(calls.removals).toEqual([
          { bucket: 'showcase_media', paths: ['showcase/generation-4/public.jpg'] },
        ]);
      });

      it('stays when the accounts linked to the owner cannot be read', async () => {
        const calls = await deletePost(
          { ...withOriginal, output_url: 'generated_images/guest-1/generated_p1.png' },
          { profilesError: { message: 'profiles unavailable' } },
        );

        expect(calls.removals).toEqual([
          { bucket: 'showcase_media', paths: ['showcase/generation-4/public.jpg'] },
        ]);
      });

      it('stays while the creation is live: its own delete decides', async () => {
        const calls = await deletePost(
          { ...withOriginal, generation_id: 'generation-4', deleted_generation_id: null },
          { generation: { id: 'generation-4', user_id: 'user-1', showcase_asset_path: 'showcase/generation-4/public.jpg' } },
        );

        expect(calls.removals.some(({ bucket }) => bucket === 'generated_images')).toBe(false);
      });

      it('stays with a post kept for its buyers', async () => {
        const mock = createSupabaseMock({
          post: withOriginal,
          bundle: {
            id: 'bundle-1',
            access_mode: 'paid',
            status: 'published',
            price_usd_cents: 500,
            sales_count: 1,
            earnings_usd_cents: 500,
            prompt_text: 'Prompt',
            notes_markdown: null,
            workflow_share_url: null,
            workflow_snapshot: null,
            attachments: [],
            allow_remix: false,
          },
          purchases: [{ bundle_id: 'bundle-1' }],
        });

        await expect(deleteOwnerPostForRoute({
          adminSupabase: mock.client,
          ownerUserId: 'user-1',
          postId: 'post-1',
          forceDelete: true,
        })).resolves.toMatchObject({ ok: true, body: { tombstoned: true } });
        expect(mock.calls.removals).toEqual([]);
      });

      it('a failed removal leaves the post deleted', async () => {
        const mock = createSupabaseMock({ post: withOriginal, bundle: null, removeError: { message: 'storage unavailable' } });

        await expect(deleteOwnerPostForRoute({
          adminSupabase: mock.client,
          ownerUserId: 'user-1',
          postId: 'post-1',
        })).resolves.toEqual({ ok: true, body: { success: true, deleted: true } });
      });
    });
  });

  it('does not delete the post when bundle state cannot be loaded for the audit decision', async () => {
    const { client, calls } = createSupabaseMock({
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'public',
        title: 'Launch prompt',
        source_kind: 'manual',
        showcase_asset_path: 'posts/post-1/cover.jpg',
      },
      bundle: null,
      bundleError: { message: 'database unavailable' },
    });

    const result = await deleteOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      forceDelete: true,
    });

    expect(result).toEqual({
      ok: false,
      status: 500,
      body: {
        error: 'Failed to delete post.',
      },
    });
    expect(calls.audits).toHaveLength(0);
    expect(calls.deletes).toHaveLength(0);
    expect(calls.removals).toHaveLength(0);
  });
});
