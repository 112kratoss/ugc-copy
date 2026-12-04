import { describe, expect, it } from 'vitest';

import {
  getPostLifecycleConfirmation,
  type PostLifecycleSubject,
} from '@/lib/post-lifecycle-policy';

const listedRecipe: PostLifecycleSubject['bundle'] = { accessMode: 'paid', status: 'published', salesCount: 0 };
const soldRecipe: PostLifecycleSubject['bundle'] = { accessMode: 'paid', status: 'published', salesCount: 3 };
const draftRecipe: PostLifecycleSubject['bundle'] = { accessMode: 'free', status: 'draft', salesCount: 0 };

const publicPost = (bundle: PostLifecycleSubject['bundle']): PostLifecycleSubject => ({
  visibility: 'public',
  archivedAt: null,
  bundle,
});

describe('post lifecycle confirmation policy', () => {
  describe('visibility', () => {
    // Leaving public demotes a listed recipe and nothing reverses that
    // automatically, so it is the one transition that gets a pause.
    it('asks before taking a post with a listed recipe private', () => {
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'private' }, publicPost(listedRecipe))).toEqual({
        title: 'Make this post private?',
        message: 'Its recipe comes off the marketplace until the post is public again.',
        confirmLabel: 'Make private',
      });
    });

    // Decision D5 (2026-12-04): a recipe stays on offer from a post shared by link, in no list.
    it('asks before sharing a post with a listed recipe by link only: it leaves the marketplace and stays on offer', () => {
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'unlisted' }, publicPost(listedRecipe))).toEqual({
        title: 'Share this post by link only?',
        message: 'Its recipe comes off the marketplace until the post is public again. People with the link can still unlock it.',
        confirmLabel: 'Share by link only',
      });
      // A free recipe reads the same: it is claimed from the link as from a public post.
      expect(getPostLifecycleConfirmation(
        { type: 'visibility', next: 'unlisted' },
        publicPost({ accessMode: 'free', status: 'published', salesCount: 0 }),
      )).toEqual({
        title: 'Share this post by link only?',
        message: 'Its recipe comes off the marketplace until the post is public again. People with the link can still unlock it.',
        confirmLabel: 'Share by link only',
      });
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'unlisted' }, publicPost(soldRecipe))?.message).toBe(
        'Its recipe comes off the marketplace until the post is public again; buyers keep their unlock. People with the link can still unlock it.',
      );
    });

    it('reassures that buyers keep their unlock when the recipe has sold', () => {
      const confirmation = getPostLifecycleConfirmation({ type: 'visibility', next: 'private' }, publicPost(soldRecipe));
      expect(confirmation?.message).toBe(
        'Its recipe comes off the marketplace until the post is public again; buyers keep their unlock.',
      );
    });

    it('keys on the recipe being listed, not on whether it has sold', () => {
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'private' }, publicPost(draftRecipe))).toBeNull();
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'private' }, publicPost(null))).toBeNull();
    });

    it('lets a post go public in one click; the quality gate fails loudly on its own', () => {
      const privateWithListedRecipe: PostLifecycleSubject = { visibility: 'private', archivedAt: null, bundle: listedRecipe };
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'public' }, privateWithListedRecipe)).toBeNull();
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'public' }, { ...privateWithListedRecipe, visibility: 'unlisted' })).toBeNull();
    });

    it('asks before taking a link-only post with a recipe on offer private: new sales stop with the link', () => {
      const unlisted: PostLifecycleSubject = { visibility: 'unlisted', archivedAt: null, bundle: listedRecipe };
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'private' }, unlisted)).toEqual({
        title: 'Make this post private?',
        message: 'Its link stops working, and its recipe cannot be unlocked until you share the post again.',
        confirmLabel: 'Make private',
      });
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'private' }, { ...unlisted, bundle: soldRecipe })?.message).toBe(
        'Its link stops working, and its recipe cannot be unlocked until you share the post again; buyers keep their unlock.',
      );
    });

    it('moves a post whose recipe is a draft, or that has none, between link-only and private in one click', () => {
      const unlisted: PostLifecycleSubject = { visibility: 'unlisted', archivedAt: null, bundle: draftRecipe };
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'private' }, unlisted)).toBeNull();
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'private' }, { ...unlisted, bundle: null })).toBeNull();
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'unlisted' }, { ...unlisted, visibility: 'private' })).toBeNull();
      // A choice of the visibility it already has asks nothing.
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'unlisted' }, { ...unlisted, bundle: listedRecipe })).toBeNull();
    });
  });

  it('always confirms an archive', () => {
    expect(getPostLifecycleConfirmation({ type: 'archive' }, publicPost(null))).toEqual({
      title: 'Archive this post?',
      message: 'It will disappear from public surfaces until you restore it.',
      confirmLabel: 'Archive',
    });
  });

  it('never confirms a restore', () => {
    expect(getPostLifecycleConfirmation({ type: 'restore' }, { ...publicPost(null), archivedAt: '2026-08-01T00:00:00.000Z' })).toBeNull();
  });

  it('confirms a delete as destructive, and warns about buyers only when there are some', () => {
    expect(getPostLifecycleConfirmation({ type: 'delete' }, publicPost(null))).toEqual({
      title: 'Delete this post permanently?',
      message: 'This cannot be undone.',
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    expect(getPostLifecycleConfirmation({ type: 'delete' }, publicPost(soldRecipe))?.message).toBe(
      'People have bought its recipe. Archive keeps it resolvable for them; you will be asked again before a forced delete.',
    );
  });

  // Decision 6 (2026-10-17): salesCount counts paid unlocks only. A free unlock
  // is still an unlock its owner keeps, and the server still asks again before
  // deleting a post that has one, so both lines read both counts.
  describe('a recipe unlocked only for free', () => {
    const openedRecipe: PostLifecycleSubject['bundle'] = {
      accessMode: 'free',
      status: 'published',
      salesCount: 0,
      freeUnlockCount: 4,
    };

    it('still reassures that the people who opened it keep their unlock', () => {
      expect(getPostLifecycleConfirmation({ type: 'visibility', next: 'private' }, publicPost(openedRecipe))?.message).toBe(
        'Its recipe comes off the marketplace until the post is public again; buyers keep their unlock.',
      );
    });

    it('still warns before a delete that the server will ask again', () => {
      expect(getPostLifecycleConfirmation({ type: 'delete' }, publicPost(openedRecipe))?.message).toBe(
        'People have bought its recipe. Archive keeps it resolvable for them; you will be asked again before a forced delete.',
      );
    });

    it('reads a surface that sends no free unlock count as none', () => {
      expect(getPostLifecycleConfirmation({ type: 'delete' }, publicPost(listedRecipe))?.message).toBe('This cannot be undone.');
    });
  });
});
