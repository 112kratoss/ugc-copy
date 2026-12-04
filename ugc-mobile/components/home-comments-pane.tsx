import { X } from 'lucide-react-native';
import React, { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Text, View } from 'react-native';

import { PostComments } from '@/components/comments-sheet';
import { sheetPanelStyle } from '@/components/sheet-chrome';
import { IconButton } from '@/components/ui';
import type { HomeCommentsPlace } from '@/lib/home-comments-pane';
import { homeFeedPostTitle } from '@/lib/home-feed-view-model';
import { useReducedMotion } from '@/lib/motion';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import type { ShowcaseFeedItem } from '@/lib/types';
import { useHardwareBack } from '@/lib/use-hardware-back';

/**
 * Home's thread beside the feed (W4 of the foldables and tablets plan).
 *
 * Where the frame holds two panes, a post's comments open as a panel in the
 * context rail's place, beside the post they belong to, and the rail gives way
 * under it until it closes. The panel is the comments sheet docked: the same
 * `PostComments`, on the sheet's surface, with its rounded top, its header
 * naming the post and a close beside it. In one pane the thread is the
 * comments sheet itself, as on a phone. One host draws both, so a fold, a turn
 * or the sidebar folding with the thread open keeps the one thread, its draft
 * and the reply it answers, and never shows two.
 *
 * The rail and the panel cross on one value (`createHomeCommentsCrossing`):
 * the panel comes in over 240 ms from a little to the right, the rail fading
 * out under it, and leaves faster than it came. The column never moves or
 * changes width: the panel stands where the rail stood.
 */

const OPEN_MS = 240;
const CLOSE_MS = 180;
// The side menu's curve (`magic-side-menu`): a quick start that settles.
const CROSSING_EASING = Easing.bezier(0.23, 1, 0.32, 1);
// The panel's slide as it comes; none under reduced motion.
const ENTRANCE_SHIFT = 16;
// What a sheet's host draws in place: nothing. The sheet stands in the app's
// overlay host, at the root (`Overlay`).
const SHEET_HOST = { position: 'absolute', width: 0, height: 0 } as const;

/** Why the thread closed: the reader's close, Back, or the thread itself (a sign-in it asked for, the sheet's own closes). */
export type HomeCommentsCloseReason = 'control' | 'back' | 'thread';

// mobile-runtime.md: a value the native driver animates is its own from the
// first value. Written from JS before its first native animation, it would
// reach the rail and the panel through setNativeProps, which Fabric applies
// again at every later layout, over what the native driver has drawn since
// (as `sheet-chrome`'s values). Nothing here writes it from JS: a change of
// posture too puts it at rest through the native driver.
const NATIVE_FROM_THE_START = { useNativeDriver: true };

/** The value the rail and the panel cross on: 0 with the rail in view, 1 with the panel. */
export function createHomeCommentsCrossing() {
  return new Animated.Value(0, NATIVE_FROM_THE_START);
}

/**
 * The rail's place beside the column. While the thread covers it the rail
 * stays mounted, faded out, and out of reach of fingers and screen readers;
 * it comes back as the thread leaves.
 */
export function HomeRailSlot({
  crossing,
  place,
  covered,
  children,
}: {
  crossing: Animated.Value;
  place: { left: number; width: number };
  covered: boolean;
  children: ReactNode;
}) {
  // Gone by the time the panel is most of the way in, so the two never show at once for long.
  const opacity = useMemo(
    () => crossing.interpolate({ inputRange: [0, 0.6], outputRange: [1, 0], extrapolate: 'clamp' }),
    [crossing],
  );
  return (
    <Animated.View
      pointerEvents={covered ? 'none' : 'box-none'}
      accessibilityElementsHidden={covered}
      importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
      style={{ position: 'absolute', top: 0, bottom: 0, left: place.left, width: place.width, opacity }}
    >
      {children}
    </Animated.View>
  );
}

type HeadingNode = React.ComponentRef<typeof Text>;

function focusForAccessibility(view: HeadingNode | null) {
  if (!view) return;
  try {
    AccessibilityInfo.sendAccessibilityEvent(view, 'focus');
  } catch {
    // No screen reader API here (a focused test): the panel is still reachable.
  }
}

