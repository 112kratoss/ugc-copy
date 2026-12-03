import { useFocusEffect } from '@react-navigation/native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import {
  applyNewPostToCaches,
  describeNewPostSaved,
  invalidatePostCaches,
  publishCreationDraft,
  validateDraftForPublish,
} from '@/lib/creation-publish';
import {
  creationCardAction,
  creationCardDraftIsKept,
  creationCardRecipe,
  restoreCreationCardDraft,
  startCreationCardDraft,
  type CreationCardAction,
  type CreationCardRecipe,
} from '@/lib/creation-publish-card';
import { describeUncopiedCreationInputs } from '@/lib/creation-recipe/creation-recipe';
import {
  clearPersistedPostComposerDraft,
  getPostComposerDraftStorageId,
  loadPersistedPostComposerDraft,
  persistPostComposerDraft,
} from '@/lib/post-composer-draft-resume';
import {
  followSuggestedRecipePreview,
  getComposerVisibility,
  getCreationTitleSuggestionHint,
  TITLE_MAX_LENGTH,
  withCreationInputRemoved,
  withRemovedCreationInputsPutBack,
  type PostComposerDraft,
} from '@/lib/post-new-view-model';
import { CREATION_ALREADY_POSTED_CODE } from '@/lib/post-publish-policy/post-visibility';
import { profileQueryKey } from '@/lib/profile-stats';
import type { GenerationListItem, ProfileResponse } from '@/lib/types';

/**
 * The state of the creator's publish card for one creation (W5 of the large-screen plan): the
 * composer's draft, kept under the composer's own key so "More options" opens the composer on what
 * was typed here, and sent through the composer's own call (`lib/creation-publish.ts`).
 *
 * The draft is held per creation, not per pane: a fold or a turn that takes the card off the
 * screen keeps what was typed, and the next run gets a card of its own.
 */

/** The post a creation has: made by this card just now, or found on the creation when it was read. */
export interface CreationCardPosted {
  postId: string;
  /** The post's title, for the share sheet; null where the creation's read carries none. */
  title: string | null;
  visibility: PostComposerDraft['visibility'];
  /** What is said under the heading; null for a post this card did not make. */
  body: string | null;
  /** Saved inputs the server could not copy into the recipe, said so the person can add them again. */
  notice: string | null;
}

export type CreationPublishCard =
  /** Nobody is signed in: the composer, which sends a guest to sign in, is the way to post. */
  | { phase: 'signed-out' }
  | { phase: 'loading' }
  /** The creation could not be read, or cannot be posted from here: the composer says why. */
  | { phase: 'unavailable' }
  /** `creation` is the creation as it was read, for the shape of its result; null where the read is gone. */
  | { phase: 'posted'; posted: CreationCardPosted; creation: GenerationListItem | null }
  | {
      phase: 'ready';
      creation: GenerationListItem;
      draft: PostComposerDraft;
      profile: ProfileResponse | undefined;
      recipe: CreationCardRecipe | null;
      action: CreationCardAction;
      /** "Suggested from your prompt.", while the title is still the one suggested. */
      titleHint: string | null;
      /** A publish that was refused, in the server's words. */
      error: string | null;
      isPublishing: boolean;
      setTitle: (title: string) => void;
      setVisibility: (visibility: PostComposerDraft['visibility']) => void;
      setMature: (isNsfw: boolean) => void;
      setAllowRemixes: (allowRemixes: boolean) => void;
      removeInput: (inputId: string) => void;
      restoreInputs: () => void;
      publish: () => void;
      /** Saves the draft for the composer to open on, at its first step or its last. Resolves once it is written. */
      saveForComposer: (step: 'details' | 'resources') => Promise<void>;
    };

/** The id of the post a creation already has, from the server's refusal to write over it; null for any other error. */
function readAlreadyPostedId(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const details = error.details as { code?: unknown; postId?: unknown } | null | undefined;
  if (error.code !== CREATION_ALREADY_POSTED_CODE && details?.code !== CREATION_ALREADY_POSTED_CODE) return null;
  return typeof details?.postId === 'string' && details.postId ? details.postId : null;
}

