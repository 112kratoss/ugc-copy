import { describe, expect, it, vi } from 'vitest';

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
    });
  });

  it('sends no title where there is none to suggest, and builds the path from the post', async () => {
    const fetchImpl = vi.fn(async () => answer(200, { success: true, postId: 'post-2', visibility: 'unlisted' }));

    const result = await requestCreationShareLink({ generationId: 'gen-2', title: '  ', accessToken: 'token', fetchImpl });

    expect(result).toEqual({ postId: 'post-2', showcasePath: '/showcase/post-2' });
    expect(JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({
      generationId: 'gen-2',
      visibility: 'unlisted',
      shareInputMediaForRemix: false,
    });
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
