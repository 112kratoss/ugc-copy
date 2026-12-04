import { useFocusEffect } from '@react-navigation/native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { announceQueued } from '@/lib/accessibility-announcement';
import { ApiError, isRequestTimeoutError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import {
  applyNewPostToCaches,
  describeNewPostSaved,
  invalidatePostCaches,
  publishCreationDraft,
  validateDraftForPublish,
} from '@/lib/creation-publish';
import {
  CREATION_CARD_REFUSED_TITLE,
  CREATION_CARD_UNCONFIRMED,
  creationCardAction,
  creationCardDraftIsKept,
  creationCardPostedTitle,
  creationCardRecipe,
  readCreationStoredPost,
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
  /** Who can see the post as it is stored, which is not always what this card's draft said. */
  visibility: PostComposerDraft['visibility'];
  /** The post has a link to hand out: public or shared by link, and not archived or held for review. */
  onShow: boolean;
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
      /** A publish that was refused, in the server's words, or one that got no answer. */
      error: { title: string; body: string } | null;
      isPublishing: boolean;
      setTitle: (title: string) => void;
      setVisibility: (visibility: PostComposerDraft['visibility']) => void;
      setMature: (isNsfw: boolean) => void;
      setAllowRemixes: (allowRemixes: boolean) => void;
      removeInput: (inputId: string) => void;
      restoreInputs: () => void;
      publish: () => void;
      /** Reads the profile again, where its read failed and a public post waits for it. */
      retryProfile: () => void;
      /** Saves the draft for the composer to open on, at its first step or its last. Resolves once it is written. */
      saveForComposer: (step: 'details' | 'resources') => Promise<void>;
    };

/** A post the creation has that this card's request did not make, as it is stored. */
type StoredPost = NonNullable<ReturnType<typeof readCreationStoredPost>> & { title: string | null };

/** The post a creation already has, from the server's refusal to write over it; null for any other error. */
function readAlreadyPosted(error: unknown): StoredPost | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const details = error.details as { code?: unknown } | null | undefined;
  if (error.code !== CREATION_ALREADY_POSTED_CODE && details?.code !== CREATION_ALREADY_POSTED_CODE) return null;
  const stored = readCreationStoredPost(error.details);
  return stored ? { ...stored, title: null } : null;
}

/** The post a creation's read says it has, where the read carries who can see it. */
function readLinkedPost(creation: GenerationListItem | null | undefined): StoredPost | null {
  if (!creation?.linked_post_id) return null;
  const visibility = getComposerVisibility(creation.linked_post_visibility);
  return {
    postId: creation.linked_post_id,
    visibility,
    onShow: visibility !== 'private',
    title: creation.linked_post_title?.trim() || null,
  };
}

/** A publish that got no answer, with no post found on the creation read after it. */
const UNCONFIRMED = new Error(CREATION_CARD_UNCONFIRMED.body);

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
  const [error, setError] = useState<{ generationId: string; message: string; unconfirmed: boolean } | null>(null);
  const draft = held && held.generationId === generationId ? held.draft : null;
  // What is on screen, for the saves that run off it (a blur, a hand-over).
  const latest = useRef<{ storageId: string; creation: GenerationListItem; draft: PostComposerDraft } | null>(null);
  // A creation with a post has no draft to keep: the publish cleared it, and no save writes it back.
  const hasPost = madePost?.generationId === generationId || Boolean(read?.linked_post_id);
  useEffect(() => {
    latest.current = storageId && creation && draft && !hasPost ? { storageId, creation, draft } : null;
  }, [storageId, creation, draft, hasPost]);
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
        return { response, stored: null as StoredPost | null };
      } catch (refusal) {
        // Posted somewhere else since this card opened: nothing was written over that post.
        const alreadyPosted = readAlreadyPosted(refusal);
        if (alreadyPosted) return { response: null, stored: alreadyPosted };
        // The request left and no answer came, so the server may have made the post: the creation
        // says. With no post on it nothing is claimed, and the next try is the same request.
        if (isRequestTimeoutError(refusal)) {
          const linked = readLinkedPost(await api.getGenerationDetails(sending.creation.id).catch(() => null));
          if (linked) return { response: null, stored: linked };
          throw UNCONFIRMED;
        }
        throw refusal;
      }
    },
    onMutate: (sending) => {
      setError(null);
      return sending;
    },
    onSuccess: ({ response, stored }, sending) => {
      const postId = response?.postId || stored?.postId;
      if (response) applyNewPostToCaches(queryClient, userId, postId, sending.draft);
      void invalidatePostCaches(queryClient, userId);
      if (storageId) void clearPersistedPostComposerDraft(storageId);
      if (!postId) return;
      const referencesNotCopied = response?.referencesNotCopied ?? 0;
      // A post this request made is as the draft said; one found in its place is as it is stored.
      const visibility = stored?.visibility ?? getComposerVisibility(response?.visibility ?? sending.draft.visibility);
      const onShow = stored ? stored.onShow : visibility !== 'private';
      setMadePost({
        generationId: sending.creation.id,
        postId,
        title: stored ? stored.title : sending.draft.title.trim() || null,
        visibility,
        onShow,
        body: response ? describeNewPostSaved(sending.draft) : null,
        notice: referencesNotCopied > 0 ? describeUncopiedCreationInputs(referencesNotCopied) : null,
      });
      // Said aloud on both platforms: a live region on the card would be Android's alone.
      announceQueued(creationCardPostedTitle(visibility, onShow));
    },
    onError: (refusal, sending) => {
      setError({
        generationId: sending.creation.id,
        unconfirmed: refusal === UNCONFIRMED,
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
  const linked = readLinkedPost(read);
  if (linked) return { phase: 'posted', creation: read, posted: { ...linked, body: null, notice: null } };
  if (creationQuery.isError || (creationQuery.isSuccess && !creation)) return { phase: 'unavailable' };
  if (!creation || !draft) return { phase: 'loading' };

  const isPublishing = publishMutation.isPending;
  const shownError = error?.generationId === generationId ? error : null;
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
    action: creationCardAction({
      draft,
      creation,
      profile: profileQuery.data,
      profileFailed: profileQuery.isError,
      isPending: isPublishing,
      unconfirmed: shownError?.unconfirmed === true,
    }),
    titleHint: getCreationTitleSuggestionHint(draft, creation),
    error: !shownError
      ? null
      : shownError.unconfirmed ? CREATION_CARD_UNCONFIRMED : { title: CREATION_CARD_REFUSED_TITLE, body: shownError.message },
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
    retryProfile: () => { void profileQuery.refetch(); },
    saveForComposer: (step) => save(step, true),
  };
}