export function HomeCommentsPane({
  item,
  replyToId,
  place,
  crossing,
  inFront,
  onClose,
  onPanelShowingChange,
}: {
  /** The post whose thread is open, or null. */
  item: ShowcaseFeedItem | null;
  /** The comment a reply was being written to when the thread was opened (a sign-in's way back). */
  replyToId: string | null;
  /** The rail's place on a two-pane frame, where the thread is a panel; null in one pane, where it is the sheet. */
  place: HomeCommentsPlace | null;
  crossing: Animated.Value;
  /** Whether Home is the screen in front: the panel claims Back only then (`useHardwareBack`). */
  inFront: boolean;
  onClose: (reason: HomeCommentsCloseReason) => void;
  /**
   * Whether a thread stands beside the feed, its exit included: Home keeps the
   * column clear of the rail's place until it has gone. Never true in one
   * pane, where the thread is the sheet, over the feed.
   */
  onPanelShowingChange?: (showing: boolean) => void;
}) {
  const theme = useAppTheme();
  const reducedMotion = useReducedMotion();
  const panel = place !== null;
  const open = item !== null;

  // The thread on screen: the open one, or in the panel the one leaving, until
  // its exit ends. The sheet's host lets it go at once, as Home always did.
  const [held, setHeld] = useState<{ item: ShowcaseFeedItem; replyToId: string | null } | null>(
    item ? { item, replyToId } : null,
  );
  if (item && (held?.item !== item || held?.replyToId !== replyToId)) setHeld({ item, replyToId });
  if (!item && held && !panel) setHeld(null);
  const shown = item ? { item, replyToId } : held;
  const showing = shown !== null;
  const leaving = panel && !open;
  const panelShowing = panel && showing;
  useEffect(() => {
    onPanelShowingChange?.(panelShowing);
  }, [onPanelShowingChange, panelShowing]);

  // The crossing: an entrance when the thread opens beside the feed, an exit
  // when it closes. A change of posture (a fold, a turn) is no entrance: the
  // panel is put where it now stands, at rest. In one pane the sheet runs its
  // own motion, and the rail is not drawn.
  const postureRef = useRef(panel);
  useEffect(() => {
    const postureChanged = postureRef.current !== panel;
    postureRef.current = panel;
    if (!panel) return;
    if (postureChanged) {
      // At rest at once, by the native driver: a write from JS (`setValue`)
      // never reached a panel just mounted (a sheet opened upright and turned
      // into two panes stood there drawn at nothing on the emulator). React
      // Native runs a zero-length timing on the native driver too, so as not
      // to mix JS and native animations (`TimingAnimation`). The curve does
      // nothing at no length; it is named as every timing's is.
      const rest = Animated.timing(crossing, {
        toValue: open ? 1 : 0,
        duration: 0,
        easing: CROSSING_EASING,
        useNativeDriver: true,
      });
      rest.start();
      if (!open) setHeld(null);
      return () => rest.stop();
    }
    if (!open && !showing) return;
    const animation = Animated.timing(crossing, {
      toValue: open ? 1 : 0,
      duration: reducedMotion ? 0 : open ? OPEN_MS : CLOSE_MS,
      easing: CROSSING_EASING,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished && !open) setHeld(null);
    });
    // Interruptible: a close during the entrance, or an open during the exit,
    // stops this one where it stands and runs from there.
    return () => animation.stop();
  }, [crossing, open, panel, reducedMotion, showing]);

  const slide = useMemo(
    () => crossing.interpolate({ inputRange: [0, 1], outputRange: [reducedMotion ? 0 : ENTRANCE_SHIFT, 0] }),
    [crossing, reducedMotion],
  );

  // Back closes the panel while Home is in front. Under a screen pushed over
  // Home it is that screen's; the sheet claims its own (`PostComments`).
  useHardwareBack(panel && open && inFront, () => onClose('back'));

  // Focus moves into the panel once it has come in, onto the header that names
  // it, and to the new header when another post's thread swaps in.
  const headingRef = useRef<HeadingNode>(null);
  const focusId = panel && item ? item.id : null;
  useEffect(() => {
    if (!focusId) return;
    const timer = setTimeout(() => focusForAccessibility(headingRef.current), reducedMotion ? 0 : OPEN_MS);
    return () => clearTimeout(timer);
  }, [focusId, reducedMotion]);

  if (!shown) return null;
  const title = homeFeedPostTitle(shown.item);

  return (
    <View
      pointerEvents="box-none"
      style={place ? { position: 'absolute', top: place.top, bottom: 0, left: place.left, width: place.width } : SHEET_HOST}
    >
      <Animated.View
        pointerEvents={leaving ? 'none' : 'auto'}
        accessibilityElementsHidden={leaving}
        importantForAccessibility={leaving ? 'no-hide-descendants' : 'auto'}
        style={panel ? [
          sheetPanelStyle(theme.colors),
          { flex: 1, overflow: 'hidden', opacity: crossing, transform: [{ translateX: slide }] },
        ] : undefined}
      >
        {panel ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: appTheme.spacing.compact,
              paddingTop: appTheme.spacing.compact,
              paddingLeft: appTheme.spacing.panel,
              paddingRight: appTheme.spacing.compact,
            }}
          >
            {/* The pane is named by its first heading, where a reader enters
                it: `region` names no pane on either platform, no trait on iOS
                (#1025's review, finding 7) and a plain view on Android. */}
            <Text
              ref={headingRef}
              accessibilityRole="header"
              accessibilityLabel={`Comments on ${title}`}
              numberOfLines={2}
              style={{ flex: 1, minWidth: 0, color: theme.colors.muted, ...appTheme.type.caption, fontWeight: '800' }}
            >
              {title}
            </Text>
            <IconButton icon={X} label="Close comments" variant="plain" onPress={() => onClose('control')} />
          </View>
        ) : null}
        <PostComments
          key={shown.item.id}
          presentation={panel ? 'panel' : 'sheet'}
          surface="sheet"
          enabled
          visible
          authReturnTo="/(tabs)/index"
          postId={shown.item.id}
          postCreatorId={shown.item.creator.id}
          postTitle={shown.item.title}
          commentCount={shown.item.commentCount}
          deliveryId={shown.item.recommendation?.deliveryId ?? null}
          initialReplyToId={shown.replyToId}
          onClose={() => onClose('thread')}
        />
      </Animated.View>
    </View>
  );
}
