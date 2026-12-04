import { describe, expect, it, vi } from 'vitest';

const cacheMocks = vi.hoisted(() => ({
  SHOWCASE_FEED_CACHE_TAG: 'showcase-feed:v2',
  invalidateShowcaseFeedCache: vi.fn(),
}));

vi.mock('@/lib/showcase-feed-cache', () => cacheMocks);

import { getPostResourceBundleForRoute } from '@/lib/post-resource-bundle-route-service';
import type { PostResourceBundleDetail } from '@/lib/post-resource-bundles-server';
import mobileApiContract from '../../contracts/mobile-api-v1.json';






describe('getPostResourceBundleForRoute', () => {
  it('loads bundle detail with viewer and country context', async () => {
    const bundleDetail = {
      id: 'bundle-1',
      accessMode: 'free',
    } as unknown as PostResourceBundleDetail;
    const getDetailByPostId = vi.fn(async () => bundleDetail);

    const result = await getPostResourceBundleForRoute({
      postId: 'post-1',
      viewerUserId: 'viewer-1',
      countryCode: 'IN',
      getDetailByPostId,
    });

    expect(result).toEqual({
      ok: true,
      body: {
        success: true,
        bundle: bundleDetail,
      },
    });
    expect(getDetailByPostId).toHaveBeenCalledWith('post-1', {
      viewerUserId: 'viewer-1',
      countryCode: 'IN',
      reachedByPostId: true,
    });
  });

  // Decision D5: a recipe on a post shared by link is read by its post id, and
  // its answer is marked so the adapter never lets it be stored.
  it('marks the answer of a recipe whose post is shared by link, and no other', async () => {
    const documented = mobileApiContract.endpoints.getPostResourceBundle.responseVariants.sharedByLink.bundle;
    const byLink = { id: 'bundle-link', ...documented } as unknown as PostResourceBundleDetail;

    const shared = await getPostResourceBundleForRoute({
      postId: 'post-link',
      viewerUserId: null,
      countryCode: null,
      getDetailByPostId: vi.fn(async () => byLink),
    });
    expect(shared).toEqual({ ok: true, body: { success: true, bundle: byLink }, sharedByLink: true });

    for (const visibility of ['public', 'private'] as const) {
      const other = { ...byLink, post: { ...byLink.post, visibility } } as unknown as PostResourceBundleDetail;
      const result = await getPostResourceBundleForRoute({
        postId: 'post-link',
        viewerUserId: null,
        countryCode: null,
        getDetailByPostId: vi.fn(async () => other),
      });
      expect(result).toEqual({ ok: true, body: { success: true, bundle: other } });
    }
  });

  it('answers a recipe the read does not return as not found, a link-only one off show included', async () => {
    const result = await getPostResourceBundleForRoute({
      postId: 'post-link',
      viewerUserId: null,
      countryCode: null,
      getDetailByPostId: vi.fn(async () => null),
    });
    expect(result).toEqual({ ok: false, status: 404, body: { error: 'Resource bundle not found.' } });
  });
});
