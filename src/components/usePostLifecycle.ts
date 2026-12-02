'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  isPublicIdentityRefusal,
  PostLifecycleRequestError,
  requestPostArchive,
  requestPostDelete,
  requestPostRestore,
  requestPostVisibilityChange,
  type PostVisibility,
  type PostVisibilityChangeResult,
} from '@/lib/post-lifecycle-client';
import {
  getPostLifecycleConfirmation,
  type PostLifecycleSubject,
} from '@/lib/post-lifecycle-policy';
import type { ProfileApiResponse } from '@/lib/profile';
import type { SignedInUser } from '@/lib/public-identity';
import { POST_VISIBILITY_WORDS } from '../../ugc-mobile/lib/post-publish-policy/post-visibility';

import { pushToast, requestConfirmation, requestPublicIdentity } from './feedback-state';

export interface PostLifecycleTarget extends PostLifecycleSubject {
  id: string;
  generationId: string | null;
}

export type PostLifecycleActionType = 'visibility' | 'archive' | 'restore' | 'delete';

/** The fields a lifecycle action can change on a surface's local copy of a post. */
export interface PostLifecyclePatch {
  visibility?: PostVisibility;
  archivedAt?: string | null;
  bundleStatus?: 'draft' | 'published' | null;
}

/** How a post left: deleted outright, or kept on the server for its buyers, archived. */
export interface PostLifecycleRemoval {
  tombstoned: boolean;
}

export interface PostLifecycleEvent {
  type: PostLifecycleActionType;
  postId: string;
  /** The visibility the server confirmed, for `visibility` events. */
  visibility?: PostVisibility;
  ownerPath?: string | null;
  showcasePath?: string | null;
}

export interface UsePostLifecycleOptions {
  accessToken: string | null;
  /**
   * The signed-in account: its sign-in name fills the name and handle a
   * creator is asked for on the way to a public post.
   */
  signedInUser?: SignedInUser;
  /** Signed-out viewers are sent here instead of to a request. */
  onAuthRequired: () => void;
  /**
   * Apply a patch to the surface's own state. Reversible actions call this
   * optimistically before the request and again with the server's answer
   * (or the reverse patch if the request fails).
   */
  onPatch: (postId: string, patch: PostLifecyclePatch) => void;
  /**
   * A post was deleted on the server. Never called optimistically. A post with buyers is kept
   * there, archived (`tombstoned`), so a list that pages by place still holds it.
   */
  onRemoved?: (postId: string, removal: PostLifecycleRemoval) => void;
  /** After any action the server accepted. */
  onSettled?: (event: PostLifecycleEvent) => void;
  /**
   * The creator gave the name and handle a public post needs on the way to
   * making one public, and they are saved: for a surface that shows the profile.
   */
  onPublicIdentitySaved?: (profile: ProfileApiResponse) => void;
}

const VISIBILITY_TOAST: Record<PostVisibility, string> = {
  public: POST_VISIBILITY_WORDS.public.changed,
  unlisted: POST_VISIBILITY_WORDS.unlisted.changed,
  private: POST_VISIBILITY_WORDS.private.changed,
};

function describeError(error: unknown, fallback: string): string {
  if (error instanceof PostLifecycleRequestError || error instanceof Error) {
    return error.message || fallback;
  }
  return fallback;
}

/**
 * Visibility, archive, restore, and delete for posts the viewer owns — one
 * flow for every owner surface: confirm when policy says so, update the
 * surface first for reversible actions, talk to the right endpoint, and
 * report the outcome as a toast.
 *
 * Reversible actions (visibility, archive, restore) are optimistic and roll
 * back on failure. Delete is not: the confirmation already gives it a beat,
 * and a post that vanished and reappeared would read as a bug.
 */
