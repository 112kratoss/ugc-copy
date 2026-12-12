import { router } from 'expo-router';
import { ChevronDown, Globe2 } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Share, View } from 'react-native';

import { CompactFieldLabel, ComposerInput, FieldErrorText } from '@/components/composer-fields';
import { CreationInputThumbnails } from '@/components/creation-input-thumbnails';
import { PostVisibilitySheet } from '@/components/post-visibility-sheet';
import { PushOfferCard } from '@/components/push-offer-card';
import { AppText, PrimaryButton, SecondaryButton, StatusBlock, ToggleRow } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { MATURE_POST_DETAIL, MATURE_POST_LABEL } from '@/lib/creation-publish';
import { creationCardPostedTitle } from '@/lib/creation-publish-card';
import {
  ALLOW_REMIXES_DETAIL,
  ALLOW_REMIXES_LABEL,
  CREATION_INPUTS_ALL_REMOVED,
  CREATION_RECIPE_FILES_LINE,
} from '@/lib/creation-recipe/creation-recipe';
import { env } from '@/lib/env';
import { draftAllowsRemixes, TITLE_MAX_LENGTH } from '@/lib/post-new-view-model';
import { POST_VISIBILITY_WORDS } from '@/lib/post-publish-policy/post-visibility';
import { isPublicIdentityReady } from '@/lib/public-identity';
import { shareLinkContent } from '@/lib/share-sheet-content';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import type { CreationPublishCard } from '@/lib/use-creation-publish-card';
import { buildShareUrl } from '@/lib/viewer-actions';

/**
 * The publish card of a finished run, in the creator's result pane on a two-pane window (W5 of the
 * large-screen plan; owner, 2026-12-03: "Yes, option (b)"). It draws a few fields of the composer's
 * own draft (`lib/use-creation-publish-card.ts`) and sends it the composer's own way; everything it
 * does not draw is one press away in the composer, which opens on the same draft.
 *
 * Its title field is swept by the keyboard area of the pane that draws it
 * (`GenerationWorkspace`, `__tests__/keyboard-avoidance-coverage.test.ts`). A one-pane window never
 * draws it: the run is in a Modal there, where Android's keyboard cannot be followed.
 */

type CardWithPost = Extract<CreationPublishCard, { phase: 'ready' | 'posted' | 'loading' }>;
type ReadyCard = Extract<CreationPublishCard, { phase: 'ready' }>;

function CardShell({ children, testID }: { children: ReactNode; testID: string }) {
  const theme = useAppTheme();
  return (
    <View
      testID={testID}
      style={{
        gap: 12,
        borderRadius: appTheme.radii.lg,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: theme.colors.borderSubtle,
        backgroundColor: theme.colors.surface,
        padding: 14,
      }}
    >
      {children}
    </View>
  );
}

/**
 * The card's one button and the line that says why it is not Publish, or what stops it. Drawn in
 * the card beside a result, and pinned at the pane's foot under one.
 */
export function CreationPublishCardAction({
  card,
  onOpenComposer,
}: {
  card: ReadyCard;
  /** Opens the composer on this draft, at its first step or its last. */
  onOpenComposer: (step: 'details' | 'resources') => void;
}) {
  const { action } = card;
  if (action.kind === 'publish') {
    return (
      <View style={{ gap: 8 }}>
        <FieldErrorText message={action.problem ?? undefined} />
        <PrimaryButton
          testID="creation-publish-card-publish"
          label={action.label}
          loadingLabel={action.label}
          size="roomy"
          disabled={action.disabled}
          loading={card.isPublishing}
          onPress={card.publish}
        />
      </View>
    );
  }
  if (action.kind === 'profile') {
    return (
      <View style={{ gap: 8 }}>
        <AppText variant="caption" color="muted">{action.reason}</AppText>
        <PrimaryButton
          testID="creation-publish-card-retry-profile"
          label={action.label}
          size="roomy"
          onPress={card.retryProfile}
        />
      </View>
    );
  }
  return (
    <View style={{ gap: 8 }}>
      <AppText variant="caption" color="muted">{action.reason}</AppText>
      <PrimaryButton
        testID="creation-publish-card-review"
        label={action.label}
        size="roomy"
        onPress={() => onOpenComposer('resources')}
      />
    </View>
  );
}

