import { getNewPostStart, restoreKeptDraft, startCreationDraft, validateDraftForPublish } from '@/lib/creation-publish';
import { CREATION_PROMPT_INCLUDED } from '@/lib/creation-recipe/creation-recipe';
import {
  creationCarriesRecipe,
  followCreationPromptRule,
  getCreationInputsInRecipe,
  getCreationRecipeLock,
  getPostComposerPriceTokens,
  getPostComposerSubmitLabel,
  getRemovedCreationInputIds,
  getSuggestedRecipePreview,
  hasCreationPromptCard,
  isLockedCreationPromptCard,
  isTemplateGeneration,
  willAttachGenerationReferences,
  type PostComposerDraft,
} from '@/lib/post-new-view-model';
import { isPublicIdentityReady } from '@/lib/public-identity';
import type { GenerationListItem, ProfileResponse } from '@/lib/types';

/**
 * The publish card beside a finished result on a two-pane window (W5 of the large-screen plan;
 * owner, 2026-12-03: "Yes, option (b)"): what it starts on, what it says, and when its button
 * publishes or hands the draft to the composer.
 *
 * The card is no second form. It holds the composer's own draft (`PostComposerDraft`), started,
 * restored, checked and sent by the composer's own functions (`lib/creation-publish.ts`), and
 * draws a few of its fields. Nothing here states a rule of the post or its recipe: the words and
 * the rules come from the modules the composer reads (`__tests__/creation-publish-card.test.ts`
 * fails this file and the card's for naming the composed-post route, its key, or a rule of their own).
 */

/** Where the card's draft starts: where the composer's does for the same creation, its exact prompt in the recipe. */
export function startCreationCardDraft(creation: GenerationListItem): PostComposerDraft {
  const started = startCreationDraft(getNewPostStart(), creation);
  const resource = followCreationPromptRule(started.resource, creation, { addsPrompt: true });
  return resource === started.resource ? started : { ...started, resource };
}

/** A draft kept for this creation (the card's, or the composer's), as the card opens on it again. */
export function restoreCreationCardDraft(kept: PostComposerDraft, creation: GenerationListItem): PostComposerDraft {
  const restored = restoreKeptDraft(kept, startCreationCardDraft(creation), creation, { isEdit: false });
  const resource = followCreationPromptRule(restored.resource, creation, { addsPrompt: true });
  return resource === restored.resource ? restored : { ...restored, resource };
}

/** What a draft can hold that the card does not draw: each was written in the composer. */
export type CreationCardUnseen = 'story' | 'description' | 'items' | 'preview';

/**
 * The parts of a draft the card does not show, in the order they are said. A draft with any is
 * never published from the card unseen: its button opens the composer's last step instead.
 */
export function creationCardUnseen(draft: PostComposerDraft, creation: GenerationListItem | null): CreationCardUnseen[] {
  const unseen: CreationCardUnseen[] = [];
  if (draft.caption.trim()) unseen.push('story');
  if (draft.description.trim()) unseen.push('description');
  const recipe = draft.resource.accessMode !== 'none';
  if (recipe && draft.resource.cards.some((card) => !isLockedCreationPromptCard(card, creation))) unseen.push('items');
  // The preview the items suggest is the card's own line in other words; one written by hand is not.
  const preview = draft.resource.previewText.trim();
  if (recipe && preview && preview !== getSuggestedRecipePreview(draft, creation).trim()) unseen.push('preview');
  return unseen;
}

const UNSEEN_WORDS: Record<CreationCardUnseen, string> = {
  story: 'a story',
  description: 'a description',
  items: 'recipe items',
  preview: 'a recipe preview',
};

/** "Your draft also has a story and recipe items, written in the full composer.", or null for none. */
export function describeCreationCardUnseen(unseen: readonly CreationCardUnseen[]): string | null {
  if (unseen.length === 0) return null;
  const words = unseen.map((part) => UNSEEN_WORDS[part]);
  const listed = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  return `Your draft also has ${listed}, written in the full composer.`;
}

