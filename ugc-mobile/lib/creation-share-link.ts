import type { MagicbookletApiClient } from '@/lib/api-client';

import { suggestCreationPostTitle } from './post-publish-policy/post-publish-policy';
import type { PlatformOSType, ShareContent } from 'react-native';

import { readExistingPostLink, SHARE_CREATION_LINK_FAILED } from './post-publish-policy/post-visibility';
import { shareLinkContent } from './share-sheet-content';

/**
 * What the share sheet is given: the link alone, on both platforms. The reel's item has no post
 * title yet (its own falls back to the creation's prompt), and Android puts a share's title in the
 * message, so naming it sent an untitled creation's whole prompt, a paid version's included, into
 * the chat above the link. The link's own preview carries the post's title and picture.
 */
export function creationShareLinkSheetContent(url: string, os: PlatformOSType): ShareContent {
  return shareLinkContent({ title: '', url }, os);
}

/**
 * "Share link" on a creation that has no post yet (owner, 2026-12-02): one press
 * makes a post of it shared by link ("Anyone with the link", stored `unlisted`), in
 * no feed, search or profile, that whoever holds the link can open and remix. The
 * web's half is `src/lib/creation-share-link-client.ts`.
 *
 * It asks the route the composer publishes through. No recipe and no inputs go
 * with it: the post is its creation, and its Remix is what the link hands over.
 */

/** What a creation's post title is suggested from, kept on the reel's item for this. */
export interface CreationPostTitleSource {
  /** The creation's own title, where it was given one. */
  title: string | null;
  prompt: string | null;
  model: string | null;
  category: string | null;
  creationMode: string | null;
}

/** The longest title a post takes (`TITLE_MAX_LENGTH` in the composer's view model). */
const POST_TITLE_MAX_LENGTH = 100;

/**
 * The title the post goes out under: the creation's own, else what the composer
 * would suggest for a post with no recipe (`getCreationPostTitleSuggestion`).
 */
export function creationShareLinkTitle(source: CreationPostTitleSource): string {
  const own = source.title?.trim().slice(0, POST_TITLE_MAX_LENGTH);
  if (own) return own;
  return suggestCreationPostTitle({
    prompt: source.prompt,
    model: source.model,
    category: source.category,
    creationMode: source.creationMode,
    promptPrivate: false,
  }).title;
}

export async function shareCreationByLink({
  api,
  generationId,
  titleSource,
}: {
  api: Pick<MagicbookletApiClient, 'publishGeneration'>;
  generationId: string;
  /** Null where the item was not built from a creation's own row: the server keeps the creation's title. */
  titleSource: CreationPostTitleSource | null | undefined;
}): Promise<{ postId: string; showcasePath: string }> {
  const title = titleSource ? creationShareLinkTitle(titleSource) : '';
  let response: Awaited<ReturnType<typeof api.publishGeneration>>;
  try {
    response = await api.publishGeneration({
      generationId,
      visibility: 'unlisted',
      ...(title ? { title } : {}),
      shareInputMediaForRemix: false,
      // Never over a post the creation already has: the card this sits on can be out of date.
      onlyIfUnposted: true,
    });
  } catch (error) {
    // The post it already has, where that post is on show: its link is what the press was for.
    const refusal = error as { status?: unknown; details?: unknown } | null;
    const existing = readExistingPostLink(typeof refusal?.status === 'number' ? refusal.status : 0, refusal?.details);
    if (existing) return existing;
    throw error;
  }
  // Only a post shared by link has a link to hand out: any other answer made none.
  if (!response.postId || response.visibility !== 'unlisted') {
    throw new Error(SHARE_CREATION_LINK_FAILED);
  }
  return { postId: response.postId, showcasePath: response.showcasePath || `/showcase/${response.postId}` };
}
