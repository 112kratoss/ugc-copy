import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  getNewPostStart,
  publishCreationDraft,
  restoreKeptDraft,
  startCreationDraft,
  validateDraftForPublish,
} from '../lib/creation-publish';
import mobileApiContract from '../../contracts/mobile-api-v1.json';
import {
  CREATION_CARD_PROFILE_UNREAD,
  CREATION_CARD_UNCONFIRMED,
  creationCardAction,
  creationCardDraftIsKept,
  creationCardPostedTitle,
  creationCardRecipe,
  creationCardUnseen,
  describeCreationCardUnseen,
  readCreationStoredPost,
  restoreCreationCardDraft,
  startCreationCardDraft,
} from '../lib/creation-publish-card';
import { CREATION_PROMPT_INCLUDED, REMIX_RECIPE_STAYS_FREE } from '../lib/creation-recipe/creation-recipe';
import {
  buildPublishGenerationPostPayload,
  createPostComposerResourceCard,
  followCreationPromptRule,
  getPostComposerSubmitLabel,
  withCreationInputRemoved,
  type PostComposerDraft,
} from '../lib/post-new-view-model';
import type { GenerationListItem } from '../lib/types';

/**
 * The publish card beside a finished result (W5 of the large-screen plan; owner, 2026-12-03). It
 * holds the composer's draft and sends it the composer's way: these cases hold the two together.
 */

function generation(overrides: Partial<GenerationListItem> = {}): GenerationListItem {
  return {
    id: 'gen-1',
    output_url: 'https://cdn.example.com/output.png',
    preview_url: 'https://cdn.example.com/output.preview.webp',
    status: 'succeeded',
    created_at: '2026-01-01T00:00:00.000Z',
    completed_at: '2026-01-01T00:01:00.000Z',
    model: 'seedream',
    category: 'image',
    title: 'Image result',
    description: 'A polished image',
    prompt: 'Make a glossy product photo',
    ...overrides,
  };
}

const withInputs = (): GenerationListItem => generation({
  input_media: [
    { id: 'in-1', url: 'https://cdn.example.com/in-1.png', kind: 'image', role: 'reference_image', storagePath: 'user-1/inputs/in-1.png', recipeCopyable: true },
    { id: 'in-2', url: 'https://cdn.example.com/in-2.png', kind: 'image', role: 'reference_image', storagePath: 'user-1/inputs/in-2.png', recipeCopyable: true },
  ],
});

const READY_PROFILE = { username: 'athul', displayName: 'Athul' };

/** The composer's own path to the same draft: its start, its prefill, then its exact-prompt effect. */
function composerDraftFor(creation: GenerationListItem): PostComposerDraft {
  const prefilled = startCreationDraft(getNewPostStart(), creation, { keepsRecipe: false });
  return { ...prefilled, resource: followCreationPromptRule(prefilled.resource, creation, { addsPrompt: true }) };
}

describe('the card’s draft', () => {
  it('starts exactly where the composer’s does for the same creation', () => {
    for (const creation of [generation(), withInputs(), generation({ category: 'video', prompt: null }), generation({ remix_recipe_mode: 'free' })]) {
      expect(startCreationCardDraft(creation)).toEqual(composerDraftFor(creation));
    }
  });

  it('opens a kept draft as the composer would, over the same start', () => {
    const creation = generation();
    const kept: PostComposerDraft = { ...startCreationCardDraft(creation), title: 'Typed in the card', visibility: 'unlisted' };
    expect(restoreCreationCardDraft(kept, creation)).toEqual(
      restoreKeptDraft(kept, composerDraftFor(creation), creation, { isEdit: false }),
    );
    expect(restoreCreationCardDraft(kept, creation).title).toBe('Typed in the card');
    expect(restoreCreationCardDraft(kept, creation).visibility).toBe('unlisted');
  });

  it('is kept on the device only once it differs from its start', () => {
    const start = startCreationCardDraft(generation());
    expect(creationCardDraftIsKept(start, start)).toBe(false);
    expect(creationCardDraftIsKept({ ...start }, start)).toBe(false);
    expect(creationCardDraftIsKept({ ...start, title: 'Mine' }, start)).toBe(true);
    expect(creationCardDraftIsKept({ ...start, isNsfw: true }, start)).toBe(true);
  });
});

