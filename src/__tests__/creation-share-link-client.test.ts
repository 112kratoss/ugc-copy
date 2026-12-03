import { describe, expect, it, vi } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { CreationShareLinkError, requestCreationShareLink } from '@/lib/creation-share-link-client';

function answer(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('requestCreationShareLink', () => {
  // "Share link" on a creation with no post (owner, 2026-12-02): one request makes
  // a post shared by link, under the title the composer would have suggested.
  it('asks publish for a post shared by link and answers the path its link opens', async () => {
    const fetchImpl = vi.fn(async () => answer(200, {
      success: true,
      postId: 'post-1',
      visibility: 'unlisted',
      showcasePath: '/showcase/post-1',
    }));

    const result = await requestCreationShareLink({
      generationId: 'gen-1',
      title: 'Lantern at dusk',
      accessToken: 'token',
      fetchImpl,
    });

    expect(result).toEqual({ postId: 'post-1', showcasePath: '/showcase/post-1' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/showcase/publish');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token', 'Content-Type': 'application/json' });
    // No recipe and no inputs: the post is its creation, and Remix is what the link hands over.
    expect(JSON.parse(String(init.body))).toEqual({
      generationId: 'gen-1',
      visibility: 'unlisted',
      title: 'Lantern at dusk',
      shareInputMediaForRemix: false,
      // Never over a post the creation already has (PR 1020's max review, 2026-12-03).
      onlyIfUnposted: true,
    });
  });

  // The app's Share link sends and reads the same (`ugc-mobile/lib/creation-share-link.ts`).
  it('sends and reads what the shared contract documents', async () => {
    const documented = mobileApiContract.endpoints.publishGeneration.sharedByLink;
    const fetchImpl = vi.fn(async () => answer(200, documented.response));

    const result = await requestCreationShareLink({
      generationId: documented.request.generationId,
      title: documented.request.title,
      accessToken: 'token',
      fetchImpl,
    });

    expect(JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual(documented.request);
    expect(result).toEqual({ postId: documented.response.postId, showcasePath: documented.response.showcasePath });
  });

  it('sends no title where there is none to suggest, and builds the path from the post', async () => {
    const fetchImpl = vi.fn(async () => answer(200, { success: true, postId: 'post-2', visibility: 'unlisted' }));

    const result = await requestCreationShareLink({ generationId: 'gen-2', title: '  ', accessToken: 'token', fetchImpl });

    expect(result).toEqual({ postId: 'post-2', showcasePath: '/showcase/post-2' });
    expect(JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({
      generationId: 'gen-2',
      visibility: 'unlisted',
      shareInputMediaForRemix: false,
      onlyIfUnposted: true,
    });
  });

  // A card can read unposted when it is not. The server writes nothing over the post that is
  // there, and where that post is on show its link is what the press was for.
  it('hands out the link of a post the creation already has, where it is on show', async () => {
    const documented = mobileApiContract.endpoints.publishGeneration.sharedByLink.alreadyPosted;
    const fetchImpl = vi.fn(async () => answer(documented.status, documented.response));

    await expect(requestCreationShareLink({ generationId: 'gen-5', title: null, accessToken: 'token', fetchImpl }))
      .resolves.toEqual({ postId: documented.response.postId, showcasePath: documented.response.showcasePath });
  });

  it('says so where the post it already has is not on show', async () => {
    const documented = mobileApiContract.endpoints.publishGeneration.sharedByLink.alreadyPosted;
    const fetchImpl = vi.fn(async () => answer(documented.status, documented.notOnShow));

    await expect(requestCreationShareLink({ generationId: 'gen-5', title: null, accessToken: 'token', fetchImpl }))
      .rejects.toMatchObject({ name: 'CreationShareLinkError', message: documented.notOnShow.error, status: 409 });
  });

  it('throws the server’s words on a refusal', async () => {
    const fetchImpl = vi.fn(async () => answer(400, { error: 'This post cannot be shared.' }));

    await expect(requestCreationShareLink({ generationId: 'gen-3', title: null, accessToken: 'token', fetchImpl }))
      .rejects.toMatchObject({ name: 'CreationShareLinkError', message: 'This post cannot be shared.', status: 400 });
  });

  // An answer that is not a post shared by link has no link to hand out.
  it.each([
    ['saved private', { success: true, postId: 'post-4', visibility: 'private' }],
    ['with no post', { success: true, visibility: 'unlisted' }],
    ['that is not JSON', '<html>502</html>'],
  ])('throws on an answer %s', async (_name, body) => {
    const fetchImpl = vi.fn(async () => (typeof body === 'string'
      ? new Response(body, { status: 502 })
      : answer(200, body)));

    await expect(requestCreationShareLink({ generationId: 'gen-4', title: null, accessToken: 'token', fetchImpl }))
      .rejects.toBeInstanceOf(CreationShareLinkError);
  });
});
