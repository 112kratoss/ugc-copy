import { QueryClient, type InfiniteData } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImmersiveSourceData } from '../lib/immersive-preview-source-data';
import { profileArchivedGenerationsQueryKey, profileFailedGenerationsQueryKey, selectFailedCreations } from '../lib/profile-media-query';
import type { GenerationListItem, GenerationListResponse, OwnerPostsResponse } from '../lib/types';
import {
  applyGenerationArchiveToCaches,
  applyPostVisibilityToCaches,
  patchPostVisibilityInCaches,
  refreshViewerMediaCaches,
  removeGenerationFromCaches,
} from '../lib/viewer-media-cache';

const USER = 'owner-1';
const LIBRARY = ['profile-generations', USER];
const PAGE_UPDATED_AT = Date.parse('2026-10-14T08:00:00.000Z');

function creation(id: string, createdAt: string, overrides: Partial<GenerationListItem> = {}): GenerationListItem {
  return {
    id,
    output_url: `https://cdn.test/${id}.png`,
    status: 'succeeded',
    created_at: createdAt,
    model: 'image-model',
    category: 'image',
    archived_at: null,
    ...overrides,
  };
}

/** Two loaded pages, newest first, the second holding the creation a reader scrolled to. */
const firstPage = (): GenerationListResponse => ({
  generations: [creation('new-1', '2026-10-14T07:00:00.000Z'), creation('new-2', '2026-10-14T06:00:00.000Z')],
  pagination: { limit: 24, hasMore: true, nextCursor: '24' },
});
const secondPage = (): GenerationListResponse => ({
  generations: [creation('old-1', '2026-10-01T07:00:00.000Z'), creation('card-40', '2026-10-01T06:00:00.000Z')],
  pagination: { limit: 24, hasMore: false, nextCursor: null },
});

let queryClient: QueryClient;
const api = {
  listGenerations: vi.fn(async () => firstPage()),
  listOwnerPosts: vi.fn(),
  getSavedMedia: vi.fn(),
};

function seed() {
  queryClient.setQueryData<InfiniteData<GenerationListResponse, string | null>>(
    LIBRARY,
    { pages: [firstPage(), secondPage()], pageParams: [null, '24'] },
    { updatedAt: PAGE_UPDATED_AT }
  );
  // The card a reel opened from an alert loaded for itself, and a creation a
  // screen looked up on its own.
  queryClient.setQueryData<ImmersiveSourceData>(
    ['immersive-preview-source', 'studio-creations', USER, 'card-40', '', '', false, ''],
    { generations: [creation('card-40', '2026-10-01T06:00:00.000Z')] },
    { updatedAt: PAGE_UPDATED_AT }
  );
  queryClient.setQueryData(
    ['profile-library-selection', 'profile-creations', USER, 'card-40'],
    creation('card-40', '2026-10-01T06:00:00.000Z'),
    { updatedAt: PAGE_UPDATED_AT }
  );
  queryClient.setQueryData(['showcase-feed', 'for-you', USER], { pages: [], pageParams: [] });
  queryClient.setQueryData(['profile', USER], { id: USER });
}

const libraryIds = () => queryClient.getQueryData<InfiniteData<GenerationListResponse>>(LIBRARY)?.pages
  .map((page) => page.generations.map((item) => item.id));
const archivedAtOf = (id: string) => queryClient.getQueryData<InfiniteData<GenerationListResponse>>(LIBRARY)?.pages
  .flatMap((page) => page.generations)
  .find((item) => item.id === id)?.archived_at;

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  api.listGenerations.mockClear();
  seed();
});

afterEach(() => {
  queryClient.clear();
});