describe('one request, whichever of the two sends it', () => {
  it('sends byte for byte what the composer sends for the same draft, plus the flag that never overwrites a post', async () => {
    const creation = withInputs();
    const typed = (draft: PostComposerDraft): PostComposerDraft => ({ ...draft, title: 'Glossy bottle on marble', visibility: 'private', isNsfw: true });

    const composerSent = vi.fn().mockResolvedValue({ success: true, postId: 'post-1' });
    await publishCreationDraft({ publishGeneration: composerSent }, creation, typed(composerDraftFor(creation)));

    const cardSent = vi.fn().mockResolvedValue({ success: true, postId: 'post-1' });
    await publishCreationDraft({ publishGeneration: cardSent }, creation, typed(startCreationCardDraft(creation)), { onlyIfUnposted: true });

    const composerBody = composerSent.mock.calls[0]![0] as Record<string, unknown>;
    const cardBody = cardSent.mock.calls[0]![0] as Record<string, unknown>;
    expect(JSON.stringify(composerBody)).toBe(JSON.stringify(buildPublishGenerationPostPayload(creation, typed(composerDraftFor(creation)))));
    expect(JSON.stringify(cardBody)).toBe(JSON.stringify({ ...composerBody, onlyIfUnposted: true }));
    expect(composerBody).not.toHaveProperty('onlyIfUnposted');
  });
});

describe('what the card says of the recipe', () => {
  it('reads a new creation’s recipe as free, with its exact prompt and the saved inputs a publish copies', () => {
    const creation = withInputs();
    const recipe = creationCardRecipe(startCreationCardDraft(creation), creation);
    expect(recipe).toMatchObject({
      label: 'Free recipe',
      promptLine: CREATION_PROMPT_INCLUDED,
      lockReason: null,
      removedInputCount: 0,
      copiesInputs: true,
      inputsRemovable: true,
      offersAllowRemixes: true,
    });
    expect(recipe?.inputs.map((input) => input.id)).toEqual(['in-1', 'in-2']);
  });

  it('follows a removed input out of the recipe, by the composer’s own removal', () => {
    const creation = withInputs();
    const removed = withCreationInputRemoved(startCreationCardDraft(creation), creation, 'in-1', { isEdit: false });
    const recipe = creationCardRecipe(removed, creation);
    expect(recipe?.inputs.map((input) => input.id)).toEqual(['in-2']);
    expect(recipe?.removedInputCount).toBe(1);
  });

  it('says a paid recipe’s price and a remix’s lock in the shared words', () => {
    const creation = generation({ remix_recipe_mode: 'free' });
    expect(creationCardRecipe(startCreationCardDraft(creation), creation)?.lockReason).toBe(REMIX_RECIPE_STAYS_FREE);

    const start = startCreationCardDraft(generation());
    const paid: PostComposerDraft = { ...start, resource: { ...start.resource, accessMode: 'paid', priceTokens: '40' } };
    expect(creationCardRecipe(paid, generation())?.label).toBe('Paid recipe · 40 credits');
  });

  it('draws no recipe for a template’s result, whose recipe stays protected', () => {
    const template = generation({ origin: 'template', template: { runId: 'run-1', templateId: 'template-1', templateTitle: 'Ghost rider' } });
    expect(creationCardRecipe(startCreationCardDraft(template), template)).toBeNull();
  });
});