/** The recipe as the card says it. */
export interface CreationCardRecipe {
  /** "Free recipe", "Paid recipe · 10 credits", or "No recipe". */
  label: string;
  /** "Exact prompt included.", where the recipe holds it. */
  promptLine: string | null;
  /** Why a remix's recipe keeps its original's terms (`remixRecipeLock`); null where it is the creator's to choose. */
  lockReason: string | null;
  /** The saved inputs the recipe is offered, each drawn with a remove button. */
  inputs: ReturnType<typeof getCreationInputsInRecipe>['offered'];
  /** How many the creator took out, which "Put back" restores. */
  removedInputCount: number;
  /** A publish copies the inputs in: "Anyone who gets this recipe gets these files." is said under them. */
  copiesInputs: boolean;
  /** Each input has a remove button: the recipe takes it, or would. */
  inputsRemovable: boolean;
  /** The post's own "Allow remixes" switch is drawn, as the composer draws it for a creation's new post. */
  offersAllowRemixes: boolean;
}

/** The recipe a creation's post goes out with, read as the composer's last step reads it; null for a template's result, which shares none. */
export function creationCardRecipe(draft: PostComposerDraft, creation: GenerationListItem): CreationCardRecipe | null {
  if (isTemplateGeneration(creation)) return null;
  const mode = draft.resource.accessMode;
  const removed = getRemovedCreationInputIds(draft);
  const inRecipe = getCreationInputsInRecipe(draft.resource.cards, creation, removed);
  const offeredInAll = getCreationInputsInRecipe(draft.resource.cards, creation).offered.length;
  return {
    label: mode === 'paid'
      ? `Paid recipe · ${getPostComposerPriceTokens(draft.resource)} credits`
      : mode === 'free' ? 'Free recipe' : 'No recipe',
    promptLine: mode !== 'none' && hasCreationPromptCard(draft.resource.cards, creation) ? CREATION_PROMPT_INCLUDED : null,
    lockReason: getCreationRecipeLock(creation)?.reason ?? null,
    inputs: mode === 'none' ? [] : inRecipe.offered,
    removedInputCount: offeredInAll - inRecipe.offered.length,
    copiesInputs: willAttachGenerationReferences(creation, draft),
    inputsRemovable: draft.creationPackage.attachGenerationReferences || inRecipe.included > 0,
    offersAllowRemixes: draft.mode === 'creation' && creationCarriesRecipe(creation, removed),
  };
}

/** What the card's one button does. */
export type CreationCardAction =
  /** Sends the draft as it is drawn. */
  | { kind: 'publish'; label: string; disabled: boolean; problem: string | null }
  /** Opens the composer's last step on the saved draft: it holds something the card does not draw. */
  | { kind: 'review'; label: string; reason: string }
  /** Opens the composer's last step, where a first public post claims a name and a handle. */
  | { kind: 'identity'; label: string; reason: string };

/**
 * The button under the card. A first public post needs a name and a handle, which the composer's
 * last step asks for and saves (`PublicIdentityCard`); a draft with parts the card does not draw is
 * reviewed there too. Otherwise the button publishes, by the composer's own check and words.
 */
export function creationCardAction(input: {
  draft: PostComposerDraft;
  creation: GenerationListItem;
  /** The account's profile once read; a public post waits for the read. */
  profile: Pick<ProfileResponse, 'username' | 'displayName'> | null | undefined;
  isPending: boolean;
}): CreationCardAction {
  const { draft, creation, profile, isPending } = input;
  if (draft.visibility === 'public' && profile && !isPublicIdentityReady(profile)) {
    return { kind: 'identity', label: 'Add your name to publish', reason: 'Add your name and handle to publish publicly.' };
  }
  const unseen = describeCreationCardUnseen(creationCardUnseen(draft, creation));
  if (unseen) return { kind: 'review', label: 'Review and publish', reason: unseen };
  const validation = validateDraftForPublish(draft, creation);
  return {
    kind: 'publish',
    label: getPostComposerSubmitLabel({ visibility: draft.visibility, isEditMode: false, isPending }),
    // A public post is not sent before the profile says whose name it goes out under.
    disabled: isPending || !validation.valid || (draft.visibility === 'public' && !profile),
    problem: validation.valid ? null : validation.message ?? null,
  };
}

/** The heading of the card once its post is made. */
export function creationCardPostedTitle(visibility: PostComposerDraft['visibility']): string {
  return visibility === 'public'
    ? 'Posted to the feed'
    : visibility === 'unlisted' ? 'Shared by link' : 'Saved as a private post';
}

/** Whether the card keeps its draft on the device: only once it differs from where it started. */
export function creationCardDraftIsKept(draft: PostComposerDraft, start: PostComposerDraft): boolean {
  return JSON.stringify(draft) !== JSON.stringify(start);
}