describe('an archived or restored creation', () => {
  // Archiving card 40 cut every library to its first 24 and read every page
  // of Explore and Home again (audit 01-8).
  it('changes in the page it is on, and every loaded page stays', async () => {
    await applyGenerationArchiveToCaches({
      api, queryClient, userId: USER, generationId: 'card-40', archivedAt: '2026-10-14T09:00:00.000Z',
    });

    expect(libraryIds()).toEqual([['new-1', 'new-2'], ['old-1', 'card-40']]);
    expect(archivedAtOf('card-40')).toBe('2026-10-14T09:00:00.000Z');
    expect(archivedAtOf('old-1')).toBeNull();
  });

  it('is written into the window a reel loaded for itself and into a creation looked up on its own', async () => {
    await applyGenerationArchiveToCaches({
      api, queryClient, userId: USER, generationId: 'card-40', archivedAt: '2026-10-14T09:00:00.000Z',
    });

    const [, source] = queryClient.getQueriesData<ImmersiveSourceData>({ queryKey: ['immersive-preview-source'] })[0];
    expect(source?.generations?.[0].archived_at).toBe('2026-10-14T09:00:00.000Z');
    expect(queryClient.getQueryData<GenerationListItem>(['profile-library-selection', 'profile-creations', USER, 'card-40'])?.archived_at)
      .toBe('2026-10-14T09:00:00.000Z');
    // Patching one row does not make the rest of a window fresh.
    expect(queryClient.getQueriesData({ queryKey: ['immersive-preview-source'] })
      .map(([key]) => queryClient.getQueryState(key)?.dataUpdatedAt)).toEqual([PAGE_UPDATED_AT]);
  });

  it("reads only the library's first page again, and the profile's counts, and no feed", async () => {
    await applyGenerationArchiveToCaches({
      api, queryClient, userId: USER, generationId: 'card-40', archivedAt: '2026-10-14T09:00:00.000Z',
    });

    expect(api.listGenerations.mock.calls).toEqual([[true, { limit: 24 }]]);
    expect(api.listOwnerPosts).not.toHaveBeenCalled();
    expect(api.getSavedMedia).not.toHaveBeenCalled();
    expect(queryClient.getQueryState(['profile', USER])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['showcase-feed', 'for-you', USER])?.isInvalidated).toBe(false);
    expect(queryClient.getQueriesData({ queryKey: ['immersive-preview-source'] })
      .every(([key]) => !queryClient.getQueryState(key)?.isInvalidated)).toBe(true);
  });

  it('comes back from a restore the same way', async () => {
    await applyGenerationArchiveToCaches({
      api, queryClient, userId: USER, generationId: 'card-40', archivedAt: '2026-10-14T09:00:00.000Z',
    });
    await applyGenerationArchiveToCaches({ api, queryClient, userId: USER, generationId: 'card-40', archivedAt: null });

    expect(archivedAtOf('card-40')).toBeNull();
    expect(libraryIds()).toEqual([['new-1', 'new-2'], ['old-1', 'card-40']]);
  });

  it('keeps the change in the pages when the first page cannot be read again', async () => {
    api.listGenerations.mockRejectedValueOnce(new Error('Network request failed'));

    await applyGenerationArchiveToCaches({
      api, queryClient, userId: USER, generationId: 'card-40', archivedAt: '2026-10-14T09:00:00.000Z',
    });

    expect(archivedAtOf('card-40')).toBe('2026-10-14T09:00:00.000Z');
  });
});

describe('a deleted creation', () => {
  it('leaves every cache that lists it, the pages around it staying put', () => {
    queryClient.setQueryData(['owner-generation-details', USER, 'card-40'], creation('card-40', '2026-10-01T06:00:00.000Z'));

    removeGenerationFromCaches(queryClient, USER, 'card-40');

    expect(libraryIds()).toEqual([['new-1', 'new-2'], ['old-1']]);
    const [, source] = queryClient.getQueriesData<ImmersiveSourceData>({ queryKey: ['immersive-preview-source'] })[0];
    expect(source?.generations).toEqual([]);
    expect(queryClient.getQueryData(['profile-library-selection', 'profile-creations', USER, 'card-40'])).toBeNull();
    expect(queryClient.getQueryState(['owner-generation-details', USER, 'card-40'])).toBeUndefined();
    expect(api.listGenerations).not.toHaveBeenCalled();
  });

  it('is known gone to the lookup a screen opened on it makes, which then asks the server nothing', () => {
    queryClient.removeQueries({ queryKey: ['profile-library-selection'] });

    removeGenerationFromCaches(queryClient, USER, 'card-40');

    const lookup = queryClient.getQueryState(['profile-library-selection', 'profile-creations', USER, 'card-40']);
    expect(lookup).toMatchObject({ status: 'success', data: null });
  });

  it('leaves other people and other creations alone', () => {
    removeGenerationFromCaches(queryClient, USER, 'not-listed');

    expect(libraryIds()).toEqual([['new-1', 'new-2'], ['old-1', 'card-40']]);
    expect(queryClient.getQueryState(LIBRARY)?.dataUpdatedAt).toBe(PAGE_UPDATED_AT);
  });
});