export function usePostLifecycle({
  accessToken,
  signedInUser,
  onAuthRequired,
  onPatch,
  onRemoved,
  onSettled,
  onPublicIdentitySaved,
}: UsePostLifecycleOptions) {
  const [pending, setPending] = useState<Record<string, PostLifecycleActionType>>({});
  const pendingRef = useRef(pending);
  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  // The page's token as it stands: the name-and-handle question can stay up
  // while the session refreshes, and what it saves and sends afterwards must
  // not go out with the click's token, which may have expired by then.
  const accessTokenRef = useRef(accessToken);
  useEffect(() => {
    accessTokenRef.current = accessToken;
  }, [accessToken]);
  const readAccessToken = useCallback(() => accessTokenRef.current, []);

  const beginAction = useCallback((postId: string, action: PostLifecycleActionType): boolean => {
    if (pendingRef.current[postId]) {
      return false;
    }
    setPending((current) => ({ ...current, [postId]: action }));
    return true;
  }, []);

  const endAction = useCallback((postId: string) => {
    setPending((current) => {
      if (!(postId in current)) {
        return current;
      }
      const next = { ...current };
      delete next[postId];
      return next;
    });
  }, []);

  const setVisibility = useCallback(async (
    post: PostLifecycleTarget,
    next: PostVisibility,
  ): Promise<boolean> => {
    if (!accessToken) {
      onAuthRequired();
      return false;
    }
    if (post.archivedAt || next === post.visibility) {
      return false;
    }

    const confirmation = getPostLifecycleConfirmation({ type: 'visibility', next }, post);
    if (confirmation && !(await requestConfirmation(confirmation))) {
      return false;
    }
    if (!beginAction(post.id, 'visibility')) {
      return false;
    }

    const previousBundleStatus = post.bundle?.status ?? null;
    // Mirror the server: a recipe is published while its post is public and
    // a draft otherwise; the posts trigger moves it both ways.
    onPatch(post.id, {
      visibility: next,
      bundleStatus: post.bundle ? (next === 'public' ? 'published' : 'draft') : null,
    });

    const sendChange = (token: string) => requestPostVisibilityChange({ post, visibility: next, accessToken: token });

    try {
      let result: PostVisibilityChangeResult;
      let savedIdentity = false;
      try {
        result = await sendChange(accessToken);
      } catch (error) {
        // A public post needs a claimed handle and a display name, which the
        // server checks before anything else. They are asked for here and
        // saved, and the change goes out once more, where it used to end in a
        // toast that sent the creator off to their profile. The post stays
        // public and busy on the surface while the question is up.
        if (next !== 'public' || !isPublicIdentityRefusal(error)) {
          throw error;
        }
        const identity = await requestPublicIdentity({ getAccessToken: readAccessToken, signedInUser });
        if (identity.status === 'unavailable') {
          throw error;
        }
        if (identity.status === 'cancelled') {
          onPatch(post.id, { visibility: post.visibility, bundleStatus: previousBundleStatus });
          return false;
        }
        onPublicIdentitySaved?.(identity.profile);
        savedIdentity = true;
        result = await sendChange(accessTokenRef.current ?? accessToken);
      }
      onPatch(post.id, {
        visibility: result.visibility,
        bundleStatus: post.bundle ? result.resourceBundleStatus ?? previousBundleStatus : null,
      });
      pushToast({
        tone: 'success',
        message: savedIdentity
          ? `Name and handle saved. ${VISIBILITY_TOAST[result.visibility]}`
          : VISIBILITY_TOAST[result.visibility],
      });
      onSettled?.({
        type: 'visibility',
        postId: post.id,
        visibility: result.visibility,
        ownerPath: result.ownerPath,
        showcasePath: result.showcasePath,
      });
      return true;
    } catch (error) {
      onPatch(post.id, { visibility: post.visibility, bundleStatus: previousBundleStatus });
      pushToast({ tone: 'error', message: describeError(error, 'Failed to update post visibility.') });
      return false;
    } finally {
      endAction(post.id);
    }
  }, [accessToken, beginAction, endAction, onAuthRequired, onPatch, onPublicIdentitySaved, onSettled, readAccessToken, signedInUser]);

  const archive = useCallback(async (post: PostLifecycleTarget): Promise<boolean> => {
    if (!accessToken) {
      onAuthRequired();
      return false;
    }
    if (post.archivedAt) {
      return false;
    }

    const confirmation = getPostLifecycleConfirmation({ type: 'archive' }, post);
    if (confirmation && !(await requestConfirmation(confirmation))) {
      return false;
    }
    if (!beginAction(post.id, 'archive')) {
      return false;
    }

    const previousBundleStatus = post.bundle?.status ?? null;
    onPatch(post.id, {
      archivedAt: new Date().toISOString(),
      bundleStatus: previousBundleStatus === 'published' ? 'draft' : previousBundleStatus,
    });

    try {
      await requestPostArchive({ postId: post.id, accessToken });
      pushToast({ tone: 'success', message: 'Post archived. Find it under Archived.' });
      onSettled?.({ type: 'archive', postId: post.id });
      return true;
    } catch (error) {
      onPatch(post.id, { archivedAt: null, bundleStatus: previousBundleStatus });
      pushToast({ tone: 'error', message: describeError(error, 'Failed to archive post.') });
      return false;
    } finally {
      endAction(post.id);
    }
  }, [accessToken, beginAction, endAction, onAuthRequired, onPatch, onSettled]);

  const restore = useCallback(async (post: PostLifecycleTarget): Promise<boolean> => {
    if (!accessToken) {
      onAuthRequired();
      return false;
    }
    if (!post.archivedAt) {
      return false;
    }

    const confirmation = getPostLifecycleConfirmation({ type: 'restore' }, post);
    if (confirmation && !(await requestConfirmation(confirmation))) {
      return false;
    }
    if (!beginAction(post.id, 'restore')) {
      return false;
    }

    const previousBundleStatus = post.bundle?.status ?? null;
    // Restoring re-exposes the post, and with it a recipe on a public post.
    onPatch(post.id, {
      archivedAt: null,
      bundleStatus: post.bundle ? (post.visibility === 'public' ? 'published' : 'draft') : null,
    });

    try {
      await requestPostRestore({ postId: post.id, accessToken });
      pushToast({ tone: 'success', message: 'Post restored.' });
      onSettled?.({ type: 'restore', postId: post.id });
      return true;
    } catch (error) {
      onPatch(post.id, { archivedAt: post.archivedAt, bundleStatus: previousBundleStatus });
      pushToast({ tone: 'error', message: describeError(error, 'Failed to restore post.') });
      return false;
    } finally {
      endAction(post.id);
    }
  }, [accessToken, beginAction, endAction, onAuthRequired, onPatch, onSettled]);

  const remove = useCallback(async (post: PostLifecycleTarget): Promise<boolean> => {
    if (!accessToken) {
      onAuthRequired();
      return false;
    }

    const confirmation = getPostLifecycleConfirmation({ type: 'delete' }, post);
    if (confirmation && !(await requestConfirmation(confirmation))) {
      return false;
    }
    if (!beginAction(post.id, 'delete')) {
      return false;
    }

    try {
      let result = await requestPostDelete({ postId: post.id, accessToken, force: false });
      if (!result.deleted) {
        // The server found paid buyers. Archive is the safe answer; deleting
        // anyway is the owner's call, asked for a second time with the stakes.
        const forceConfirmed = await requestConfirmation({
          title: 'People have bought this recipe',
          message: 'Archiving keeps the post resolvable for them. Deleting removes it for everyone except existing buyers, who keep their unlock.',
          confirmLabel: 'Delete anyway',
          tone: 'danger',
        });
        if (!forceConfirmed) {
          return false;
        }
        result = await requestPostDelete({ postId: post.id, accessToken, force: true });
        if (!result.deleted) {
          throw new PostLifecycleRequestError('Failed to delete post.', { status: 409 });
        }
      }

      onRemoved?.(post.id, { tombstoned: result.tombstoned });
      pushToast({
        tone: 'success',
        message: result.tombstoned ? 'Post deleted. Buyers keep access to its recipe.' : 'Post deleted.',
      });
      onSettled?.({ type: 'delete', postId: post.id });
      return true;
    } catch (error) {
      pushToast({ tone: 'error', message: describeError(error, 'Failed to delete post.') });
      return false;
    } finally {
      endAction(post.id);
    }
  }, [accessToken, beginAction, endAction, onAuthRequired, onRemoved, onSettled]);

  const pendingAction = useCallback(
    (postId: string): PostLifecycleActionType | null => pending[postId] ?? null,
    [pending],
  );

  return useMemo(
    () => ({ setVisibility, archive, restore, remove, pendingAction }),
    [archive, pendingAction, remove, restore, setVisibility],
  );
}
