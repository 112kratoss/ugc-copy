import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendWarning } from '@/lib/backend-logger';
import { moderateGenerationContent } from '@/lib/generation-content-moderation';
import { postMediaStorageBucket } from '@/lib/post-media-storage';
import { getCanonicalStoredMediaLocation } from '@/lib/storage-ownership';
import { createVideoModerationFrames, VIDEO_MODERATION_SEEK_SECONDS } from '@/lib/video-poster';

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
 * text (with the prompt of the creation it shows) and pictures and, for every
 * clip, frames spread across its length: Google's evidence video opened clean and
 * was topless at its third second. The callers (`showcase-publish-service`,
 * `post-publish-service`, `post-update-service`, `post-lifecycle-service`,
 * `media-template-service`):
 *
 * - publish a post rated sexual as mature;
 * - refuse one rated sexual about a minor, which never goes live;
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
  /** A clip's length, when known, to spread its frames across all of it. */
  durationSeconds?: number | null;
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
  createFrames: typeof createVideoModerationFrames;
};

/** Answered for a post rated sexual about a minor; the moderators read the log. */
export const POST_CONTENT_REFUSED_MESSAGE = 'This post can’t be published on Magic Booklet.';

const SIGNED_URL_SECONDS = 300;
/** A post holds five files at most; every one is read. */
const MAX_MODERATED_FILES = 5;
/** Frames across all of a post's clips, which with its pictures stays under OpenAI's 32. */
const FRAME_BUDGET = 24;
const MAX_FRAMES_PER_CLIP = 8;
const MIN_FRAMES_PER_CLIP = 3;

/** Whether a post that could not be checked is covered: only with a key configured. */
export function postNeedsCover(verdict: PostContentVerdict): boolean {
  return verdict.sexual || (verdict.configured && !verdict.checked);
}

/** Where to read a clip: evenly across its length, or the default seconds when it is unknown. */
export function videoModerationSeekSeconds(durationSeconds: number | null | undefined, frames: number): number[] {
  const count = Math.max(1, Math.min(MAX_FRAMES_PER_CLIP, frames));
  if (typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0) {
    return Array.from({ length: count }, (_, index) => Math.round(((index + 0.5) * durationSeconds / count) * 100) / 100);
  }
  const defaults: readonly number[] = VIDEO_MODERATION_SEEK_SECONDS;
  if (count >= defaults.length) return [...defaults];
  return Array.from({ length: count }, (_, index) => defaults[Math.floor((index * defaults.length) / count)]);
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

async function videoFrameUrls(
  adminSupabase: SupabaseClient,
  media: PostModerationMedia,
  frames: number,
  createFrames: typeof createVideoModerationFrames,
): Promise<string[] | null> {
  const location = storageLocation(media.storagePath);
  if (!location) return null;
  const { data, error } = await adminSupabase.storage.from(location.bucket).download(location.filePath);
  if (error || !data) return null;
  const images = await createFrames(data, videoModerationSeekSeconds(media.durationSeconds, frames));
  return images.length > 0 ? images.map((frame) => `data:image/jpeg;base64,${frame.toString('base64')}`) : null;
}

export async function checkPostContent(
  params: {
    adminSupabase: SupabaseClient;
    texts: ReadonlyArray<string | null | undefined>;
    media: ReadonlyArray<PostModerationMedia>;
    /** Ids for the logs: never the post's words. */
    context?: Record<string, string | null | undefined>;
  },
  dependencies: Partial<PostContentModerationDependencies> = {},
): Promise<PostContentVerdict> {
  // Without a key there is no one to ask: nothing is signed, downloaded or decoded.
  if (!dependencies.moderate && !process.env.OPENAI_API_KEY?.trim()) {
    return { sexual: false, minors: false, checked: false, configured: false };
  }
  const moderate = dependencies.moderate ?? moderateGenerationContent;
  const createFrames = dependencies.createFrames ?? createVideoModerationFrames;
  const texts = params.texts.filter((text): text is string => typeof text === 'string' && text.trim().length > 0);
  const files = params.media.slice(0, MAX_MODERATED_FILES);
  let unreadable = params.media.length - files.length;

  const imageUrls: string[] = [];
  for (const item of files.filter((entry) => entry.kind === 'image')) {
    const url = await signedImageUrl(params.adminSupabase, item.storagePath).catch(() => null);
    if (url) imageUrls.push(url);
    else unreadable += 1;
  }
  const clips = files.filter((entry) => entry.kind === 'video');
  const framesPerClip = clips.length > 0
    ? Math.max(MIN_FRAMES_PER_CLIP, Math.min(MAX_FRAMES_PER_CLIP, Math.floor(FRAME_BUDGET / clips.length)))
    : 0;
  for (const clip of clips) {
    const urls = await videoFrameUrls(params.adminSupabase, clip, framesPerClip, createFrames).catch(() => null);
    if (urls) imageUrls.push(...urls);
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