describe('what the card’s button does', () => {
  it('publishes a fresh draft under the composer’s label for its visibility', () => {
    const creation = generation();
    const draft = startCreationCardDraft(creation);
    for (const visibility of ['public', 'unlisted', 'private'] as const) {
      expect(creationCardAction({ draft: { ...draft, visibility }, creation, profile: READY_PROFILE, isPending: false })).toEqual({
        kind: 'publish',
        label: getPostComposerSubmitLabel({ visibility, isEditMode: false, isPending: false }),
        disabled: false,
        problem: null,
      });
    }
    expect(creationCardAction({ draft, creation, profile: READY_PROFILE, isPending: true })).toMatchObject({
      kind: 'publish',
      label: 'Publishing',
      disabled: true,
    });
  });

  it('says what stops a publish in the composer’s own words', () => {
    const creation = generation();
    const untitled = { ...startCreationCardDraft(creation), title: '' };
    const action = creationCardAction({ draft: untitled, creation, profile: READY_PROFILE, isPending: false });
    expect(action).toMatchObject({ kind: 'publish', disabled: true });
    expect(action.kind === 'publish' ? action.problem : null).toBe(validateDraftForPublish(untitled, creation).message);
  });

  it('holds a public post until the profile is read, and sends a first one to the composer for a name and handle', () => {
    const creation = generation();
    const draft = startCreationCardDraft(creation);
    expect(creationCardAction({ draft, creation, profile: undefined, isPending: false })).toMatchObject({ kind: 'publish', disabled: true });
    expect(creationCardAction({ draft, creation, profile: { username: null, displayName: null }, isPending: false })).toEqual({
      kind: 'identity',
      label: 'Add your name to publish',
      reason: 'Add your name and handle to publish publicly.',
    });
    // A private or link-only post needs neither, and waits for no profile.
    expect(creationCardAction({ draft: { ...draft, visibility: 'private' }, creation, profile: undefined, isPending: false }))
      .toMatchObject({ kind: 'publish', disabled: false });
    expect(creationCardAction({ draft: { ...draft, visibility: 'unlisted' }, creation, profile: { username: null, displayName: null }, isPending: false }))
      .toMatchObject({ kind: 'publish', disabled: false });
  });

  it('never publishes unseen what the composer added: the button reviews it there instead', () => {
    const creation = generation();
    const start = startCreationCardDraft(creation);
    expect(creationCardUnseen(start, creation)).toEqual([]);
    expect(describeCreationCardUnseen([])).toBeNull();

    const guide = createPostComposerResourceCard('guide', { textContent: 'Key light at 45 degrees.' });
    const fromComposer: PostComposerDraft = {
      ...start,
      caption: 'How I lit it',
      description: 'For Explore',
      resource: { ...start.resource, cards: [...start.resource.cards, guide], previewText: 'My own words' },
    };
    expect(creationCardUnseen(fromComposer, creation)).toEqual(['story', 'description', 'items', 'preview']);
    expect(creationCardAction({ draft: fromComposer, creation, profile: READY_PROFILE, isPending: false })).toEqual({
      kind: 'review',
      label: 'Review and publish',
      reason: 'Your draft also has a story, a description, recipe items and a recipe preview, written in the full composer.',
    });
    expect(describeCreationCardUnseen(['story'])).toBe('Your draft also has a story, written in the full composer.');
    expect(describeCreationCardUnseen(['story', 'items'])).toBe('Your draft also has a story and recipe items, written in the full composer.');

    // What the card itself changes is seen: a title, who sees it, a removed input, the switches.
    const inCard = withCreationInputRemoved({ ...start, title: 'Mine', visibility: 'private', isNsfw: true }, creation, 'in-1', { isEdit: false });
    expect(creationCardUnseen(inCard, creation)).toEqual([]);
    const cardWithInputs = withCreationInputRemoved(startCreationCardDraft(withInputs()), withInputs(), 'in-1', { isEdit: false });
    expect(creationCardUnseen(cardWithInputs, withInputs())).toEqual([]);
  });

  it('names the post it made by who can see it', () => {
    expect(creationCardPostedTitle('public')).toBe('Posted to the feed');
    expect(creationCardPostedTitle('unlisted')).toBe('Shared by link');
    expect(creationCardPostedTitle('private')).toBe('Saved as a private post');
    // A post with no link to hand out (archived, held for review) is only said to be there.
    expect(creationCardPostedTitle('public', false)).toBe('This creation already has a post');
    expect(creationCardPostedTitle('unlisted', false)).toBe('This creation already has a post');
    expect(creationCardPostedTitle('private', false)).toBe('Saved as a private post');
  });

  it('reads the post a creation already has as it is stored, from the server’s refusal', () => {
    const { alreadyPosted } = mobileApiContract.endpoints.publishGeneration.sharedByLink;
    expect(readCreationStoredPost(alreadyPosted.response)).toEqual({ postId: 'post-1', visibility: 'public', onShow: true });
    expect(readCreationStoredPost(alreadyPosted.notOnShow)).toEqual({ postId: 'post-1', visibility: 'private', onShow: false });
    // Public but archived or held: no link came, so none is offered.
    expect(readCreationStoredPost({ ...alreadyPosted.response, showcasePath: null }))
      .toEqual({ postId: 'post-1', visibility: 'public', onShow: false });
    expect(readCreationStoredPost({ ...alreadyPosted.response, visibility: 'unlisted' }))
      .toEqual({ postId: 'post-1', visibility: 'unlisted', onShow: true });
    // An answer that does not say who can see the post is never read as public.
    expect(readCreationStoredPost({ code: 'CREATION_ALREADY_POSTED', postId: 'post-1' }))
      .toEqual({ postId: 'post-1', visibility: 'private', onShow: false });
    expect(readCreationStoredPost({ code: 'CREATION_ALREADY_POSTED' })).toBeNull();
    expect(readCreationStoredPost(null)).toBeNull();
  });

  it('says why a public post waits when the profile cannot be read, and reads it again', () => {
    const creation = generation();
    const draft = startCreationCardDraft(creation);
    expect(creationCardAction({ draft, creation, profile: undefined, profileFailed: true, isPending: false })).toEqual({
      kind: 'profile',
      label: 'Try again',
      reason: CREATION_CARD_PROFILE_UNREAD,
    });
    // Still being read: the button waits, as before.
    expect(creationCardAction({ draft, creation, profile: undefined, profileFailed: false, isPending: false }))
      .toMatchObject({ kind: 'publish', disabled: true });
    // A private post goes out under no name, so it needs no profile.
    expect(creationCardAction({ draft: { ...draft, visibility: 'private' }, creation, profile: undefined, profileFailed: true, isPending: false }))
      .toMatchObject({ kind: 'publish', disabled: false });
  });

  it('turns the button into the try after a publish that got no answer', () => {
    const creation = generation();
    const draft = startCreationCardDraft(creation);
    expect(creationCardAction({ draft, creation, profile: READY_PROFILE, isPending: false, unconfirmed: true }))
      .toMatchObject({ kind: 'publish', label: 'Try again', disabled: false });
    expect(creationCardAction({ draft, creation, profile: READY_PROFILE, isPending: true, unconfirmed: true }))
      .toMatchObject({ kind: 'publish', label: 'Publishing', disabled: true });
    expect(CREATION_CARD_UNCONFIRMED.title).not.toMatch(/not published|was published|posted to/i);
  });
});

