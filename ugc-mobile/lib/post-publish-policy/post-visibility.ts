/**
 * Who can see a post, and the words both clients say it in (owner, 2026-12-02).
 *
 * A post is public, private, or shared by link: "Anyone with the link", stored as
 * `unlisted`. A link-only post is in no feed, search, profile or sitemap; whoever
 * holds its link opens it, and may remix it while its creator allows remixes.
 *
 * Shared with the web by relative import: no React Native, Expo or Node here.
 */

export type PostVisibilityChoice = 'public' | 'unlisted' | 'private';

/** The order every picker lists them in: widest first. */
export const POST_VISIBILITY_CHOICES: readonly PostVisibilityChoice[] = ['public', 'unlisted', 'private'];

export const POST_VISIBILITY_WORDS: Record<PostVisibilityChoice, {
  /** The choice's name in a picker. */
  label: string;
  /** The name where there is room for two words: a badge, a filter, a chip. */
  shortLabel: string;
  /** What the choice means, under its name. */
  hint: string;
  /** What is said once a post has been set to it. */
  changed: string;
}> = {
  public: {
    label: 'Public',
    shortLabel: 'Public',
    hint: 'In Explore and the feed.',
    changed: 'Post is public.',
  },
  unlisted: {
    label: 'Anyone with the link',
    shortLabel: 'Link only',
    hint: 'Not in Explore or the feed. People with the link can view and remix it.',
    changed: 'Anyone with the link can see this post.',
  },
  private: {
    label: 'Private',
    shortLabel: 'Private',
    hint: 'Only you.',
    changed: 'Post is private.',
  },
};

/** A stored visibility as a choice; anything unknown reads as private, the narrowest. */
export function readPostVisibilityChoice(value: unknown): PostVisibilityChoice {
  return value === 'public' || value === 'unlisted' ? value : 'private';
}

/**
 * What both composers say of a recipe on a post shared by link (decision D5,
 * 2026-12-04): whoever holds the link unlocks it, and no list carries it.
 */
export const LINK_ONLY_RECIPE_NOTICE = 'People with the link can unlock this recipe. It stays out of the marketplace.';

/** "Share link" on a creation that has no post yet: one tap makes a link-only post of it. */
export const SHARE_CREATION_LINK_LABEL = 'Share link';
export const SHARE_CREATION_LINK_HINT = 'Makes a link anyone can open and remix. Not in Explore or the feed.';
export const SHARE_CREATION_LINK_COPIED = 'Link copied. Anyone with the link can view and remix it.';
/** Where the clipboard refused the copy: the post is made, and its link is on the card. */
export const SHARE_CREATION_LINK_MADE = 'Link ready. Copy it from this creation’s menu.';
export const SHARE_CREATION_LINK_FAILED = 'Could not make a link. Try again.';

/**
 * Share link is for a creation with no post, and the card it sits on can be out of date (a tab
 * left open, a reel opened from a push). Its request says `onlyIfUnposted`, and the server writes
 * nothing over a post the creation already has: it answers 409 with this code, the post's id and,
 * where that post is on show (public or shared by link, live, visible to moderation), its link.
 * A post already on show has a link to hand out, so the press still ends with one; a private,
 * archived or held post has none, and the person is told to open it.
 */
export const CREATION_ALREADY_POSTED_CODE = 'CREATION_ALREADY_POSTED';
export const CREATION_ALREADY_POSTED_MESSAGE = 'This creation already has a post. Open the post to change who can see it.';

/** The link of the post a creation already has, read from that refusal; null for any other answer. */
export function readExistingPostLink(status: number, body: unknown): { postId: string; showcasePath: string } | null {
  if (status !== 409 || !body || typeof body !== 'object') return null;
  const answer = body as { code?: unknown; postId?: unknown; showcasePath?: unknown };
  if (answer.code !== CREATION_ALREADY_POSTED_CODE) return null;
  if (typeof answer.postId !== 'string' || !answer.postId) return null;
  if (typeof answer.showcasePath !== 'string' || !answer.showcasePath.startsWith('/')) return null;
  return { postId: answer.postId, showcasePath: answer.showcasePath };
}
