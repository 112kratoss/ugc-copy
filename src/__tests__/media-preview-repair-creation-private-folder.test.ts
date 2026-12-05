import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * A creation marked NSFW is published from a copy in the private bucket, filed
 * under the creation: `private-posts/<generation id>/…`
 * (`createGenerationShowcaseDerivative`, `privateMedia`), and its post's cover
 * row names that copy (`ensureGenerationPostCoverMedia`). The repair accepted
 * `private-posts/` only under the post's own id, so every such row was refused
 * three times and left `failed` for good, which backend health reports as
 * `MEDIA_PREVIEW_ATTEMPTS_EXHAUSTED` and a release cannot pass.
 *
 * The ids below have the shape of the production row that showed it
 * (2026-12-05: an image, a link-only post, a remix); they are not its ids.
 */

const previewMocks = vi.hoisted(() => ({
  createPostMediaPreview: vi.fn(),
}));
vi.mock('@/lib/post-media-preview', () => ({
  createPostMediaPreview: previewMocks.createPostMediaPreview,
}));
vi.mock('@/lib/generation-output-preview', () => ({
  createGenerationOutputPreview: vi.fn(),
}));
const renditionMocks = vi.hoisted(() => ({
  createPostMediaRendition: vi.fn(),
}));
vi.mock('@/lib/post-media-rendition', () => ({
  createPostMediaRendition: renditionMocks.createPostMediaRendition,
}));

const REFUSAL = 'Post media repair source is outside the owning post prefix.';

const POST_ID = '5c1e0b7a-3d42-4f0e-9a6b-1f2e3d4c5b6a';
const OTHER_POST_ID = '7d2f1c8b-4e53-4a1f-8b7c-2a3f4e5d6c7b';
const CREATION_ID = '9e3a2d9c-5f64-4b2a-9c8d-3b4a5f6e7d8c';
const OTHER_CREATION_ID = 'af4b3eac-6a75-4c3b-8d9e-4c5b6a7f8e9d';
const OWNER_ID = 'b05c4fbd-7b86-4d4c-9eaf-5d6c7b8a9fae';
const GUEST_ID = 'c16d50ce-8c97-4e5d-8fb0-6e7d8c9bb0bf';
const STRANGER_ID = 'd27e61df-9da8-4f6e-90c1-7f8e9dacc1c0';
const MEDIA_ID = 'e38f72e0-aeb9-407f-a1d2-809faebdd2d1';

const PRIVATE_COPY = `private-posts/${CREATION_ID}/generated_0a1b2c3d4e5f60718293a4b5c6d7e8f9.1a2b3c4d5e6f.png`;
const PRIVATE_PREVIEW = `private-posts/${CREATION_ID}/generated_0a1b2c3d4e5f60718293a4b5c6d7e8f9.1a2b3c4d5e6f.preview.p1.webp`;

type Row = Record<string, unknown>;
type Tables = Partial<Record<'post_media' | 'posts' | 'generations' | 'profiles' | 'templates', Row[]>>;

/** A select as PostgREST answers it: `.eq()` and `.is()` filter on the columns a fixture models. */
function selectChain(rows: Row[], error: Error | { code: string; message: string } | null) {
  const filters: Array<[string, unknown]> = [];
  const resolve = () => (error
    ? { data: null, error }
    : {
        data: rows.filter((row) => filters.every(([column, value]) => !(column in row) || row[column] === value)),
        error: null,
      });
  const keep = () => chain;
  const chain = {
    eq: (column: string, value: unknown) => { filters.push([column, value]); return chain; },
    is: (column: string, value: unknown) => { filters.push([column, value]); return chain; },
    in: keep,
    or: keep,
    like: keep,
    lt: keep,
    gt: keep,
    not: keep,
    order: keep,
    limit: async () => resolve(),
    maybeSingle: async () => {
      const resolved = resolve();
      return { ...resolved, data: resolved.data?.[0] ?? null };
    },
    then: (
      onfulfilled?: ((value: ReturnType<typeof resolve>) => unknown) | null,
      onrejected?: ((reason: unknown) => unknown) | null,
    ) => Promise.resolve(resolve()).then(onfulfilled, onrejected),
  };
  return chain;
}

