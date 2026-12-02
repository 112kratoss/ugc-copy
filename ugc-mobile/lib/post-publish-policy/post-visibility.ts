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

/** "Share link" on a creation that has no post yet: one tap makes a link-only post of it. */
export const SHARE_CREATION_LINK_LABEL = 'Share link';
export const SHARE_CREATION_LINK_HINT = 'Makes a link anyone can open and remix. Not in Explore or the feed.';
export const SHARE_CREATION_LINK_COPIED = 'Link copied. Anyone with the link can view and remix it.';
/** Where the clipboard refused the copy: the post is made, and its link is on the card. */
export const SHARE_CREATION_LINK_MADE = 'Link ready. Copy it from this creation’s menu.';
export const SHARE_CREATION_LINK_FAILED = 'Could not make a link. Try again.';
