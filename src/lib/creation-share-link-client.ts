import { readJsonResponse } from '@/lib/read-json-response';
import { readExistingPostLink, SHARE_CREATION_LINK_FAILED } from '../../ugc-mobile/lib/post-publish-policy/post-visibility';

/**
 * "Share link" on a creation that has no post yet (owner, 2026-12-02): one request
 * makes a post of it shared by link ("Anyone with the link", stored `unlisted`), in
 * no feed, search or profile, that whoever holds the link can open and remix.
 *
 * It asks the route the composers publish through. No recipe and no inputs go with
 * it: the post is its creation, and its Remix is what the link hands over. The
 * server keeps the checks a post on show is held to (the content check, the safety
 * words) and none of the listing rules, which wait until the post goes public.
 */
export class CreationShareLinkError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'CreationShareLinkError';
    this.status = status;
  }
}

export async function requestCreationShareLink({
  generationId,
  title,
  accessToken,
  fetchImpl = fetch,
}: {
  generationId: string;
  /** The title the composer would suggest for it; the server keeps the creation's own where this is empty. */
  title: string | null | undefined;
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<{ postId: string; showcasePath: string }> {
  const trimmedTitle = title?.trim();
  const response = await fetchImpl('/api/showcase/publish', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      generationId,
      visibility: 'unlisted',
      ...(trimmedTitle ? { title: trimmedTitle } : {}),
      shareInputMediaForRemix: false,
      // Never over a post the creation already has: the card this sits on can be out of date.
      onlyIfUnposted: true,
    }),
  });
  const data = await readJsonResponse(response) as {
    success?: boolean;
    error?: string;
    postId?: string | null;
    visibility?: string;
    showcasePath?: string | null;
  };
  // The post it already has, where that post is on show: its link is what the press was for.
  const existing = readExistingPostLink(response.status, data);
  if (existing) return existing;
  if (!response.ok || data.success !== true) {
    throw new CreationShareLinkError(data.error || SHARE_CREATION_LINK_FAILED, response.status);
  }
  // Only a post shared by link has a link to hand out: any other answer made none.
  if (!data.postId || data.visibility !== 'unlisted') {
    throw new CreationShareLinkError(SHARE_CREATION_LINK_FAILED, response.status);
  }
  return { postId: data.postId, showcasePath: data.showcasePath || `/showcase/${data.postId}` };
}