/** The card: a wait, the form, or the post it made. */
export function CreationPublishCardBody({
  card,
  showsAction,
  bottomInset,
  onOpenComposer,
  onTitleBlockLayout,
  onTitleFocusChange,
}: {
  card: CardWithPost;
  /** The button is in the card (beside the result); under a result it is pinned at the pane's foot instead. */
  showsAction: boolean;
  /** The safe area under the visibility sheet. */
  bottomInset: number;
  onOpenComposer: (step: 'details' | 'resources') => void;
  /**
   * Told, as the form is laid out, where its title ends from the card's top edge: the field, its
   * hint and "Posting as". Under a result the pane sizes the picture from it, so the title stays
   * above the pinned Publish at any text size (`createResultMediaHeightOverMeasuredCard`).
   */
  onTitleBlockLayout?: (bottom: number) => void;
  /**
   * Told when the title field takes the focus and loses it: under a result, the pane keeps the
   * picture's size while the title is typed (`createResultOverCardMeasuresWhileTyping`).
   */
  onTitleFocusChange?: (focused: boolean) => void;
}) {
  const theme = useAppTheme();
  const { api } = useAuth();
  const [visibilityOpen, setVisibilityOpen] = useState(false);

  if (card.phase === 'loading') {
    return (
      <CardShell testID="creation-publish-card">
        <AppText variant="cardTitle" heading>Post it to the feed</AppText>
        <View accessibilityRole="progressbar" accessibilityLabel="Getting your post ready" style={{ minHeight: 96, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      </CardShell>
    );
  }

  if (card.phase === 'posted') {
    const { posted } = card;
    const sharePost = async () => {
      try {
        const url = buildShareUrl(env.siteUrl, `/showcase/${posted.postId}`, 'my-creations');
        const result = await Share.share(shareLinkContent({ title: posted.title ?? 'My creation', url }, Platform.OS));
        // Share visits are counted on public posts alone.
        if (result.action === Share.sharedAction && posted.visibility === 'public') {
          await api.shareShowcasePost(posted.postId, { sourceSurface: 'my-creations' }).catch(() => null);
        }
      } catch {
        // A share sheet that could not open changes nothing about the post.
      }
    };
    return (
      <CardShell testID="creation-publish-card-posted">
        {/* A post this card made is said aloud where it is made (`announceQueued`, both platforms). */}
        <View accessible style={{ gap: 4 }}>
          <AppText variant="cardTitle" heading>{creationCardPostedTitle(posted.visibility, posted.onShow)}</AppText>
          {posted.body ? <AppText variant="bodySm" color="textSecondary">{posted.body}</AppText> : null}
        </View>
        {posted.notice ? <AppText variant="caption" color="warning">{posted.notice}</AppText> : null}
        <PrimaryButton label="View your post" onPress={() => router.push(`/showcase/${posted.postId}` as never)} />
        {/* Only a post with a link to hand out: never a private one, an archived one or one held for review. */}
        {posted.onShow ? <SecondaryButton label="Share the link" onPress={() => void sharePost()} /> : null}
        <PushOfferCard key={`post:${posted.postId}`} moment="post" occasion={`post:${posted.postId}`} />
      </CardShell>
    );
  }

  const { draft, recipe, profile, isPublishing } = card;
  const visibilityLabel = POST_VISIBILITY_WORDS[draft.visibility].shortLabel;
  const postingAs = profile && isPublicIdentityReady(profile)
    ? `Posting as ${profile.displayName?.trim()} · @${profile.username}`
    : null;
  return (
    <CardShell testID="creation-publish-card">
      <AppText variant="cardTitle" heading>Post it to the feed</AppText>

      <View
        testID="creation-publish-card-title"
        onLayout={onTitleBlockLayout
          ? (event) => {
            const { y, height } = event.nativeEvent.layout;
            onTitleBlockLayout(Math.ceil(y + height));
          }
          : undefined}
        style={{ gap: 8 }}
      >
        <CompactFieldLabel label="Title" required valueLength={draft.title.length} maxLength={TITLE_MAX_LENGTH} />
        <ComposerInput
          accessibilityLabel="Title, required"
          accessibilityHint={`Enter a short title for this post. Maximum ${TITLE_MAX_LENGTH} characters.`}
          value={draft.title}
          onChangeText={card.setTitle}
          onFocus={onTitleFocusChange ? () => onTitleFocusChange(true) : undefined}
          onBlur={onTitleFocusChange ? () => onTitleFocusChange(false) : undefined}
          placeholder="What is this creation about?"
          editable={!isPublishing}
        />
        {card.titleHint ? <AppText variant="caption" color="muted">{card.titleHint}</AppText> : null}
        {postingAs ? <AppText variant="caption" color="muted">{postingAs}</AppText> : null}
      </View>

      <SecondaryButton
        label={visibilityLabel}
        accessibilityLabel={`Visibility: ${visibilityLabel}`}
        icon={Globe2}
        trailingIcon={ChevronDown}
        disabled={isPublishing}
        onPress={() => setVisibilityOpen(true)}
      />

      {recipe ? (
        <View style={{ gap: 6 }}>
          <AppText variant="label">{recipe.label}</AppText>
          {recipe.promptLine ? <AppText variant="caption" color="muted">{recipe.promptLine}</AppText> : null}
          {recipe.lockReason ? <AppText variant="caption" color="muted">{recipe.lockReason}</AppText> : null}
          <CreationInputThumbnails
            generationId={card.creation.id}
            inputs={recipe.inputs}
            onRemove={recipe.inputsRemovable ? card.removeInput : undefined}
            removedCount={recipe.removedInputCount}
            onRestoreRemoved={card.restoreInputs}
            filesLine={recipe.copiesInputs ? CREATION_RECIPE_FILES_LINE : null}
            emptyLine={CREATION_INPUTS_ALL_REMOVED}
            disabled={isPublishing}
          />
        </View>
      ) : null}

      {recipe?.offersAllowRemixes ? (
        <ToggleRow
          label={ALLOW_REMIXES_LABEL}
          body={ALLOW_REMIXES_DETAIL}
          value={draftAllowsRemixes(draft)}
          onValueChange={card.setAllowRemixes}
          disabled={isPublishing}
          accent="workflow"
        />
      ) : null}

      <ToggleRow
        label={MATURE_POST_LABEL}
        body={MATURE_POST_DETAIL}
        value={draft.isNsfw === true}
        onValueChange={card.setMature}
        disabled={isPublishing}
      />

      {card.error ? <StatusBlock tone="danger" title={card.error.title} body={card.error.body} /> : null}

      {showsAction ? <CreationPublishCardAction card={card} onOpenComposer={onOpenComposer} /> : null}

      <SecondaryButton
        label="More options"
        accessibilityHint="Opens the full composer on this draft: a story, the recipe and its price."
        disabled={isPublishing}
        onPress={() => onOpenComposer('details')}
      />

      <PostVisibilitySheet
        visible={visibilityOpen}
        value={draft.visibility}
        bottomInset={bottomInset}
        onClose={() => setVisibilityOpen(false)}
        onChange={(visibility) => {
          card.setVisibility(visibility);
          setVisibilityOpen(false);
        }}
      />
    </CardShell>
  );
}
