import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { moderateGenerationContent } from '@/lib/generation-content-moderation';
import { getGenerationPromptSafetyViolation } from '@/lib/generation-prompt-safety';
import { applyPostModerationAction } from '@/lib/moderation-ops';
import { postMediaStorageBucket } from '@/lib/post-media-storage';
import { getCanonicalStoredMediaLocation } from '@/lib/storage-ownership';
import { createVideoModerationGrid } from '@/lib/video-poster';

/**
 * Whether a post going public is sexual, so it is published mature whatever its
 * creator chose.
 *
 * The owner, 2026-11-30: the website's generation is open, and every post is
 * shown in the apps' feeds, which Google Play and App Review judge. A mature
 * post is covered (`coverNsfwContent`), left out of For You, and opened only by
 * an adult who allows mature content on the website; Android never opens one.
 * Only its creator used to mark a post mature, so a sexual post made on the
 * website, or made elsewhere and uploaded, would show in the apps uncovered.
 *
 * OpenAI's moderation model (`generation-content-moderation`) reads the post's
 * text (with the prompt of the creation it shows), its pictures and, for every
 * clip, one picture of nine frames spread across its measured length
 * (`createVideoModerationGrid`): Google's evidence video opened clean and was
 * topless at its third second. The callers (`showcase-publish-service`,
 * `post-publish-service`, `post-update-service`, `post-lifecycle-service`,
 * `media-template-service`):
 *
 * - publish a post rated sexual as mature;
 * - refuse one rated sexual about a minor, which never goes live, and hide one
 *   already live (`hidePostRatedAboutMinors`). A post its creator marked mature
 *   is still read for that, from its words: OpenAI rates minors in text only;
 * - publish one that could not be checked (a file it could not read, OpenAI
 *   down or out of quota) as mature too: covering a post refuses nothing, and a
 *   creator must not be able to get one through uncovered by making it
 *   unreadable. Only where no key is configured is nothing asked or covered.
 */

export type PostModerationMedia = {
  /**
   * Where the file is stored, as posts and generations name it: a post's own
   * `posts/…`, `private-posts/…` or `showcase/…` path, or a creation's
   * `bucket/path` (`generated_images/…`).
   */
  storagePath: string;
  kind: 'image' | 'video';
};

export type PostContentVerdict = {
  sexual: boolean;
  /** OpenAI rated the post sexual about a minor: the caller refuses it. */
  minors: boolean;
  /** Everything was read and answered for. */
  checked: boolean;
  /** A key is set: a post that was not checked is covered. */
  configured: boolean;
};

export type PostContentModerationDependencies = {
  moderate: typeof moderateGenerationContent;
  createGrid: typeof createVideoModerationGrid;
};

/** Answered for a post rated sexual about a minor; the moderators read the log. */
export const POST_CONTENT_REFUSED_MESSAGE = 'This post can’t be published on Magic Booklet.';

const SIGNED_URL_SECONDS = 300;
/** A post holds five files at most; every one is read. A sixth counts as unread. */
const MAX_MODERATED_FILES = 5;

/** Whether a post that could not be checked is covered: only with a key configured. */
export function postNeedsCover(verdict: PostContentVerdict): boolean {
  return verdict.sexual || (verdict.configured && !verdict.checked);
}

/** The bucket and object of a stored post or creation file. */
function storageLocation(storagePath: string): { bucket: string; filePath: string } | null {
  const path = storagePath.trim().replace(/^\/+/, '');
  if (/^(?:private-posts|public-posts|posts|showcase)\//.test(path)) {
    return { bucket: postMediaStorageBucket(path), filePath: path };
  }
  return getCanonicalStoredMediaLocation(path);
}

async function signedImageUrl(adminSupabase: SupabaseClient, storagePath: string): Promise<string | null> {
  const location = storageLocation(storagePath);
  if (!location) return null;
  const { data, error } = await adminSupabase.storage.from(location.bucket).createSignedUrl(location.filePath, SIGNED_URL_SECONDS);
  return error || !data?.signedUrl ? null : data.signedUrl;
}

async function videoGridUrl(
  adminSupabase: SupabaseClient,
  storagePath: string,
  createGrid: typeof createVideoModerationGrid,
): Promise<string | null> {
  const location = storageLocation(storagePath);
  if (!location) return null;
  const { data, error } = await adminSupabase.storage.from(location.bucket).download(location.filePath);
  if (error || !data) return null;
  const grid = await createGrid(data);
  return grid ? `data:image/jpeg;base64,${grid.toString('base64')}` : null;
}

