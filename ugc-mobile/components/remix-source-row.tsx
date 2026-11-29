import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Check, Expand, Play } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';

import { StableMediaImage } from '@/components/media-preview';
import { SkeletonBone } from '@/components/skeleton';
import { AppText, SecondaryButton } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { verticalHitSlop } from '@/lib/hit-target';
import { ONE_TIME_POST_READ } from '@/lib/one-time-post-read';
import { remixingNotice } from '@/lib/remix-credit/remix-credit';
import { remixSourcePostHref, remixSourcePostId } from '@/lib/remix-source-link';
import { showcasePostRemixSourceContext } from '@/lib/remix-start';
import { createShowcasePostQueryKey } from '@/lib/showcase-feed-query';
import { appTheme, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/**
 * Whose post a remix starts from, as the source's bundle says (`RemixSourceBundle.sourcePost`): sent
 * only for someone else's post, so its creator hears of the remix. Untrusted until read here.
 */
export type RemixSourcePostWord = { title?: unknown; creatorUsername?: unknown };

/** The bundle's word on whose post this is, or null where it gave none it can be read by. */
export function remixSourcePostOf(bundle: { sourcePost?: RemixSourcePostWord | null } | null | undefined) {
  const post = bundle?.sourcePost;
  if (!post || typeof post.creatorUsername !== 'string') return null;
  return { creatorUsername: post.creatorUsername, title: typeof post.title === 'string' ? post.title : null };
}

/** What a remix's creator is told of its source: its ids, and the row when the link brought it. */
export type RemixSourceSeed = {
  generationId?: string | null;
  postId?: string | null;
  title?: string | null;
  creatorLabel?: string | null;
  thumbnailUrl?: string | null;
};

/**
 * The source's own result offered as a reference (`lib/remix-original-reference.ts`), as the web's
 * creators offer it: whether the draft holds it already, and whether it is being added.
 */
export type RemixOriginalAction = {
  using: boolean;
  busy: boolean;
  onUse: () => void;
};

const ROW_STYLE = { flexDirection: 'row', alignItems: 'center', gap: 10 } as const;
const POSTER_SIZE = 40;
const POSTER_RADIUS = appTheme.radii.sm;
// The glyph in the poster's corner that says a press opens the original, as the web's notice
// draws it (`StudioRemixOriginalThumb`): Play for a clip, Expand for a picture.
const POSTER_BADGE_SIZE = 16;
const POSTER_BADGE_INSET = 2;
// The poster and its two lines are the press, not the row: Use as reference keeps its own.
const OPENS_POST_HIT_SLOP = verticalHitSlop(POSTER_SIZE);

/**
 * The row above a remix's prompt: the source's poster, title and creator.
 *
 * Every link the app builds brings the row (`getNativeRemixCreateHref`), drawn
 * from the first frame with nothing read. A link that names the post alone (a
 * guest's Make this back from sign-in, which carries ids only, a notification,
 * a deep link) reads the post once, under the post page's query, and names it
 * as Home and the reel do. Bones hold the row's place while it is read; a post
 * that cannot be read leaves the plain row, and is not asked for again when the
 * app comes back to the foreground.
 */
export function RemixSourceRow({
  source,
  original,
  sourcePost,
  sourceMedia = 'image',
}: {
  source: RemixSourceSeed;
  original?: RemixOriginalAction | null;
  /** The source bundle's word on whose post this is (`remixSourcePostOf`), once it has been read. */
  sourcePost?: { creatorUsername: string; title: string | null } | null;
  /** What the source post is, for the poster's glyph: a clip (video, motion) or a picture. */
  sourceMedia?: 'image' | 'video';
}) {
  const theme = useAppTheme();
  const { fontScale } = useWindowDimensions();
  const { api, user } = useAuth();
  // The poster the image gave up on (its retries are StableMediaImage's): its failure plate takes a
  // whole preview's frame, so the row goes on without a picture instead.
  const [failedPoster, setFailedPoster] = useState<string | null>(null);
  const postId = remixSourcePostId(source.postId) ?? undefined;
  const brought = Boolean(source.title?.trim() && source.creatorLabel?.trim());
  const reads = Boolean(postId) && !brought;
  const read = useQuery({
    queryKey: createShowcasePostQueryKey(postId, user?.id),
    queryFn: () => api.getShowcasePost(postId!),
    enabled: reads,
    ...ONE_TIME_POST_READ,
  });

  // Only this row's own first read: a disabled query still reports the entry another screen is
  // reading, and one that failed and is read again leaves the plain row in place.
  if (reads && read.isLoading && read.errorUpdateCount === 0) {
    return (
      <View accessibilityLabel="Remix source post" style={ROW_STYLE}>
        <SkeletonBone width={POSTER_SIZE} height={POSTER_SIZE} radius={POSTER_RADIUS} strong />
        <View style={{ flex: 1, gap: 2 }}>
          {/* The lines' own heights at the phone's text size, which the row's text scales by. */}
          <View style={{ height: appTheme.type.bodySm.lineHeight * fontScale, justifyContent: 'center' }}>
            <SkeletonBone width="62%" height={13} radius={appTheme.radii.pill} strong />
          </View>
          <View style={{ height: appTheme.type.caption.lineHeight * fontScale, justifyContent: 'center' }}>
            <SkeletonBone width="34%" height={10} radius={appTheme.radii.pill} />
          </View>
        </View>
      </View>
    );
  }

  const row = brought ? source : read.data?.item ? showcasePostRemixSourceContext(read.data.item) : null;
  const title = row?.title?.trim();
  const creatorLabel = row?.creatorLabel?.trim();
  const thumbnailUrl = row?.thumbnailUrl?.trim();
  // Whose post it is and that they hear of the remix (owner, 2026-11-05), by their handle. Only the
  // server says so (the source bundle's sourcePost): it sends none for the viewer's own creation, a
  // guest's included, which tells no one, so a label that only looks like someone else's never
  // names them. Until the bundle is read the row stays as it was.
  const naming = sourcePost ? remixingNotice({ username: sourcePost.creatorUsername, title: sourcePost.title ?? title }) : null;
  const heading = naming?.label ?? (title || 'Source creation');
  const line = naming?.line ?? (creatorLabel ? `By ${creatorLabel}` : 'Make your own version');
  // The source post opens where every post link in the app opens it (the reel, for media), as
  // the web's notice opens the original in its preview. A remix of a creator's own unposted
  // creation has no post, and its row stays text; so does a post whose own read failed
  // (deleted, private, blocked), which the route would only answer with "not found".
  const postHref = row ? remixSourcePostHref(postId) : null;
  const showsPoster = Boolean(thumbnailUrl && thumbnailUrl !== failedPoster);
  const BadgeGlyph = sourceMedia === 'video' ? Play : Expand;
  const content = (
    <>
      {showsPoster ? (
        <View>
          <StableMediaImage
            url={thumbnailUrl!}
            cacheKey={`remix-source:${thumbnailUrl}`}
            onError={() => setFailedPoster(thumbnailUrl!)}
            style={{ width: POSTER_SIZE, height: POSTER_SIZE, borderRadius: POSTER_RADIUS }}
          />
          {postHref ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                right: POSTER_BADGE_INSET,
                bottom: POSTER_BADGE_INSET,
                width: POSTER_BADGE_SIZE,
                height: POSTER_BADGE_SIZE,
                borderRadius: POSTER_BADGE_SIZE / 2,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: mediaColors.mediaChip,
              }}
            >
              <BadgeGlyph size={appTheme.icon.xs} color={mediaColors.onMedia} fill={sourceMedia === 'video' ? mediaColors.onMedia : 'none'} />
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={naming ? 2 : 1} style={{ color: theme.colors.text, ...appTheme.type.bodySm, fontWeight: '700' }}>
          {heading}
        </Text>
        <Text numberOfLines={naming ? 2 : 1} style={{ color: theme.colors.muted, ...appTheme.type.caption }}>
          {line}
        </Text>
      </View>
    </>
  );
  return (
    <View accessibilityLabel="Remix source post" style={ROW_STYLE}>
      {postHref ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${heading}. ${line}`}
          accessibilityHint="Opens the original post"
          hitSlop={OPENS_POST_HIT_SLOP}
          onPress={() => router.push(postHref as never)}
          style={({ pressed }) => ({ ...ROW_STYLE, flex: 1, opacity: pressed ? appTheme.opacity.pressed : 1 })}
        >
          {content}
        </Pressable>
      ) : content}
      {original ? <OriginalAsReference action={original} /> : null}
    </View>
  );
}

/**
 * The row's button: it adds the source's result to the draft, then says the draft is using it.
 * That second state is a plain label, not a button turned off: the reference's own tile removes it.
 */
function OriginalAsReference({ action }: { action: RemixOriginalAction }) {
  const theme = useAppTheme();
  if (action.using) {
    return (
      <View accessible accessibilityLabel="Using the original as a reference" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Check size={appTheme.icon.sm} color={theme.colors.primary} />
        <AppText selectable={false} variant="label" color="muted">Using original</AppText>
      </View>
    );
  }
  return (
    <SecondaryButton
      label="Use as reference"
      accessibilityHint="Adds the original's result to your references"
      disabled={action.busy}
      onPress={action.onUse}
    />
  );
}
