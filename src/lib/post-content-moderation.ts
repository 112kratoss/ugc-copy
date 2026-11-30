import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendWarning } from '@/lib/backend-logger';
import { moderateGenerationContent } from '@/lib/generation-content-moderation';
import { postMediaStorageBucket } from '@/lib/post-media-storage';
import { getCanonicalStoredMediaLocation } from '@/lib/storage-ownership';
import { createVideoModerationFrames } from '@/lib/video-poster';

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
 * text and pictures and, for a clip, frames across its opening seconds: Google's
 * evidence video opened clean and was topless at its third second. A post it
 * rates sexual, or sexual about a minor, is mature. One it could not check is
 * published as its creator chose and logged; a post should not wait on OpenAI.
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
  /** OpenAI rated the text sexual about a minor; the post also goes to the moderators' log. */
  minors: boolean;
  checked: boolean;
};

export type PostContentModerationDependencies = {
  moderate: typeof moderateGenerationContent;
  createFrames: typeof createVideoModerationFrames;
};

const SIGNED_URL_SECONDS = 300;
const MAX_MODERATED_VIDEOS = 2;

/** The bucket and object of a stored post or creation file. */
function storageLocation(storagePath: string): { bucket: string; filePath: string } | null {
  const path = storagePath.trim().replace(/^\/+/, '');
  if (/^(?:private-posts|posts|showcase)\//.test(path)) {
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

async function videoFrameUrls(
  adminSupabase: SupabaseClient,
  storagePath: string,
  createFrames: typeof createVideoModerationFrames,
): Promise<string[] | null> {
  const location = storageLocation(storagePath);
  if (!location) return null;
  const { data, error } = await adminSupabase.storage.from(location.bucket).download(location.filePath);
  if (error || !data) return null;
  const frames = await createFrames(data);
  return frames.length > 0 ? frames.map((frame) => `data:image/jpeg;base64,${frame.toString('base64')}`) : null;
}

export async function checkPostContent(
  params: {
    adminSupabase: SupabaseClient;
    texts: ReadonlyArray<string | null | undefined>;
    media: ReadonlyArray<PostModerationMedia>;
  },
  dependencies: Partial<PostContentModerationDependencies> = {},
): Promise<PostContentVerdict> {
  // Without a key there is no one to ask: nothing is signed, downloaded or decoded.
  if (!dependencies.moderate && !process.env.OPENAI_API_KEY?.trim()) {
    return { sexual: false, minors: false, checked: false };
  }
  const moderate = dependencies.moderate ?? moderateGenerationContent;
  const createFrames = dependencies.createFrames ?? createVideoModerationFrames;
  const texts = params.texts.filter((text): text is string => typeof text === 'string' && text.trim().length > 0);

  let unreadable = 0;
  const imageUrls: string[] = [];
  for (const item of params.media.filter((entry) => entry.kind === 'image')) {
    const url = await signedImageUrl(params.adminSupabase, item.storagePath).catch(() => null);
    if (url) imageUrls.push(url);
    else unreadable += 1;
  }
  for (const item of params.media.filter((entry) => entry.kind === 'video').slice(0, MAX_MODERATED_VIDEOS)) {
    const urls = await videoFrameUrls(params.adminSupabase, item.storagePath, createFrames).catch(() => null);
    if (urls) imageUrls.push(...urls);
    else unreadable += 1;
  }

  const verdict = await moderate({ prompts: texts, imageUrls, mode: 'full' });
  if (verdict.outcome === 'refused') {
    return { sexual: true, minors: verdict.category === 'sexual/minors', checked: true };
  }
  const checked = verdict.outcome === 'allowed' && unreadable === 0;
  if (!checked && !(verdict.outcome === 'unchecked' && verdict.reason === 'not_configured')) {
    logBackendWarning('post_content_moderation_unchecked', {
      reason: verdict.outcome === 'unchecked' ? verdict.reason : 'media unreadable',
      unreadableMedia: unreadable,
    });
  }
  return { sexual: false, minors: false, checked };
}