describe("the Failed scope's pages", () => {
  const FAILED = profileFailedGenerationsQueryKey(USER);
  const failure = (id: string, createdAt: string) => creation(id, createdAt, { status: 'failed', output_url: null });
  const failedPages = (): InfiniteData<GenerationListResponse, string | null> => ({
    pages: [
      { generations: [failure('failed-1', '2026-10-14T05:00:00.000Z')], pagination: { limit: 24, hasMore: true, nextCursor: '24' } },
      { generations: [failure('failed-25', '2026-09-01T05:00:00.000Z')], pagination: { limit: 24, hasMore: false, nextCursor: null } },
    ],
    pageParams: [null, '24'],
  });
  const failedIds = () => selectFailedCreations(
    queryClient.getQueryData<InfiniteData<GenerationListResponse>>(FAILED)?.pages.flatMap((page) => page.generations) ?? [],
  ).map((item) => item.id);

  beforeEach(() => {
    api.listGenerations.mockImplementation(async (_includeArchived?: boolean, options?: { status?: string }) => (
      options?.status === 'failed' ? failedPages().pages[0] : firstPage()
    ));
    queryClient.setQueryData(FAILED, failedPages(), { updatedAt: PAGE_UPDATED_AT });
  });

  afterEach(() => {
    api.listGenerations.mockImplementation(async () => firstPage());
  });

  it('lose a failure archived from them, the pages around it staying put', async () => {
    await applyGenerationArchiveToCaches({
      api, queryClient, userId: USER, generationId: 'failed-25', archivedAt: '2026-10-14T09:00:00.000Z',
    });

    expect(failedIds()).toEqual(['failed-1']);
    expect(queryClient.getQueryData<InfiniteData<GenerationListResponse>>(FAILED)?.pages).toHaveLength(2);
  });

  it('read their first page again after an archive or a restore, which can bring a failure back', async () => {
    await applyGenerationArchiveToCaches({ api, queryClient, userId: USER, generationId: 'failed-25', archivedAt: null });

    expect(api.listGenerations.mock.calls).toEqual([[true, { limit: 24 }], [false, { limit: 24, status: 'failed' }]]);
  });

  it('are not read for a reader who never opened the scope', async () => {
    queryClient.removeQueries({ queryKey: FAILED });

    await applyGenerationArchiveToCaches({
      api, queryClient, userId: USER, generationId: 'card-40', archivedAt: '2026-10-14T09:00:00.000Z',
    });

    expect(api.listGenerations.mock.calls).toEqual([[true, { limit: 24 }]]);
    expect(queryClient.getQueryState(FAILED)).toBeUndefined();
  });

  it('lose a deleted failure', () => {
    removeGenerationFromCaches(queryClient, USER, 'failed-25');

    expect(failedIds()).toEqual(['failed-1']);
    expect(api.listGenerations).not.toHaveBeenCalled();
  });

  it('collapse to their first page and are read again with every profile library', async () => {
    await refreshViewerMediaCaches(queryClient, USER);

    expect(queryClient.getQueryData<InfiniteData<GenerationListResponse>>(FAILED)?.pages).toHaveLength(1);
    expect(queryClient.getQueryState(FAILED)?.isInvalidated).toBe(true);
  });
});