describe('one publish path', () => {
  const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8');
  const cardFiles = ['lib/creation-publish-card.ts', 'lib/use-creation-publish-card.ts', 'components/creation-publish-card.tsx'];

  it('keeps the card off the composed-post route, its key and its refusals', () => {
    for (const file of cardFiles) {
      const source = read(file);
      for (const banned of ['/api/posts', 'createPost', 'createPostCreateKey', 'Idempotency-Key', 'POST_SAVED_AS_DRAFT', 'POST_CREATE_IN_PROGRESS', 'IDEMPOTENCY_KEY_CONFLICT']) {
        expect(source, `${file} names ${banned}`).not.toContain(banned);
      }
    }
  });

  it('has the card send through the lifted call and state no rule of its own', () => {
    const hook = read('lib/use-creation-publish-card.ts');
    expect(hook).toContain('publishCreationDraft(');
    expect(hook).toContain('onlyIfUnposted: true');
    for (const file of cardFiles) {
      const source = read(file);
      // The request is built in one place, and the title and recipe rules live in the shared modules.
      expect(source, file).not.toContain('api.publishGeneration(');
      expect(source, file).not.toContain('buildPublishGenerationPostPayload');
      expect(source, file).not.toMatch(/title(\.trim\(\))?\.length\s*[<>]=?\s*\d/);
      expect(source, file).not.toMatch(/MIN_[A-Z_]*TITLE|RECIPE_TITLE_MIN/);
    }
  });
});