function updateQuery() {
  const query = {
    eq: () => query,
    select: async () => ({ data: [{ id: MEDIA_ID }], error: null }),
    then: (
      onfulfilled?: ((value: { error: null }) => unknown) | null,
      onrejected?: ((reason: unknown) => unknown) | null,
    ) => Promise.resolve({ error: null }).then(onfulfilled, onrejected),
  };
  return query;
}

/**
 * The service client the repair runs on. `claims` are the leased rows the
 * claim RPCs answer, as production's do; every other RPC is a function this
 * database does not have, which each sweep treats as no work of that kind.
 */
function createClient(
  tables: Tables,
  options: { claims?: Record<string, Row[]>; failing?: Array<keyof Tables>; failWith?: { code: string; message: string } } = {},
) {
  const updates: Array<{ table: string; payload: Row }> = [];
  const reads: string[] = [];
  const download = vi.fn(async () => ({ data: new Blob(['media'], { type: 'image/png' }), error: null }));
  const storageFrom = vi.fn(() => ({ download }));
  const supabase = {
    from: (table: keyof Tables) => ({
      select: () => {
        reads.push(table);
        return selectChain(
          tables[table] ?? [],
          options.failing?.includes(table) ? options.failWith ?? new Error(`${table} could not be read`) : null,
        );
      },
      update: (payload: Row) => {
        updates.push({ table, payload });
        return updateQuery();
      },
    }),
    rpc: async (name: string) => (options.claims && name in options.claims
      ? { data: options.claims[name], error: null }
      : { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name} in the schema cache` } }),
    storage: { from: storageFrom },
  };
  const previewErrors = () => updates.flatMap(({ payload }) => (
    typeof payload.preview_error === 'string' ? [payload.preview_error] : []
  ));
  const renditionErrors = () => updates.flatMap(({ payload }) => (
    typeof payload.rendition_error === 'string' ? [payload.rendition_error] : []
  ));
  return { supabase, updates, reads, download, storageFrom, previewErrors, renditionErrors };
}

/** The cover row of an NSFW creation's post, as the preview claim leases it (the claim reserves the attempt). */
function coverRow(overrides: Row = {}): Row {
  return {
    id: MEDIA_ID,
    post_id: POST_ID,
    storage_path: PRIVATE_COPY,
    media_kind: 'image',
    content_type: 'image/png',
    preview_attempt_count: 1,
    ...overrides,
  };
}

/** The post of that creation: link-only, marked NSFW, a remix. */
function creationPost(overrides: Row = {}): Row {
  return {
    id: POST_ID,
    user_id: OWNER_ID,
    generation_id: CREATION_ID,
    deleted_generation_id: null,
    visibility: 'unlisted',
    is_nsfw: true,
    showcase_asset_path: PRIVATE_COPY,
    ...overrides,
  };
}

const ownCreation = { id: CREATION_ID, user_id: OWNER_ID };

/**
 * What the sweep's three claims lease: this cover row, and no creation or clip.
 * `claim_post_media_preview_repairs` answers no `post_id` (migration
 * 20260909060000), so the repair reads the row's post and path again by id.
 */
const sweepClaims = (tables: Tables) => ({
  claim_post_media_preview_repairs: (tables.post_media ?? []).map((row) => ({
    id: row.id,
    storage_path: row.storage_path,
    media_kind: row.media_kind,
    content_type: row.content_type,
    preview_attempt_count: row.preview_attempt_count,
  })),
  claim_generation_preview_repairs: [],
  claim_media_rendition_repairs: [],
});

async function sweep(tables: Tables) {
  const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
  const client = createClient(tables, { claims: sweepClaims(tables) });
  const summary = await repairMediaPreviews(client.supabase as never, {
    batchSize: 10,
    invalidateShowcaseFeedAndRefreshEveryPage: vi.fn(),
  });
  return { ...client, summary };
}

describe('preview repair of a post whose media is its creation’s private copy', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    previewMocks.createPostMediaPreview.mockReset();
    renditionMocks.createPostMediaRendition.mockReset();
  });

  const previewReady = () => previewMocks.createPostMediaPreview.mockResolvedValue({
    previewStoragePath: PRIVATE_PREVIEW,
    previewThumbhash: 'thumbhash',
    previewStatus: 'ready',
    width: 1024,
    height: 1024,
    displayStoragePath: null,
    thumbStoragePath: null,
  });

  it('makes the preview of an NSFW creation’s cover, filed under the creation the post records', async () => {
    previewReady();
    const { summary, previewErrors, storageFrom, download, updates } = await sweep({
      post_media: [coverRow()],
      posts: [creationPost()],
      generations: [ownCreation],
    });

    // Before the fix: ['Post media repair source is outside the owning post prefix.']
    expect(previewErrors()).toEqual([]);
    expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
    // Read from the private bucket, and the preview is written beside it there.
    expect(storageFrom).toHaveBeenCalledWith('post_media');
    expect(storageFrom).not.toHaveBeenCalledWith('showcase_media');
    expect(download).toHaveBeenCalledWith(PRIVATE_COPY);
    expect(previewMocks.createPostMediaPreview).toHaveBeenCalledWith(expect.objectContaining({ storagePath: PRIVATE_COPY }));
    expect(updates).toContainEqual({
      table: 'post_media',
      payload: expect.objectContaining({ preview_status: 'ready', preview_storage_path: PRIVATE_PREVIEW, preview_error: null }),
    });
  });

  it('makes it at publish too, where the first of the three attempts is spent', async () => {
    previewReady();
    const { repairMediaForPost } = await import('@/lib/media-preview-repair');
    const client = createClient({
      post_media: [coverRow({ preview_attempt_count: 0, preview_status: 'pending' })],
      posts: [creationPost()],
      generations: [ownCreation],
    });

    const summary = await repairMediaForPost(client.supabase as never, POST_ID, {
      invalidateShowcaseFeedAndRefreshEveryPage: vi.fn(),
    });

    expect(client.previewErrors()).toEqual([]);
    expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
    expect(client.download).toHaveBeenCalledWith(PRIVATE_COPY);
  });

  it('accepts the folder of a creation a guest linked to the post’s owner made', async () => {
    previewReady();
    const { summary, previewErrors } = await sweep({
      post_media: [coverRow()],
      posts: [creationPost()],
      generations: [{ id: CREATION_ID, user_id: GUEST_ID }],
      profiles: [{ id: GUEST_ID, merged_into_user_id: OWNER_ID }],
    });

    expect(previewErrors()).toEqual([]);
    expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
  });

  it('accepts the folder of the deleted creation the post recorded', async () => {
    previewReady();
    const { summary, previewErrors, download } = await sweep({
      post_media: [coverRow()],
      posts: [creationPost({ generation_id: null, deleted_generation_id: CREATION_ID })],
      // The creation's row is gone with its delete.
      generations: [],
    });

    expect(previewErrors()).toEqual([]);
    expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
    expect(download).toHaveBeenCalledWith(PRIVATE_COPY);
  });

  describe('still refused, before Storage is touched', () => {
    const refused = async (tables: Tables) => {
      const result = await sweep(tables);
      expect(result.summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(result.previewErrors()).toEqual([REFUSAL]);
      expect(result.storageFrom).not.toHaveBeenCalled();
      expect(previewMocks.createPostMediaPreview).not.toHaveBeenCalled();
      return result;
    };

    it('a path under another creation’s id', async () => {
      await refused({
        post_media: [coverRow({ storage_path: `private-posts/${OTHER_CREATION_ID}/private.png` })],
        posts: [creationPost()],
        generations: [ownCreation, { id: OTHER_CREATION_ID, user_id: OWNER_ID }],
      });
    });

    it('a path under another post’s id', async () => {
      await refused({
        post_media: [coverRow({ storage_path: `private-posts/${OTHER_POST_ID}/0/upload.png` })],
        posts: [creationPost(), { id: OTHER_POST_ID, user_id: OWNER_ID, generation_id: null, deleted_generation_id: null }],
        generations: [ownCreation],
      });
    });

    it('the folder of a creation another account made, even when the post row names it', async () => {
      await refused({
        post_media: [coverRow()],
        posts: [creationPost()],
        generations: [{ id: CREATION_ID, user_id: STRANGER_ID }],
        // The stranger is linked to someone, but not to this post's owner.
        profiles: [{ id: STRANGER_ID, merged_into_user_id: GUEST_ID }],
      });
    });

    it('a creation’s folder when the post records no creation', async () => {
      await refused({
        post_media: [coverRow()],
        posts: [creationPost({ generation_id: null, deleted_generation_id: null })],
        generations: [ownCreation],
      });
    });

    it('a creation’s folder when the post names a creation that has no row', async () => {
      await refused({
        post_media: [coverRow()],
        posts: [creationPost()],
        generations: [],
      });
    });

    it('a creation’s folder when the post has no owner on record', async () => {
      await refused({
        post_media: [coverRow()],
        posts: [creationPost({ user_id: null })],
        generations: [{ id: CREATION_ID, user_id: null }],
      });
    });

    // The one row the owner guard alone decides: a deleted creation has no
    // row whose owner could be compared, so without the guard this is accepted.
    it('the folder of a deleted creation when the post has no owner on record', async () => {
      await refused({
        post_media: [coverRow()],
        posts: [creationPost({ user_id: null, generation_id: null, deleted_generation_id: CREATION_ID })],
        generations: [],
      });
    });

    // Each of the first three starts in the creation's own folder, so a
    // parser that split on `/` alone would accept it and read another folder.
    it.each([
      ['a parent segment', `private-posts/${CREATION_ID}/../${OTHER_CREATION_ID}/private.png`],
      ['an encoded parent segment', `private-posts/${CREATION_ID}/%2e%2e/${OTHER_CREATION_ID}/private.png`],
      ['an encoded separator', `private-posts/${CREATION_ID}/..%2f${OTHER_CREATION_ID}%2fprivate.png`],
      ['a twice-encoded separator', `private-posts/${CREATION_ID}%252f..%252f${OTHER_CREATION_ID}/private.png`],
    ])('a path that leaves the creation’s folder by %s', async (_how, storagePath) => {
      await refused({
        post_media: [coverRow({ storage_path: storagePath })],
        posts: [creationPost()],
        generations: [ownCreation, { id: OTHER_CREATION_ID, user_id: OWNER_ID }],
      });
    });

  });

  // A read that fails is not the boundary's refusal. The row still fails
  // before Storage, and its error names the read: three such failures exhaust
  // the row, and "outside the owning post prefix" would send an operator
  // after a foreign path that is not there.
  describe('a read the scope depends on fails', () => {
    it.each([
      ['the post', 'posts', 'Post media repair could not read the post: posts could not be read'],
      ['the creation', 'generations', 'Post media repair could not read the post’s creation: generations could not be read'],
      ['the owner’s linked guests', 'profiles', 'Post media repair could not read the creation owner’s account link: profiles could not be read'],
    ] as const)('%s: the row fails with that read’s error, before Storage', async (_what, table, message) => {
      const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
      const tables: Tables = {
        post_media: [coverRow()],
        posts: [creationPost()],
        // A guest's creation, so the link is what decides.
        generations: [{ id: CREATION_ID, user_id: GUEST_ID }],
        profiles: [{ id: GUEST_ID, merged_into_user_id: OWNER_ID }],
      };
      const client = createClient(tables, { claims: sweepClaims(tables), failing: [table] });

      const summary = await repairMediaPreviews(client.supabase as never, {
        batchSize: 10,
        invalidateShowcaseFeedAndRefreshEveryPage: vi.fn(),
      });

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(client.previewErrors()).toEqual([message]);
      expect(client.storageFrom).not.toHaveBeenCalled();
      expect(previewMocks.createPostMediaPreview).not.toHaveBeenCalled();
    });

    // PostgREST answers an error as a plain object, which is what production throws.
    it('names the read when the error is PostgREST’s object, not an Error', async () => {
      const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
      const tables: Tables = { post_media: [coverRow()], posts: [creationPost()], generations: [ownCreation] };
      const client = createClient(tables, {
        claims: sweepClaims(tables),
        failing: ['generations'],
        failWith: { code: '57014', message: 'canceling statement due to statement timeout' },
      });

      await repairMediaPreviews(client.supabase as never, {
        batchSize: 10,
        invalidateShowcaseFeedAndRefreshEveryPage: vi.fn(),
      });

      expect(client.previewErrors()).toEqual([
        'Post media repair could not read the post’s creation: canceling statement due to statement timeout',
      ]);
      expect(client.storageFrom).not.toHaveBeenCalled();
    });
  });

  it('asks nothing more of a row in the post’s own folder', async () => {
    previewReady();
    const ownPath = `private-posts/${POST_ID}/0/upload.png`;
    const { summary, reads, download } = await sweep({
      post_media: [coverRow({ storage_path: ownPath })],
      posts: [creationPost({ generation_id: null })],
    });

    expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
    expect(download).toHaveBeenCalledWith(ownPath);
    expect(reads).not.toContain('generations');
    expect(reads).not.toContain('profiles');
  });

  describe('feed rendition of an NSFW creation’s clip', () => {
    const PRIVATE_CLIP = `private-posts/${CREATION_ID}/generated_clip.1a2b3c4d5e6f.mp4`;
    const clipRow = (overrides: Row = {}): Row => ({
      id: MEDIA_ID,
      post_id: POST_ID,
      storage_path: PRIVATE_CLIP,
      media_kind: 'video',
      content_type: 'video/mp4',
      preview_status: 'ready',
      rendition_status: 'pending',
      rendition_attempt_count: 0,
      ...overrides,
    });

    it('encodes it from the private bucket', async () => {
      renditionMocks.createPostMediaRendition.mockResolvedValue({
        status: 'ready' as const,
        renditionStoragePath: `private-posts/${CREATION_ID}/generated_clip.1a2b3c4d5e6f.feed.r1.mp4`,
        renditionBytes: 2_031_616,
        width: 610,
        height: 1280,
        durationSeconds: 11.4,
      });
      const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
      const client = createClient({
        post_media: [clipRow()],
        posts: [creationPost()],
        generations: [ownCreation],
      });

      const summary = await repairPostMediaRenditions(client.supabase as never);

      expect(client.renditionErrors()).toEqual([]);
      expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
      expect(client.storageFrom).toHaveBeenCalledWith('post_media');
      expect(client.download).toHaveBeenCalledWith(PRIVATE_CLIP);
    });

    it('refuses a clip under another creation’s id', async () => {
      const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
      const client = createClient({
        post_media: [clipRow({ storage_path: `private-posts/${OTHER_CREATION_ID}/private.mp4` })],
        posts: [creationPost()],
        generations: [ownCreation, { id: OTHER_CREATION_ID, user_id: STRANGER_ID }],
      });

      const summary = await repairPostMediaRenditions(client.supabase as never);

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(client.renditionErrors()).toEqual([REFUSAL]);
      expect(client.storageFrom).not.toHaveBeenCalled();
      expect(renditionMocks.createPostMediaRendition).not.toHaveBeenCalled();
    });
  });
});