describe("the Archived scope's pages", () => {
  const ARCHIVED = profileArchivedGenerationsQueryKey(USER);
  const archivedAt = '2026-10-10T09:00:00.000Z';
  const put = (id: string, createdAt: string) => creation(id, createdAt, { archived_at: archivedAt });
  // Two loaded pages of archived runs, the next one starting at the 48th.
  const archivedPages = (): InfiniteData<GenerationListResponse, string | null> => ({
    pages: [
      { generations: [put('put-1', '2026-10-13T05:00:00.000Z'), put('put-2', '2026-10-05T05:00:00.000Z')], pagination: { limit: 24, hasMore: true, nextCursor: '24' } },
      { generations: [put('put-25', '2026-09-20T05:00:00.000Z'), put('put-26', '2026-09-01T05:00:00.000Z')], pagination: { limit: 24, hasMore: true, nextCursor: '48' } },
    ],
    pageParams: [null, '24'],
  });
  const archivedData = () => queryClient.getQueryData<InfiniteData<GenerationListResponse, string | null>>(ARCHIVED);
  const archivedIds = () => archivedData()?.pages.flatMap((page) => page.generations).map((item) => item.id);
  const shownIds = () => archivedData()?.pages.flatMap((page) => page.generations)
    .filter((item) => Boolean(item.archived_at)).map((item) => item.id);
  const nextCursor = () => archivedData()?.pages.at(-1)?.pagination?.nextCursor;

  beforeEach(() => {
    api.listGenerations.mockImplementation(async (_includeArchived?: boolean, options?: { archived?: string }) => (
      options?.archived === 'only' ? archivedPages().pages[0] : firstPage()
    ));
    queryClient.setQueryData(ARCHIVED, archivedPages(), { updatedAt: PAGE_UPDATED_AT });
  });

  afterEach(() => {
    api.listGenerations.mockImplementation(async () => firstPage());
  });

  it('take a creation archived anew in at its place, from the library page that held it, and read their first page again', async () => {
    await applyGenerationArchiveToCaches({
      api, queryClient, userId: USER, generationId: 'card-40', archivedAt: '2026-10-14T09:00:00.000Z',
    });

    // Card 40 was made on 1 October: after the first page, at the head of the second.
    expect(archivedIds()).toEqual(['put-1', 'put-2', 'card-40', 'put-25', 'put-26']);
    expect(archivedData()?.pages[1].generations[0]).toMatchObject({ id: 'card-40', archived_at: '2026-10-14T09:00:00.000Z' });
    expect(nextCursor()).toBe('49');
    expect(api.listGenerations.mock.calls).toEqual(expect.arrayContaining([[true, { limit: 24, archived: 'only' }]]));
  });

  it('keep a restored creation where it was, out of the scope, the next page starting one earlier, and read nothing for it', async () => {
    await applyGenerationArchiveToCaches({ api, queryClient, userId: USER, generationId: 'put-25', archivedAt: null });

    expect(archivedIds()).toEqual(['put-1', 'put-2', 'put-25', 'put-26']);
    expect(shownIds()).toEqual(['put-1', 'put-2', 'put-26']);
    expect(nextCursor()).toBe('47');
    expect(api.listGenerations.mock.calls).not.toContainEqual([true, { limit: 24, archived: 'only' }]);
  });

  it('lose a deleted creation, the next page starting one earlier', () => {
    removeGenerationFromCaches(queryClient, USER, 'put-2');

    expect(archivedIds()).toEqual(['put-1', 'put-25', 'put-26']);
    expect(nextCursor()).toBe('47');
    expect(api.listGenerations).not.toHaveBeenCalled();
    // Taking one row out does not make the rest fresh.
    expect(queryClient.getQueryState(ARCHIVED)?.dataUpdatedAt).toBe(PAGE_UPDATED_AT);
  });

  it('are not read or written for a reader who never opened the scope', async () => {
    queryClient.removeQueries({ queryKey: ARCHIVED });

    await applyGenerationArchiveToCaches({
      api, queryClient, userId: USER, generationId: 'card-40', archivedAt: '2026-10-14T09:00:00.000Z',
    });

    expect(api.listGenerations.mock.calls).toEqual([[true, { limit: 24 }]]);
    expect(queryClient.getQueryState(ARCHIVED)).toBeUndefined();
  });

  it('collapse to their first page and are read again with every profile library', async () => {
    await refreshViewerMediaCaches(queryClient, USER);

    expect(archivedData()?.pages).toHaveLength(1);
    expect(queryClient.getQueryState(ARCHIVED)?.isInvalidated).toBe(true);
  });

  it("carry a linked post's new visibility, as the library's pages do", async () => {
    queryClient.setQueryData(ARCHIVED, {
      ...archivedPages(),
      pages: [{ generations: [put('put-1', '2026-10-13T05:00:00.000Z')].map((item) => ({ ...item, linked_post_id: 'post-1', linked_post_visibility: 'public' })) }],
    });

    await applyPostVisibilityToCaches(queryClient, USER, 'post-1', 'private');

    expect(archivedData()?.pages[0].generations[0].linked_post_visibility).toBe('private');
  });
});