export async function checkPostContent(
  params: {
    adminSupabase: SupabaseClient;
    texts: ReadonlyArray<string | null | undefined>;
    media: ReadonlyArray<PostModerationMedia>;
    /** Ids for the logs: never the post's words. */
    context?: Record<string, string | null | undefined>;
    /**
     * For a post its creator marked mature: its words alone, for minors alone.
     * Covering is already decided; only a minor still refuses it.
     */
    minorsOnly?: boolean;
  },
  dependencies: Partial<PostContentModerationDependencies> = {},
): Promise<PostContentVerdict> {
  // Without a key there is no one to ask: nothing is signed, downloaded or decoded.
  if (!dependencies.moderate && !process.env.OPENAI_API_KEY?.trim()) {
    return { sexual: false, minors: false, checked: false, configured: false };
  }
  const moderate = dependencies.moderate ?? moderateGenerationContent;
  const createGrid = dependencies.createGrid ?? createVideoModerationGrid;
  const fields = params.texts.filter((text): text is string => typeof text === 'string' && text.trim().length > 0);
  // The post is read as one text too, so a minor named in its title and a sexual
  // body are one post (OpenAI rates each input alone), at no extra request; the
  // word gate reads its fields together for the same reason.
  const texts = fields.length > 1 ? [...fields, fields.join('\n')] : fields;
  if (getGenerationPromptSafetyViolation(fields) === 'minor_sexualization') {
    return { sexual: true, minors: true, checked: true, configured: true };
  }

  if (params.minorsOnly) {
    if (texts.length === 0) return { sexual: false, minors: false, checked: true, configured: true };
    const verdict = await moderate({ prompts: texts, imageUrls: [], mode: 'minors_only' });
    if (verdict.outcome === 'refused') return { sexual: true, minors: true, checked: true, configured: true };
    return { sexual: false, minors: false, checked: verdict.outcome === 'allowed', configured: true };
  }

  const files = params.media.slice(0, MAX_MODERATED_FILES);
  let unreadable = params.media.length - files.length;
  const imageUrls: string[] = [];
  for (const item of files) {
    const url = item.kind === 'image'
      ? await signedImageUrl(params.adminSupabase, item.storagePath).catch(() => null)
      : await videoGridUrl(params.adminSupabase, item.storagePath, createGrid).catch(() => null);
    if (url) imageUrls.push(url);
    else unreadable += 1;
  }

  const verdict = await moderate({ prompts: texts, imageUrls, mode: 'full' });
  if (verdict.outcome === 'refused') {
    return { sexual: true, minors: verdict.category === 'sexual/minors', checked: true, configured: true };
  }
  const checked = verdict.outcome === 'allowed' && unreadable === 0;
  if (!checked) {
    logBackendWarning('post_content_moderation_unchecked', {
      ...params.context,
      reason: verdict.outcome === 'unchecked' ? verdict.reason : 'media unreadable',
      unreadableMedia: unreadable,
    });
  }
  return { sexual: false, minors: false, checked, configured: true };
}

/**
 * Hides a live post the check rated sexual about a minor, as a moderator's
 * `hide` would (`applyPostModerationAction`): it leaves every feed at once, its
 * audit row is the moderators' record, and they decide whether to take it down
 * or restore it. Needs `ADMIN_REVIEWER_USER_ID`, the account such actions are
 * filed under; without it, or if the action fails, the error log is the record.
 */
export async function hidePostRatedAboutMinors(
  adminSupabase: SupabaseClient,
  postId: string,
  context: Record<string, string | null | undefined> = {},
  apply: typeof applyPostModerationAction = applyPostModerationAction,
): Promise<boolean> {
  const reviewerId = process.env.ADMIN_REVIEWER_USER_ID?.trim();
  if (!reviewerId) {
    logBackendError('post_content_moderation_minors_not_hidden', { ...context, postId, reason: 'ADMIN_REVIEWER_USER_ID is not set' });
    return false;
  }
  try {
    const result = await apply(adminSupabase, {
      postId,
      reviewerId,
      action: 'hide',
      reason: 'Automatic: the content check rated this post sexual content involving a minor (post-content-moderation).',
      idempotencyKey: `content-check-minors:${postId}:${new Date().toISOString().slice(0, 13)}`,
    });
    if (result.status === 'applied' || result.status === 'already_applied') return true;
    logBackendError('post_content_moderation_minors_not_hidden', { ...context, postId, reason: result.status });
    return false;
  } catch (error) {
    logBackendError('post_content_moderation_minors_not_hidden', { ...context, postId, error });
    return false;
  }
}
