import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import { Coins, Gift, ImageIcon, Play, Rocket, Send, Video, type LucideIcon } from 'lucide-react-native';
import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from 'react-native';

import { FeedVideoPreview } from '@/components/feed-video-preview';
import { StableMediaImage } from '@/components/media-preview';
import { SkeletonBone } from '@/components/skeleton';
import { AppText } from '@/components/ui';
import { useAppForeground } from '@/lib/app-foreground';
import { usePreviewPlaybackAllowed } from '@/lib/use-preview-playback-allowed';
import { hexWithAlpha, linearGradient } from '@/lib/eased-fade';
import { FeedVideoActivationContext, useFeedVideoActivation } from '@/lib/feed-video-activation';
import { verticalHitSlop } from '@/lib/hit-target';
import {
  HOME_SHELF_AUTO_ADVANCE_MS,
  nextShelfScrollX,
  normalisedShelfScrollX,
  shelfAutoAdvanceRuns,
  type HomeShelfInView,
} from '@/lib/home-shelf-auto-advance';
import { createHomeShelfRowRest, type HomeShelfRowRest } from '@/lib/home-shelf-row-rest';
import {
  HOME_SHELF_START_BLANK_TOOLS,
  formatActiveRenders,
  formatHomeShelfPrice,
  getHomeShelfCardSize,
  homeShelfActionCopy,
  homeShelfBadge,
  homeShelfCreationHint,
  homeShelfCreationLabel,
  homeShelfCreatorLabel,
  homeShelfPlaybackId,
  homeShelfPosterCacheKey,
  selectHomeShelfPlaybackCandidates,
  type HomeShelfActionIcon,
} from '@/lib/home-shelf-view-model';
import { MotionView, usePressMotion, useReducedMotion } from '@/lib/motion';
import { accentColor, appTheme, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import type { HomeShelfAction, HomeShelfCreation, HomeShelfItem, ShowcaseFeedItem } from '@/lib/types';

/**
 * Home's "Make this" shelf: real creations a viewer can make their own in one
 * tap, with at most two offers for a signed-in member (the server picks them,
 * `GET /api/home/shelf`). Two cards and a sliver of the third. No page control:
 * it is not page by page, and the sliver is what says it scrolls.
 *
 * The row loops: one card every four seconds, wrapping at the end
 * (`lib/home-shelf-auto-advance.ts`, owner 2026-11-28), so the cards past the
 * sliver are seen without anyone touching it. The loop does not end — a drag
 * holds it only until the row is back at rest, and it also yields while Home
 * is not the screen in front, while the app is in the background and while the
 * feed has scrolled past the shelf. Under Reduce Motion it never steps at all.
 * A step is a `snapToInterval` wide, so it comes to rest on a
 * card's edge exactly as a drag does, and React Native reports that rest as
 * momentum — so `rowRest` below hands the clip on after a step just as it does
 * after a fling.
 *
 * A card with a clip plays it, muted and looping, while it holds one of the
 * shelf's playing slots: the row puts up every clip card in view each time it
 * comes to rest (`onPlaybackCandidatesChange`), Home adds them to the feed's
 * own election (`lib/home-feed-playback.ts`), and the shelf spends an allowance
 * the feed's cards cannot touch — so both play at once, and a clip here no
 * longer silences the card below. The Autoplay previews setting, mobile data
 * and Reduce Motion apply to it exactly as to a feed card. A clip that fails is
 * passed over for the next one in view until the lineup changes: the card has
 * no Retry, and a failed clip holding a slot would leave Home's first screen
 * stiller than it should be.
 *
 * The row keeps one height in every state, because it sits in the feed's list
 * header and FlashList anchors on it: placeholders while the first answer
 * loads, the creations once it lands, and the three tools when there are none
 * (an empty lineup, or a failed read). The renders-in-progress line takes the
 * subtitle's place for the same reason.
 */

const SHELF_GAP = appTheme.spacing.gap;
const CARD_RADIUS = appTheme.radii.lg;
const ROW_HEIGHT = 36;
const NO_FAILED_CLIPS: readonly string[] = [];

// Stand-ins for a row mounted without Home's in-view store: nothing to
// subscribe to, and always on screen. Module constants, so the subscription
// is stable and `useSyncExternalStore` never resubscribes.
const NEVER_CHANGES = () => () => {};
const ALWAYS_ON_SCREEN = () => true;

// The shade under a card's captions, drawn by the render server (a
// CAGradientLayer on iOS) like the feed's. It shades pictures, so it is the
// media ground in both schemes.
const CAPTION_SHADE: ViewStyle = {
  position: 'absolute',
  inset: 0,
  experimental_backgroundImage: linearGradient('to bottom', [
    { color: hexWithAlpha(mediaColors.mediaGround, 0.04), at: 0 },
    { color: hexWithAlpha(mediaColors.mediaGround, 0.08), at: 0.42 },
    { color: hexWithAlpha(mediaColors.mediaGround, 0.8), at: 1 },
  ]),
};

const ACTION_ICONS: Record<HomeShelfActionIcon, LucideIcon> = {
  send: Send,
  gift: Gift,
  coins: Coins,
};

const TOOL_ICONS: Record<(typeof HOME_SHELF_START_BLANK_TOOLS)[number]['id'], LucideIcon> = {
  image: ImageIcon,
  video: Video,
  motion: Rocket,
};

export function HomeShelf({
  items,
  isLoading,
  offerFreeToTry,
  signsInFirst = false,
  horizontalPadding,
  contentWidth,
  activeRenders,
  pendingId,
  shelfInView,
  onMake,
  onPlaybackCandidatesChange,
}: {
  items: HomeShelfItem[];
  /** The first answer has not come yet. */
  isLoading: boolean;
  /** Signed out or a guest: still owed the welcome credits "Free to try" promises. */
  offerFreeToTry: boolean;
  /** Signed out or a guest: "Make this" opens sign-in first, and the hint says so. */
  signsInFirst?: boolean;
  horizontalPadding: number;
  contentWidth: number;
  /** The viewer's renders in flight; the line that opens Creations shows while there are any. */
  activeRenders: number;
  /** The post whose remix is being opened: every card waits for it. */
  pendingId: string | null;
  /**
   * Whether the shelf is on screen, as Home measures it when its feed rests.
   * A store, not a value: only this row re-renders when it changes, so a feed
   * scrolled past the shelf costs the dashboard nothing. Left out (a screen
   * that mounts the row on its own), the row is taken to be on screen.
   */
  shelfInView?: HomeShelfInView;
  onMake: (creation: HomeShelfCreation) => void;
  /**
   * Every clip card in the row's view, in row order, as the feed items they
   * play under (`homeShelfPlaybackId`): told when that set changes, as the row
   * comes to rest or its cards change. Which of them actually play is Home's
   * election to decide (`HOME_SHELF_MAX_ACTIVE_VIDEO_PREVIEWS`).
   */
  onPlaybackCandidatesChange?: (candidates: ShowcaseFeedItem[]) => void;
}) {
  const { fontScale } = useWindowDimensions();
  const card = getHomeShelfCardSize(contentWidth, SHELF_GAP, fontScale, appTheme.typeScale.control);
  const empty = !isLoading && items.length === 0;

  // Where the row rests, set when it comes to rest (after the snap) rather
  // than as it moves: one render per rest, none per scroll frame.
  const [rest, setRest] = useState<HomeShelfRowRest>({ scrollX: 0, viewportWidth: 0 });
  // A finger is on the row, or it is coasting from one — including the coast
  // of a step of our own, so each card gets its full four seconds at rest
  // rather than four seconds minus the animation. Cleared where the rest is
  // reported, which is the one place that knows the row has settled. Declared
  // above `rowRest`, whose callback closes over the setter: React Compiler
  // reads a setter named before its own `useState` as a use before
  // declaration and skips the whole component for it.
  const [interacting, setInteracting] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const [rowRest] = useState(() => createHomeShelfRowRest((next) => {
    setRest((current) => (
      current.scrollX === next.scrollX && current.viewportWidth === next.viewportWidth ? current : next
    ));
    // The row has settled: the auto-advance may count its four seconds again.
    setInteracting(false);
  }));
  useEffect(() => () => rowRest.cancel(), [rowRest]);
  const onRowLayout = (event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout;
    setRest((current) => (current.viewportWidth === width ? current : { ...current, viewportWidth: width }));
  };
  // The clips that failed in this lineup, by playback id.
  const [failures, setFailures] = useState<{ items: HomeShelfItem[]; ids: string[] }>({ items, ids: [] });
  const failedIds = failures.items === items ? failures.ids : NO_FAILED_CLIPS;
  const onClipFailed = useCallback((playbackId: string) => {
    setFailures((current) => {
      const ids = current.items === items ? current.ids : [];
      return ids.includes(playbackId) ? current : { items, ids: [...ids, playbackId] };
    });
  }, [items]);

  // The row cycles (`lib/home-shelf-auto-advance.ts`). Every card is the same
  // width, so one set is exactly its card count in steps — which is why the set
  // can be measured before its copy is drawn, and the copy drawn only once the
  // row is known to cycle.
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const reducedMotion = useReducedMotion();
  const onScreen = useSyncExternalStore(
    shelfInView?.subscribe ?? NEVER_CHANGES,
    shelfInView?.get ?? ALWAYS_ON_SCREEN,
  );
  const step = card.width + SHELF_GAP;
  // The cards the row draws once: the lineup, then the tools tile.
  const setWidth = (items.length + 1) * step;
  const setCoversRow = rest.viewportWidth > 0 && setWidth >= rest.viewportWidth;

  // The row has settled past the first set — its own step past the last card,
  // or a fling into the copy. Take it back by whole sets, unanimated: the copy
  // draws the same cards, so it lands on the same picture and nothing is seen
  // to move. Done here rather than in the rest handler above, which is made
  // once during render and may not read a ref. Folding the recorded offset too
  // keeps the clip election below inside the real lineup, and the next pass
  // finds nothing left to fold, so this does not feed itself.
  useEffect(() => {
    const folded = normalisedShelfScrollX({ scrollX: rest.scrollX, setWidth: setCoversRow ? setWidth : 0 });
    if (folded === rest.scrollX) return;
    scrollRef.current?.scrollTo({ x: folded, animated: false });
    setRest((current) => (current.scrollX === rest.scrollX ? { ...current, scrollX: folded } : current));
  }, [rest.scrollX, setCoversRow, setWidth]);

  const autoAdvanceRuns = shelfAutoAdvanceRuns({
    reducedMotion,
    interacting,
    focused,
    foreground,
    onScreen,
    ready: !isLoading && items.length > 0,
    setCoversRow,
  });

  // The clock is the effect's own, so every gate that lifts starts a fresh four
  // seconds. `rest.scrollX` is where the row came to rest after the last step
  // or drag, already folded onto the first set by the handler above, so the
  // step always counts from a live offset inside it.
  useEffect(() => {
    if (!autoAdvanceRuns) return;
    const timer = setInterval(() => {
      scrollRef.current?.scrollTo({
        x: nextShelfScrollX({ scrollX: rest.scrollX, setWidth, step }),
        animated: true,
      });
    }, HOME_SHELF_AUTO_ADVANCE_MS);
    return () => clearInterval(timer);
  }, [autoAdvanceRuns, rest.scrollX, setWidth, step]);

  // The ids last reported, joined: a rest that lands on the same cards tells
  // Home nothing, so no election is re-run for a row that has not moved on.
  const reportedIdsRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const candidates = isLoading ? [] : selectHomeShelfPlaybackCandidates(items, {
      ...rest,
      cardWidth: card.width,
      gap: SHELF_GAP,
      leading: horizontalPadding,
      // The cycle's copy is drawn under exactly this condition, and the row
      // scrolls into it, so the election has to know the track it is reading.
      copyDrawn: setCoversRow,
    }, failedIds);
    const ids = candidates.map((candidate) => candidate.id).join('\n');
    if (ids === reportedIdsRef.current) return;
    reportedIdsRef.current = ids;
    onPlaybackCandidatesChange?.(candidates);
  }, [card.width, failedIds, horizontalPadding, isLoading, items, onPlaybackCandidatesChange, rest, setCoversRow]);

  return (
    <View style={{ gap: appTheme.spacing.compact }}>
      <View
        style={{
          paddingHorizontal: horizontalPadding,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: appTheme.spacing.gap,
        }}
      >
        <View style={{ flexShrink: 1 }}>
          {/* Drawn at launch, before the display face loads: AppText draws it
              again in the face once it is in. */}
          <AppText variant="cardTitle" heading numberOfLines={1}>
            {empty ? 'Start creating' : 'Make this'}
          </AppText>
          {activeRenders > 0 ? (
            <ActiveRendersLine count={activeRenders} />
          ) : (
            // As tall as the renders line it gives way to, so neither moves the feed.
            <View style={{ minHeight: 44, justifyContent: 'center' }}>
              <AppText variant="caption" color="muted" numberOfLines={1}>
                {empty ? 'Pick a tool and write your own prompt' : 'Real creations, one tap to make your own'}
              </AppText>
            </View>
          )}
        </View>
        {empty || isLoading ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="See all creations"
            accessibilityHint="Opens Explore"
            onPress={() => router.push('/(tabs)/showcase' as never)}
            style={({ pressed }) => ({
              minHeight: 44,
              minWidth: 44,
              justifyContent: 'center',
              opacity: pressed ? appTheme.opacity.pressed : 1,
            })}
          >
            <AppText variant="label" color="muted" numberOfLines={1}>See all</AppText>
          </Pressable>
        )}
      </View>

      <ScrollView
        ref={scrollRef}
        horizontal
        // A tap on a card with the keyboard up (the search over Home) opens it
        // rather than only putting the keyboard away.
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        // The row scrolls freely and comes to rest on a card's edge, which is
        // what the gutter-wide padding below lines up with. A step of the
        // auto-advance is one of these, so it rests on an edge too.
        snapToInterval={step}
        snapToAlignment="start"
        decelerationRate="fast"
        scrollEnabled={!isLoading}
        onLayout={onRowLayout}
        // A finger on the row, and the coast after it — a step of our own
        // reaches these as momentum too, which is what holds the next step
        // until this one has landed.
        onScrollBeginDrag={() => {
          setInteracting(true);
          rowRest.dragBegin();
        }}
        onScrollEndDrag={(event) => rowRest.dragEnd(event.nativeEvent)}
        onMomentumScrollBegin={() => {
          setInteracting(true);
          rowRest.momentumBegin();
        }}
        onMomentumScrollEnd={(event) => rowRest.momentumEnd(event.nativeEvent)}
        // Only for a scroll with no finger in it (TalkBack, a keyboard): the
        // tracker leaves every event of a drag or a coast alone.
        onScroll={(event) => rowRest.scrolled(event.nativeEvent)}
        scrollEventThrottle={16}
        // Each card is the shape's height at least, and the row stretches them
        // all to its tallest: an offer whose terms need more room (a 360dp
        // phone, larger text) makes the whole row taller instead of being cut.
        contentContainerStyle={{ paddingHorizontal: horizontalPadding, gap: SHELF_GAP, alignItems: 'stretch' }}
      >
        {isLoading ? (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Loading creations"
            style={{ flexDirection: 'row', gap: SHELF_GAP }}
          >
            {[0, 1, 2].map((slot) => (
              <SkeletonBone key={slot} width={card.width} height={card.height} radius={CARD_RADIUS} strong={slot === 0} />
            ))}
          </View>
        ) : empty ? (
          HOME_SHELF_START_BLANK_TOOLS.map((tool) => (
            <ToolCard key={tool.id} tool={tool} width={card.width} height={card.height} />
          ))
        ) : (
          <>
            {items.map((item) => (item.kind === 'creation' ? (
              <CreationCard
                key={`creation-${item.id}`}
                creation={item}
                offerFreeToTry={offerFreeToTry}
                signsInFirst={signsInFirst}
                width={card.width}
                height={card.height}
                pending={pendingId === item.post.id}
                disabled={pendingId !== null}
                onMake={onMake}
                onClipFailed={onClipFailed}
              />
            ) : (
              <ActionCard key={`action-${item.id}`} action={item} width={card.width} height={card.height} />
            )))}
            <StartBlankTile width={card.width} height={card.height} />

            {/*
              The same cards again, which is what the cycle steps into: once the
              row has gone a whole set along it is taken back by that width
              unseen, and it has never scrolled backwards. The copy is scenery —
              hidden from VoiceOver and TalkBack, since the real cards are above
              — and it carries no clip, so no card here takes one of the
              shelf's playing slots and no clip is fetched twice. Tapping one still opens its
              creation: it is the same card, and a person cannot tell which set
              they are looking at. Drawn only once a set is known to be wider
              than the row: a copy the row could see past would show its own end.
            */}
            {setCoversRow ? (
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={{ flexDirection: 'row', gap: SHELF_GAP, alignItems: 'stretch' }}
              >
                {items.map((item) => (item.kind === 'creation' ? (
                  <CreationCard
                    key={`copy-creation-${item.id}`}
                    creation={item}
                    offerFreeToTry={offerFreeToTry}
                    signsInFirst={signsInFirst}
                    width={card.width}
                    height={card.height}
                    pending={pendingId === item.post.id}
                    disabled={pendingId !== null}
                    onMake={onMake}
                    onClipFailed={onClipFailed}
                    copy
                  />
                ) : (
                  <ActionCard key={`copy-action-${item.id}`} action={item} width={card.width} height={card.height} />
                )))}
                <StartBlankTile width={card.width} height={card.height} />
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

/**
 * Renders still running, and the way to them, in the subtitle's place: the
 * workspace slide used to carry this. It is labelled with what it shows and its
 * hint says where it goes.
 */
function ActiveRendersLine({ count }: { count: number }) {
  const theme = useAppTheme();
  const status = formatActiveRenders(count);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={status}
      accessibilityHint="Opens your creations"
      onPress={() => router.push({ pathname: '/profile', params: { tab: 'Creations' } } as never)}
      style={({ pressed }) => ({
        minHeight: 44,
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: appTheme.spacing.compact,
        opacity: pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      <View style={{ width: 7, height: 7, borderRadius: appTheme.radii.pill, backgroundColor: theme.colors.success }} />
      <AppText variant="caption" color="muted" numberOfLines={1}>{status}</AppText>
    </Pressable>
  );
}

function CreationCard({
  creation,
  offerFreeToTry,
  signsInFirst,
  width,
  height,
  pending,
  disabled,
  onMake,
  onClipFailed,
  copy = false,
}: {
  creation: HomeShelfCreation;
  offerFreeToTry: boolean;
  signsInFirst: boolean;
  width: number;
  height: number;
  /** This card's remix is being opened. */
  pending: boolean;
  /** A remix is being opened: a second tap must not open another. */
  disabled: boolean;
  onMake: (creation: HomeShelfCreation) => void;
  /** This card's clip failed to play, by its playback id. */
  onClipFailed: (playbackId: string) => void;
  /**
   * One of the cycle's trailing copies. It draws the poster and nothing else:
   * the election names one card per creation, and a copy taking the slot would
   * fetch the clip a second time and lose it again at the next fold.
   */
  copy?: boolean;
}) {
  const theme = useAppTheme();
  const motion = usePressMotion(disabled, { scale: appTheme.motion.scale.pressedCard });
  const badge = homeShelfBadge(creation, offerFreeToTry);
  const price = formatHomeShelfPrice(creation.price);
  const handle = homeShelfCreatorLabel(creation.creator);
  const ownClip = useShelfClip(creation, onClipFailed);
  const clip = copy ? null : ownClip;

  return (
    // `width` on the wrapper, the scale a transform: the row lays the card out
    // at the width it snaps by, whatever the press is doing to it.
    <MotionView style={[{ width }, motion.animatedStyle]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={homeShelfCreationLabel(creation, badge)}
        accessibilityHint={homeShelfCreationHint(signsInFirst)}
        accessibilityState={{ disabled, busy: pending }}
        disabled={disabled}
        onPress={() => onMake(creation)}
        onPressIn={motion.onPressIn}
        onPressOut={motion.onPressOut}
        style={{
          width,
          minHeight: height,
          flexGrow: 1,
          borderRadius: CARD_RADIUS,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: theme.colors.borderSubtle,
          backgroundColor: theme.colors.panelSoft,
          overflow: 'hidden',
        }}
      >
        {clip ? (
          // The feed's own tile: the poster until this card holds the playing
          // slot, then the clip over it, and back to the poster if it fails
          // (no Retry: the card is the Make this button). Its frame is the
          // card's, whatever height the row stretched it to. Its starts are not
          // the feed's, so the fleet's feed playback metrics leave them out.
          <View style={{ position: 'absolute', inset: 0 }}>
            <FeedVideoPreview
              url={creation.post.mediaUrl ?? clip.streamUrl}
              streamUrl={clip.streamUrl}
              previewUrl={creation.posterUrl}
              previewCacheKey={homeShelfPosterCacheKey(creation)}
              previewThumbhash={creation.posterThumbhash}
              active={clip.activation === 'visible'}
              prepared={clip.activation === 'prepared'}
              onReadyChange={clip.onReadyChange}
              onPlaybackFailed={clip.onPlaybackFailed}
              height="100%"
              radius={0}
              outlined={false}
              accent={accentColor(creation.tool, theme.colors)}
              videoBackdrop="none"
              videoContentFit="cover"
              diagnosticsSurface="home-shelf"
              metricsSurface={null}
              retryable={false}
              // The card's caption fills its middle, where the pencil would draw.
              loadingSketch={false}
            />
          </View>
        ) : (
          <StableMediaImage
            url={creation.posterUrl}
            cacheKey={homeShelfPosterCacheKey(creation)}
            thumbhash={creation.posterThumbhash}
            contentFit="cover"
            diagnosticsSurface="home-shelf"
            style={{ position: 'absolute', inset: 0 }}
          />
        )}
        <View style={CAPTION_SHADE} />

        {badge ? (
          <View
            style={{
              position: 'absolute',
              left: appTheme.spacing.compact,
              top: appTheme.spacing.compact,
              borderRadius: appTheme.radii.pill,
              paddingHorizontal: appTheme.spacing.compact,
              paddingVertical: appTheme.spacing.unit,
              backgroundColor: mediaColors.mediaChip,
            }}
          >
            <AppText variant="caption" color={mediaColors.onMedia} numberOfLines={1}>{badge}</AppText>
          </View>
        ) : null}
        {creation.clipUrl && !clip?.playing ? (
          // A clip that is not playing says it is one; a playing one needs no glyph.
          <View style={{ position: 'absolute', right: appTheme.spacing.compact, top: appTheme.spacing.compact }}>
            <Play size={appTheme.icon.sm} color={mediaColors.onMedia} />
          </View>
        ) : null}

        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: appTheme.spacing.compact, gap: appTheme.spacing.unit }}>
          <AppText variant="label" color={mediaColors.onMedia} numberOfLines={2}>
            {creation.title}
          </AppText>
          {price ? (
            <AppText variant="caption" color={mediaColors.onMediaSecondary} numberOfLines={1}>
              {price}
            </AppText>
          ) : null}
          <View style={{ marginTop: appTheme.spacing.unit, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: appTheme.spacing.compact }}>
            <AppText variant="caption" color={mediaColors.onMediaSecondary} numberOfLines={1} style={{ flexShrink: 1 }}>
              {handle}
            </AppText>
            <View style={{ borderRadius: appTheme.radii.pill, backgroundColor: mediaColors.onMedia, paddingHorizontal: appTheme.spacing.compact, paddingVertical: appTheme.spacing.unit }}>
              <AppText variant="caption" color={mediaColors.mediaGround} numberOfLines={1}>{pending ? 'Opening' : 'Make this'}</AppText>
            </View>
          </View>
        </View>
      </Pressable>
    </MotionView>
  );
}

/**
 * A creation's clip as Home's election sees it: null without a clip or outside
 * Home's feed (no store), else what the card does with it now. Reduce Motion
 * and Autoplay previews set to Never keep it on its poster, as they keep a
 * feed card (`usePreviewPlaybackAllowed`). It is `playing` only once its player
 * has drawn while it holds the slot: until then, and after a failure, the
 * poster shows, and so does its Play glyph.
 */
function useShelfClip(creation: HomeShelfCreation, onFailed: (playbackId: string) => void) {
  const store = useContext(FeedVideoActivationContext);
  const playbackId = homeShelfPlaybackId(creation);
  const elected = useFeedVideoActivation(creation.clipUrl ? store : null, playbackId);
  const allowed = usePreviewPlaybackAllowed();
  const [ready, setReady] = useState(false);
  const onReadyChange = useCallback((next: boolean) => {
    setReady(next);
    store?.setReady(playbackId, next);
  }, [playbackId, store]);
  const onPlaybackFailed = useCallback(() => onFailed(playbackId), [onFailed, playbackId]);
  if (!creation.clipUrl || !store) return null;
  const activation = allowed ? elected : 'never';
  return {
    streamUrl: creation.clipUrl,
    activation,
    playing: activation === 'visible' && ready,
    onReadyChange,
    onPlaybackFailed,
  };
}

function ActionCard({ action, width, height }: { action: HomeShelfAction; width: number; height: number }) {
  const theme = useAppTheme();
  const motion = usePressMotion(false, { scale: appTheme.motion.scale.pressedCard });
  const copy = homeShelfActionCopy(action);
  const tint = accentColor(copy.accent, theme.colors);
  const Icon = ACTION_ICONS[copy.icon];

  return (
    <MotionView style={[{ width }, motion.animatedStyle]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${copy.title}. ${copy.body}`}
        onPress={() => router.push(copy.route as never)}
        onPressIn={motion.onPressIn}
        onPressOut={motion.onPressOut}
        style={{
          width,
          minHeight: height,
          flexGrow: 1,
          borderRadius: CARD_RADIUS,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: hexWithAlpha(tint, 0.32),
          backgroundColor: theme.colors.panel,
          padding: appTheme.spacing.gap,
          justifyContent: 'space-between',
          overflow: 'hidden',
        }}
      >
        <View style={{ position: 'absolute', inset: 0, backgroundColor: hexWithAlpha(tint, 0.1) }} />
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: appTheme.radii.sm,
            borderCurve: 'continuous',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: hexWithAlpha(tint, 0.18),
          }}
        >
          <Icon size={appTheme.icon.sm} color={tint} />
        </View>
        <View style={{ gap: appTheme.spacing.unit }}>
          <AppText variant="label" numberOfLines={2}>{copy.title}</AppText>
          <AppText variant="caption" color="muted" numberOfLines={5}>{copy.body}</AppText>
        </View>
        <View
          style={{
            alignSelf: 'flex-start',
            // Room under the terms where they fill the card (a narrow phone).
            marginTop: appTheme.spacing.compact,
            borderRadius: appTheme.radii.pill,
            borderWidth: 1,
            borderColor: hexWithAlpha(tint, 0.55),
            paddingHorizontal: appTheme.spacing.compact,
            paddingVertical: appTheme.spacing.unit,
          }}
        >
          <AppText variant="caption" numberOfLines={1}>{copy.cta}</AppText>
        </View>
      </Pressable>
    </MotionView>
  );
}

/** A tool, for a shelf with no creations in it. */
function ToolCard({
  tool,
  width,
  height,
}: {
  tool: (typeof HOME_SHELF_START_BLANK_TOOLS)[number];
  width: number;
  height: number;
}) {
  const theme = useAppTheme();
  const motion = usePressMotion(false, { scale: appTheme.motion.scale.pressedCard });
  const tint = accentColor(tool.accent, theme.colors);
  const Icon = TOOL_ICONS[tool.id];

  return (
    <MotionView style={[{ width }, motion.animatedStyle]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`New ${tool.label.toLowerCase()}`}
        onPress={() => router.push(tool.route as never)}
        onPressIn={motion.onPressIn}
        onPressOut={motion.onPressOut}
        style={{
          width,
          minHeight: height,
          flexGrow: 1,
          borderRadius: CARD_RADIUS,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: theme.colors.borderSubtle,
          backgroundColor: theme.colors.panel,
          padding: appTheme.spacing.gap,
          justifyContent: 'space-between',
          overflow: 'hidden',
        }}
      >
        <View style={{ position: 'absolute', inset: 0, backgroundColor: hexWithAlpha(tint, 0.08) }} />
        <Icon size={appTheme.icon.feature} color={tint} />
        <AppText variant="label" numberOfLines={1}>{tool.label}</AppText>
      </Pressable>
    </MotionView>
  );
}

/** The row's last stop: the tools, for someone who would rather start from nothing. */
function StartBlankTile({ width, height }: { width: number; height: number }) {
  const theme = useAppTheme();

  return (
    <View
      style={{
        width,
        minHeight: height,
        borderRadius: CARD_RADIUS,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: theme.colors.border,
        padding: appTheme.spacing.gap,
        gap: appTheme.spacing.compact,
        justifyContent: 'space-between',
      }}
    >
      <AppText variant="label" heading numberOfLines={2}>Start from scratch</AppText>
      <View style={{ gap: appTheme.spacing.compact }}>
        {HOME_SHELF_START_BLANK_TOOLS.map((tool) => {
          const Icon = TOOL_ICONS[tool.id];
          return (
            <Pressable
              key={tool.id}
              accessibilityRole="button"
              accessibilityLabel={`New ${tool.label.toLowerCase()}`}
              onPress={() => router.push(tool.route as never)}
              hitSlop={verticalHitSlop(ROW_HEIGHT)}
              style={({ pressed }) => ({
                minHeight: ROW_HEIGHT,
                borderRadius: appTheme.radii.sm,
                borderCurve: 'continuous',
                borderWidth: 1,
                borderColor: theme.colors.borderSubtle,
                backgroundColor: theme.colors.panel,
                paddingHorizontal: appTheme.spacing.compact,
                flexDirection: 'row',
                alignItems: 'center',
                gap: appTheme.spacing.compact,
                opacity: pressed ? appTheme.opacity.pressed : 1,
              })}
            >
              <Icon size={appTheme.icon.sm} color={theme.colors.muted} />
              <AppText variant="caption" numberOfLines={1}>{tool.label}</AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