describe("a post's new visibility in the loaded Posts pages", () => {
  const POSTS = ['profile-owner-posts', USER];
  const ownerPost = (id: string, visibility: string, extra: Record<string, unknown> = {}) => ({
    id,
    title: id,
    visibility,
    mediaUrl: null,
    mediaKind: null,
    bundle: null,
    publicPath: visibility === 'private' ? null : `/showcase/${id}`,
    ...extra,
  });
  const seedPosts = (posts: ReturnType<typeof ownerPost>[]) => queryClient.setQueryData(
    POSTS,
    { pages: [{ posts }], pageParams: [null] },
    { updatedAt: PAGE_UPDATED_AT }
  );
  const cachedPost = (id: string) => queryClient.getQueryData<InfiniteData<OwnerPostsResponse>>(POSTS)?.pages
    .flatMap((page) => page.posts)
    .find((post) => post.id === id);

  // Found on the iPhone, 2026-12-04: a private post made link-only kept no link in the cache, so
  // its Share opened the editor on Public (the make-public path) until the library was read again.
  it.each(['unlisted', 'public'])('gives a private post made %s its link at once, as the server would', async (visibility) => {
    seedPosts([ownerPost('post-1', 'private'), ownerPost('post-2', 'private')]);

    await applyPostVisibilityToCaches(queryClient, USER, 'post-1', visibility);

    expect(cachedPost('post-1')).toMatchObject({ visibility, publicPath: '/showcase/post-1' });
    expect(cachedPost('post-2')).toMatchObject({ visibility: 'private', publicPath: null });
  });

  it('takes the link from a post made private, so Share sends no link that opens nothing', async () => {
    seedPosts([ownerPost('post-1', 'unlisted')]);

    await applyPostVisibilityToCaches(queryClient, USER, 'post-1', 'private');

    expect(cachedPost('post-1')).toMatchObject({ visibility: 'private', publicPath: null });
  });

  it('gives an archived post no link whatever it is set to', async () => {
    seedPosts([ownerPost('post-1', 'private', { archivedAt: '2026-12-01T00:00:00.000Z' })]);

    await applyPostVisibilityToCaches(queryClient, USER, 'post-1', 'unlisted');

    expect(cachedPost('post-1')).toMatchObject({ visibility: 'unlisted', publicPath: null });
  });

  // The review of the first fix (2026-12-04): three more caches draw the post, and none was written.
  it('reaches a post a screen looked up on its own, which is drawn from that lookup for the visit', () => {
    const LOOKUP = ['profile-library-selection', 'profile-posts', USER, 'post-1'];
    const OTHER = ['profile-library-selection', 'profile-posts', USER, 'post-2'];
    queryClient.setQueryData(LOOKUP, ownerPost('post-1', 'private'), { updatedAt: PAGE_UPDATED_AT });
    queryClient.setQueryData(OTHER, ownerPost('post-2', 'private'), { updatedAt: PAGE_UPDATED_AT });

    patchPostVisibilityInCaches(queryClient, USER, 'post-1', 'unlisted');

    expect(queryClient.getQueryData(LOOKUP)).toMatchObject({ visibility: 'unlisted', publicPath: '/showcase/post-1' });
    expect(queryClient.getQueryData(OTHER)).toMatchObject({ visibility: 'private', publicPath: null });
    expect(queryClient.getQueryState(LOOKUP)?.dataUpdatedAt).toBe(PAGE_UPDATED_AT);
  });

  it("reaches a looked-up creation's linked post, and leaves a lookup that found nothing alone", () => {
    const LOOKUP = ['profile-library-selection', 'profile-creations', USER, 'card-40'];
    const GONE = ['profile-library-selection', 'profile-creations', USER, 'gone-1'];
    queryClient.setQueryData(
      LOOKUP,
      creation('card-40', '2026-10-01T06:00:00.000Z', { linked_post_id: 'post-1', linked_post_visibility: 'private' }),
      { updatedAt: PAGE_UPDATED_AT }
    );
    queryClient.setQueryData(GONE, null);

    patchPostVisibilityInCaches(queryClient, USER, 'post-1', 'unlisted');

    expect(queryClient.getQueryData(LOOKUP)).toMatchObject({ id: 'card-40', linked_post_visibility: 'unlisted' });
    expect(queryClient.getQueryData(GONE)).toBeNull();
  });

  it("reaches the post page's own read of the post, in both directions", () => {
    const PAGE = ['owner-text-post', 'post-1', USER];
    queryClient.setQueryData(PAGE, { success: true, post: ownerPost('post-1', 'unlisted') }, { updatedAt: PAGE_UPDATED_AT });

    patchPostVisibilityInCaches(queryClient, USER, 'post-1', 'private');
    expect(queryClient.getQueryData(PAGE)).toMatchObject({ success: true, post: { visibility: 'private', publicPath: null } });

    patchPostVisibilityInCaches(queryClient, USER, 'post-1', 'public');
    expect(queryClient.getQueryData(PAGE)).toMatchObject({ post: { visibility: 'public', publicPath: '/showcase/post-1' } });
  });

  // The second review (2026-12-04): a write by hand clears a stale mark, and with it the read the
  // post page owed an edit saved while the page was off screen.
  it('keeps a cache marked stale marked stale', async () => {
    const PAGE = ['owner-text-post', 'post-1', USER];
    queryClient.setQueryData(PAGE, { success: true, post: ownerPost('post-1', 'private') }, { updatedAt: PAGE_UPDATED_AT });
    await queryClient.invalidateQueries({ queryKey: PAGE, refetchType: 'none' });
    seedPosts([ownerPost('post-1', 'private')]);

    patchPostVisibilityInCaches(queryClient, USER, 'post-1', 'unlisted');

    expect(queryClient.getQueryData(PAGE)).toMatchObject({ post: { visibility: 'unlisted' } });
    expect(queryClient.getQueryState(PAGE)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(PAGE)?.dataUpdatedAt).toBe(PAGE_UPDATED_AT);
    // One that was not marked stays unmarked.
    expect(queryClient.getQueryState(POSTS)?.isInvalidated).toBe(false);
  });

  it("reaches a creation in a reel's own window, whose post may be on no loaded page", () => {
    const WINDOW = ['immersive-preview-source', 'studio-creations', USER, 'card-40', '', '', false, ''];
    queryClient.setQueryData<ImmersiveSourceData>(
      WINDOW,
      {
        generations: [
          creation('card-40', '2026-10-01T06:00:00.000Z', { linked_post_id: 'post-1', linked_post_visibility: 'private' }),
          creation('card-41', '2026-10-01T05:00:00.000Z', { linked_post_id: 'post-2', linked_post_visibility: 'private' }),
        ],
      } as ImmersiveSourceData,
      { updatedAt: PAGE_UPDATED_AT }
    );

    patchPostVisibilityInCaches(queryClient, USER, 'post-1', 'unlisted');

    const source = queryClient.getQueryData<ImmersiveSourceData>(WINDOW);
    expect(source?.generations?.map((item) => item.linked_post_visibility)).toEqual(['unlisted', 'private']);
    expect(queryClient.getQueryState(WINDOW)?.dataUpdatedAt).toBe(PAGE_UPDATED_AT);
  });

  it('writes nothing into a cache that was never read', () => {
    patchPostVisibilityInCaches(queryClient, USER, 'post-1', 'unlisted');

    expect(queryClient.getQueryData(POSTS)).toBeUndefined();
    expect(queryClient.getQueryData(['owner-text-post', 'post-1', USER])).toBeUndefined();
    expect(queryClient.getQueryData(['profile-library-selection', 'profile-posts', USER, 'post-1'])).toBeUndefined();
  });
});
