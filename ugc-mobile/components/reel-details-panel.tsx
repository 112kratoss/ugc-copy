import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Reanimated from 'react-native-reanimated';

import { PostComments } from '@/components/comments-sheet';
import { PostDetailsPage } from '@/components/post-details-page';
import { IconButton } from '@/components/ui';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { useReducedMotion } from '@/lib/motion';
import { BackGlyph } from '@/lib/platform-glyphs';
import { getDetailsTitle, type PostDetailsSection } from '@/lib/post-details-view-model';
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
 * It fades in as the reel arrives and out as it leaves (`shown`), never popping
 * in beside a reel still growing out of its tile.
 */
export function ReelDetailsPanel({
  item,
  width,
  height,
  topInset,
  bottomInset,
  shown,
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
  /** The reel is up, not growing out of its tile or shrinking back into it. */
  shown: boolean;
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
  const [appearance] = useState(() => new Animated.Value(shown ? 1 : 0, { useNativeDriver: true }));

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
  const threadPostId = item.canComment ? item.showcasePostId ?? null : null;

  return (
    <View style={{ width, height }}>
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
              {getDetailsTitle(item)}
            </Text>
          </View>
          <PostComments
            key={threadPostId}
            presentation="panel"
            postId={threadPostId}
            postCreatorId={item.creatorId ?? null}
            postTitle={item.title}
            commentCount={item.commentCount}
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
            key={item.id}
            active
            authReturnTo={authReturnTo}
            bottomInset={bottomInset}
            height={height}
            item={item}
            initialSection={initialSection}
            onActionsOpen={onActionsOpen}
            onComments={threadPostId ? onOpenComments : undefined}
            onCreatorOpen={onCreatorOpen}
            onRecreate={onRecreate}
            onSave={onSave}
            onShare={onShare}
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
 * The panel's place while no post stands in it (the reel's first load), so the
 * reel is laid out in its pane from the first frame and does not move over
 * when the post arrives.
 */
export function ReelDetailsPanelGround({ width }: { width: number }) {
  const theme = useAppTheme();
  return (
    <View
      style={{
        width,
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderLeftColor: theme.colors.border,
        backgroundColor: theme.colors.app,
      }}
    />
  );
}