export function useCreationPublishCard(generationId: string | null): CreationPublishCard {
  const { user, api } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;

  const profileQuery = useQuery({
    queryKey: profileQueryKey(userId),
    enabled: Boolean(userId),
    queryFn: api.getProfile,
    staleTime: 1000 * 60 * 5,
  });
  // The composer's own read of the one creation, under its key and in its shape, so the two share it.
  const creationQuery = useQuery({
    queryKey: ['post-new-generations', userId, generationId],
    enabled: Boolean(userId && generationId),
    queryFn: async () => {
      const generation = generationId ? await api.getGenerationDetails(generationId) : null;
      return { generations: generation ? [generation] : [] };
    },
  });
  const read = creationQuery.data?.generations.find((item) => item.id === generationId) ?? null;
  // What the server publishes: a succeeded run with output (`getExplicitPublishGeneration`).
  const creation = read && read.status === 'succeeded' && (read.output_url || read.output_urls?.length) ? read : null;
  const storageId = userId && generationId ? getPostComposerDraftStorageId({ userId, generationId }) : null;

  const [held, setHeld] = useState<{ generationId: string; draft: PostComposerDraft } | null>(null);
  const [madePost, setMadePost] = useState<({ generationId: string } & CreationCardPosted) | null>(null);
  const [error, setError] = useState<{ generationId: string; message: string } | null>(null);
  const draft = held && held.generationId === generationId ? held.draft : null;
  // What is on screen, for the saves that run off it (a blur, a hand-over).
  const latest = useRef<{ storageId: string; creation: GenerationListItem; draft: PostComposerDraft } | null>(null);
  useEffect(() => {
    latest.current = storageId && creation && draft ? { storageId, creation, draft } : null;
  }, [storageId, creation, draft]);
  // Set once the draft is handed to the composer, which then owns the kept copy: the card under it
  // writes nothing (a save still waiting, the save on leaving) until the screen is back in front.
  const handedOver = useRef(false);

  const save = useCallback(async (step: 'details' | 'resources', handingOver = false) => {
    const now = latest.current;
    if (!now || handedOver.current) return;
    if (handingOver) {
      handedOver.current = true;
      await persistPostComposerDraft(now.storageId, { draft: now.draft, step });
    } else if (creationCardDraftIsKept(now.draft, startCreationCardDraft(now.creation))) {
      await persistPostComposerDraft(now.storageId, { draft: now.draft, step });
    } else {
      await clearPersistedPostComposerDraft(now.storageId);
    }
  }, []);

  // The draft opens on what was kept for this creation, by the card or by the composer, and opens
  // on it again each time the screen comes back into focus: the composer may have changed it.
  const creationId = creation?.id ?? null;
  const [focusCount, setFocusCount] = useState(0);
  useFocusEffect(useCallback(() => {
    handedOver.current = false;
    setFocusCount((count) => count + 1);
    // Leaving the screen writes what is typed at once, ahead of the debounce: the read on the
    // way back must not find an older draft.
    return () => { void save('details'); };
  }, [save]));
  useEffect(() => {
    if (!storageId || !creationId) return;
    let active = true;
    void loadPersistedPostComposerDraft(storageId).then((persisted) => {
      const now = creationQuery.data?.generations.find((item) => item.id === creationId);
      if (!active || !now) return;
      setHeld({
        generationId: creationId,
        draft: persisted ? restoreCreationCardDraft(persisted.draft, now) : startCreationCardDraft(now),
      });
    });
    return () => { active = false; };
    // The creation is read by id: a refetch of the same creation is not a reason to reopen the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageId, creationId, focusCount]);

  // Kept as it is typed, on the composer's own delay.
  useEffect(() => {
    if (!draft || madePost?.generationId === generationId) return;
    const timer = setTimeout(() => { void save('details'); }, 600);
    return () => clearTimeout(timer);
  }, [draft, generationId, madePost, save]);

  const publishMutation = useMutation({
    mutationFn: async (sending: { creation: GenerationListItem; draft: PostComposerDraft }) => {
      const validation = validateDraftForPublish(sending.draft, sending.creation);
      if (!validation.valid) throw new Error(validation.message);
      try {
        const response = await publishCreationDraft(api, sending.creation, sending.draft, { onlyIfUnposted: true });
        return { response, alreadyPostedId: null as string | null };
      } catch (refusal) {
        // Posted somewhere else since this card opened: nothing was written over that post.
        const alreadyPostedId = readAlreadyPostedId(refusal);
        if (alreadyPostedId) return { response: null, alreadyPostedId };
        throw refusal;
      }
    },
    onMutate: (sending) => {
      setError(null);
      return sending;
    },
    onSuccess: ({ response, alreadyPostedId }, sending) => {
      const postId = response?.postId || alreadyPostedId;
      if (response) applyNewPostToCaches(queryClient, userId, postId, sending.draft);
      void invalidatePostCaches(queryClient, userId);
      if (storageId) void clearPersistedPostComposerDraft(storageId);
      if (!postId) return;
      const referencesNotCopied = response?.referencesNotCopied ?? 0;
      setMadePost({
        generationId: sending.creation.id,
        postId,
        title: response ? sending.draft.title.trim() || null : null,
        visibility: response ? getComposerVisibility(response.visibility ?? sending.draft.visibility) : sending.draft.visibility,
        body: response ? describeNewPostSaved(sending.draft) : null,
        notice: referencesNotCopied > 0 ? describeUncopiedCreationInputs(referencesNotCopied) : null,
      });
    },
    onError: (refusal, sending) => {
      setError({
        generationId: sending.creation.id,
        message: refusal instanceof Error && refusal.message ? refusal.message : 'Try again.',
      });
    },
  });

  if (!userId) return { phase: 'signed-out' };
  if (!generationId) return { phase: 'unavailable' };

  if (madePost?.generationId === generationId) {
    const { generationId: _made, ...posted } = madePost;
    return { phase: 'posted', posted, creation: read };
  }
  // A creation that already has a post, made in the composer, on the web or by an agent.
  if (read?.linked_post_id) {
    return {
      phase: 'posted',
      creation: read,
      posted: {
        postId: read.linked_post_id,
        title: read.linked_post_title?.trim() || null,
        visibility: getComposerVisibility(read.linked_post_visibility),
        body: null,
        notice: null,
      },
    };
  }
  if (creationQuery.isError || (creationQuery.isSuccess && !creation)) return { phase: 'unavailable' };
  if (!creation || !draft) return { phase: 'loading' };

  const isPublishing = publishMutation.isPending;
  const change = (next: (current: PostComposerDraft) => PostComposerDraft) => {
    // Nothing changes under a publish on its way: it would be drawn and not sent.
    if (isPublishing) return;
    setError(null);
    setHeld((current) => (
      current && current.generationId === creation.id ? { generationId: creation.id, draft: next(current.draft) } : current
    ));
  };

  return {
    phase: 'ready',
    creation,
    draft,
    profile: profileQuery.data,
    recipe: creationCardRecipe(draft, creation),
    action: creationCardAction({ draft, creation, profile: profileQuery.data, isPending: isPublishing }),
    titleHint: getCreationTitleSuggestionHint(draft, creation),
    error: error?.generationId === generationId ? error.message : null,
    isPublishing,
    setTitle: (title) => change((current) => ({ ...current, title: title.slice(0, TITLE_MAX_LENGTH) })),
    setVisibility: (visibility) => change((current) => ({ ...current, visibility })),
    setMature: (isNsfw) => change((current) => ({ ...current, isNsfw })),
    // The composer's own three changes to a creation's recipe, the suggested preview following each.
    setAllowRemixes: (allowRemixes) => change((current) => followSuggestedRecipePreview(
      current,
      { ...current, creationPackage: { ...current.creationPackage, allowRemixes } },
      creation,
    )),
    removeInput: (inputId) => change((current) => withCreationInputRemoved(current, creation, inputId, { isEdit: false })),
    restoreInputs: () => change((current) => withRemovedCreationInputsPutBack(current, creation, { isEdit: false })),
    publish: () => {
      if (isPublishing) return;
      publishMutation.mutate({ creation, draft });
    },
    saveForComposer: (step) => save(step, true),
  };
}
