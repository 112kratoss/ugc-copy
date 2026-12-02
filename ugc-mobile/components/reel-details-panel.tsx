import { useDeferredValue, useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Reanimated from 'react-native-reanimated';

import { PostComments } from '@/components/comments-sheet';
import { PostDetailsPage } from '@/components/post-details-page';
import { IconButton } from '@/components/ui';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { useReducedMotion } from '@/lib/motion';
import { BackGlyph } from '@/lib/platform-glyphs';
import { getDetailsTitle, type PostDetailsSection } from '@/lib/post-details-view-model';
import { useReelClosing, type ReelClosing } from '@/lib/reel-closing';
import { REEL_DETAILS_PAGE_PARTS, REEL_SLIDE_BUILD_STEP_MS } from '@/lib/reel-slide-build';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/**
 * A post's details beside its media, on an expanded window
 * (`lib/reel-panel-layout.ts`): what a phone reaches with a swipe left (how it
 * was made, its references, its recipe and the unlock, the way into comments),
 * standing at the right of the reel for the post on screen.
 *
 * The comments open in the panel, in place of the details, as the web's post
 * page keeps its thread in the rail beside the picture; Back from the thread is
 * the details again. The thread is asked for only when the reader opens it, as
 * the sheet's is on a phone, so a reader paging through posts reads no threads.
 *
 * It belongs to the reel, so it is dark in both schemes, as the details page is.
 * It fades in as the reel lands and out as its close sets off, never popping in
 * beside a reel still growing out of its tile. It listens for the close itself,
 * so a reel without a panel (every phone) is not drawn again as one begins.
 *
 * The details page is 75 to 90 views and a recipe read: built whole in the
 * render a swipe lands in, it held the frames that land it (review of #1011).
 * So the panel follows the post in a deferred render with the post's facts
 * alone, then adds the page's other parts one at a time while the reel rests on
 * the post, at the steps the reel builds its swipe-left pages in
 * (lib/reel-slide-build.ts). Its reads (the recipe, the settings, the stills)
 * start with the second part, so a reader swiping on reads nothing.
 */

export function ReelDetailsPanel({
  item,
  width,
  height,
  topInset,
  bottomInset,
  landed,
  closing,
  groundStyle,
  stageStyle,
  commentsOpen,
  onOpenComments,
  onCloseComments,
  authReturnTo,
  deliveryId,
  initialReplyToId,
  initialSection,
  onCommentCountChange,
  onActionsOpen,
  onCreatorOpen,
  onRecreate,
  onSave,
  onShare,
  remixLoading,
  saveLoading,
}: {
  item: ImmersivePreviewItem;
  width: number;
  height: number;
  topInset: number;
  bottomInset: number;
  /** The reel has landed: not growing out of its tile any more. */
  landed: boolean;
  /** The reel's close, which takes the panel out as it sets off (lib/reel-closing.ts). */
  closing: ReelClosing;
  /**
   * The reel's own ground as its zoom runs (`useMediaZoomStage`'s `groundStyle`
   * and `stageStyle`): the panel's side darkens with the reel as a post grows
   * out of its tile, and clears with it as it shrinks back, so the screen
   * beneath never shows beside a landed picture. The details then fade in.
   */
  groundStyle?: StyleProp<ViewStyle>;
  stageStyle?: StyleProp<ViewStyle>;
  /** The thread, in place of the details. */
  commentsOpen: boolean;
  onOpenComments: () => void;
  onCloseComments: () => void;
  authReturnTo: string;
  deliveryId: string | null;
  initialReplyToId: string | null;
  initialSection?: PostDetailsSection;
  onCommentCountChange: (commentCount: number) => void;
  onActionsOpen: () => void;
  onCreatorOpen: (item: ImmersivePreviewItem) => void;
  onRecreate: (item: ImmersivePreviewItem) => void;
  onSave: (item: ImmersivePreviewItem) => void;
  onShare: (item: ImmersivePreviewItem) => void;
  remixLoading: boolean;
  saveLoading: boolean;
}) {
  const theme = useAppTheme();
  const reducedMotion = useReducedMotion();
  const closed = useReelClosing(closing);
  const shown = landed && !closed;
  const [appearance] = useState(() => new Animated.Value(shown ? 1 : 0, { useNativeDriver: true }));

  // The post the panel draws, a render behind the reel, and how many parts of
  // its page are built: its facts on landing, a part more each step at rest.
  const shownItem = useDeferredValue(item);
  const [build, setBuild] = useState(() => ({ id: item.id, parts: 1 }));
  const parts = build.id === shownItem.id ? build.parts : 1;
  useEffect(() => {
    if (!shown || parts >= REEL_DETAILS_PAGE_PARTS) return undefined;
    const timer = setTimeout(() => setBuild({ id: shownItem.id, parts: parts + 1 }), REEL_SLIDE_BUILD_STEP_MS);
    return () => clearTimeout(timer);
  }, [parts, shown, shownItem.id]);

  useEffect(() => {
    const animation = Animated.timing(appearance, {
      toValue: shown ? 1 : 0,
      duration: reducedMotion ? 0 : shown ? 220 : 140,
      easing: shown ? Easing.out(Easing.cubic) : Easing.in(Easing.quad),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [appearance, reducedMotion, shown]);

  const translateX = appearance.interpolate({ inputRange: [0, 1], outputRange: [reducedMotion ? 0 : 12, 0] });
  const threadPostId = shownItem.canComment ? shownItem.showcasePostId ?? null : null;

  return (
    <View style={{ width, height }}>
    <PanelGround groundStyle={groundStyle} stageStyle={stageStyle} />
    <Animated.View
      pointerEvents={shown ? 'auto' : 'none'}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
      style={{
        flex: 1,
        opacity: appearance,
        transform: [{ translateX }],
      }}
    >
      {commentsOpen && threadPostId ? (
        <View style={{ flex: 1 }}>
          {/* The details page's header, with its way back to the details. */}
          <View style={{ paddingTop: topInset + 4, paddingBottom: 6, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <IconButton icon={BackGlyph} label="Back to details" onPress={onCloseComments} />
            <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.text, ...appTheme.type.cardTitle, fontWeight: '800' }}>
              {getDetailsTitle(shownItem)}
            </Text>
          </View>
          <PostComments
            key={threadPostId}
            presentation="panel"
            postId={threadPostId}
            postCreatorId={shownItem.creatorId ?? null}
            postTitle={shownItem.title}
            commentCount={shownItem.commentCount}
            authReturnTo={authReturnTo}
            deliveryId={deliveryId}
            initialReplyToId={initialReplyToId}
            onClose={onCloseComments}
            onCommentCountChange={onCommentCountChange}
          />
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <PostDetailsPage
            key={shownItem.id}
            active={parts > 1}
            authReturnTo={authReturnTo}
            bottomInset={bottomInset}
            height={height}
            item={shownItem}
            initialSection={initialSection}
            onActionsOpen={onActionsOpen}
            onComments={threadPostId ? onOpenComments : undefined}
            onCreatorOpen={onCreatorOpen}
            onRecreate={onRecreate}
            onSave={onSave}
            onShare={onShare}
            parts={parts}
            remixLoading={remixLoading}
            saveLoading={saveLoading}
            topInset={topInset}
            width={width}
          />
        </View>
      )}
    </Animated.View>
    </View>
  );
}

/**
 * The panel's place while no post stands in it: the reel's first load, so the
 * reel is laid out in its pane from the first frame and does not move over when
 * the post arrives, and the reel's closing slide. Given the reel's ground, it
 * clears with the reel as a close shrinks it.
 */
export function ReelDetailsPanelGround({
  width,
  groundStyle,
  stageStyle,
}: {
  width: number;
  groundStyle?: StyleProp<ViewStyle>;
  stageStyle?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={{ width }}>
      <PanelGround groundStyle={groundStyle} stageStyle={stageStyle} />
    </View>
  );
}

/** The panel's dark ground and its edge, drawn with the reel's ground as the zoom runs. */
function PanelGround({ groundStyle, stageStyle }: { groundStyle?: StyleProp<ViewStyle>; stageStyle?: StyleProp<ViewStyle> }) {
  const theme = useAppTheme();
  return (
    <Reanimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, stageStyle]}>
      <Reanimated.View
        style={[{
          flex: 1,
          borderLeftWidth: StyleSheet.hairlineWidth,
          borderLeftColor: theme.colors.border,
          backgroundColor: theme.colors.app,
        }, groundStyle]}
      />
    </Reanimated.View>
  );
}
