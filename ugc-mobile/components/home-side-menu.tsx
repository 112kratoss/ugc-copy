import type { User } from '@supabase/auth-js';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import {
  BadgeCheck,
  ChevronRight,
  CircleHelp,
  Crown,
  Gift,
  LayoutDashboard,
  LogIn,
  LogOut,
  PackageOpen,
  Settings,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import {
  Animated,
  BackHandler,
  Modal,
  PanResponder,
  type ModalProps,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SHEET_DISMISS_DISTANCE, SHEET_DISMISS_VELOCITY } from '@/components/sheet-chrome';
import { BrandLockup, IconButton } from '@/components/ui';
import { showMessageDialog } from '@/lib/dialog';
import { useMenuHandoff } from '@/lib/menu-handoff';
import { menuRowArrivesInPlace, menuRowHref } from '@/lib/menu-screen-arrival';
import { useReducedMotion } from '@/lib/motion';
import { CloseGlyph } from '@/lib/platform-glyphs';
import { formatUsdCents } from '@/lib/home-view-model';
import { resolvedBottomInset, resolvedTopInset } from '@/lib/safe-area';
import { CREDIT_BALANCE_LOADING_LABEL, UNKNOWN_AMOUNT_LABEL, formatCreditAmount } from '@/lib/pricing';
import { hexWithAlpha } from '@/lib/eased-fade';
import { appTheme } from '@/lib/theme';
import { windowClassFor } from '@/lib/window-class';
import { UNLOCKED_RECIPES_LABEL, UNLOCKED_RECIPES_PATH } from '@/lib/recipe-unlocked-notice';
import { SUPPORT_CONVERSATION_PATH } from '@/lib/support-conversation-policy/support-conversation-policy';
import { SUPPORT_HUB_WORDS } from '@/lib/support-hub-policy/support-hub-policy';
import { useAppTheme } from '@/lib/theme-context';
import type { ProfileResponse } from '@/lib/types';

/** Below this the drag is still ambiguous with a tap or a vertical scroll. */
const DRAWER_DRAG_CLAIM_DISTANCE = 8;
/** A row's unread dot, before its chevron. */
const MENU_ROW_DOT_SIZE = 8;
const HELP_AND_SUPPORT_LABEL = 'Help & Support';
// Keeps the panel's drop shadow past the screen edge while it is closed.
const DRAWER_HIDDEN_SLOP = 64;
const IS_TEST_ENVIRONMENT = typeof process !== 'undefined' && process.env.NODE_ENV === 'test';
const FallbackModal = ({ children, visible }: ModalProps) => (
  visible ? <>{children}</> : null
);
const AnimatedView = (IS_TEST_ENVIRONMENT ? View : Animated.View) as typeof Animated.View;
const ModalSurface: React.ComponentType<ModalProps> = IS_TEST_ENVIRONMENT ? FallbackModal : Modal;

interface HomeSideMenuProps {
  visible: boolean;
  onClose: () => void;
  user: User | null;
  profile: ProfileResponse | null | undefined;
  /** Null until the balance is known; never drawn as 0, which reads as an empty balance. */
  credits: number | null;
  /**
   * Lifetime tracked earnings, the figure Your Sales calls by that name. Null
   * until the profile has answered; drawn as a dash, never as $0.
   */
  totalSalesUsdCents: number | null;
  onSignOut: () => Promise<void>;
  /**
   * An update in Help & Support is newer than this phone's last look at
   * Updates: a dot on the Help & Support row. False until that is known.
   */
  supportUpdatesUnseen?: boolean;
}

export function HomeSideMenu({
  visible,
  onClose,
  user,
  profile,
  credits,
  totalSalesUsdCents,
  onSignOut,
  supportUpdatesUnseen = false,
}: HomeSideMenuProps) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const topInset = resolvedTopInset(insets.top);
  const bottomInset = resolvedBottomInset(insets.bottom);
  const drawerWidth = Math.min(Math.max(width * 0.84, 280), 360, Math.max(0, width - 48));
  // On a foldable or a tablet the drawer keeps its account button in view as a
  // footer, with the rows scrolling between it and the status bar: held
  // sideways a tablet is too short for the whole drawer, which cut the button
  // in half at rest and scrolled the brand under the clock (Phase 0,
  // `android-20`). A phone's window draws the drawer as it always has: one
  // scroll, the button at its end.
  const pinnedAccountButton = windowClassFor(width) !== 'compact';
  const displayName =
    profile?.displayName?.trim() ||
    user?.user_metadata?.full_name ||
    user?.email?.split('@')[0] ||
    'Guest creator';
  const handle = profile?.username?.trim()
    ? `@${profile.username}`
    : user?.email ?? 'Sign in to save and sync your work';
  const initial = displayName.trim().charAt(0).toUpperCase() || 'A';
  // Unknown until the profile request answers: a 0 would read as an empty balance.
  const balanceKnown = credits !== null;
  const reduceMotionEnabled = useReducedMotion();
  // A row opens its screen at the tap, and the drawer stays until that screen
  // has been built under it (`lib/menu-handoff.ts`). It used to close as it
  // pushed: expo-router builds a pushed screen a render later, so the drawer
  // slid away first and Home showed until Settings came in, 450–860 ms after
  // the tap (Pixel 9a emulator, 2026-11-03).
  const handoff = useMenuHandoff<string>({ visible, onClose, closeOnNavigationAway: true });
  const open = visible && !handoff.leaving;
  const [rendered, setRendered] = useState(open);
  const progress = useRef(createAnimatedValue(open ? 1 : 0)).current;

  useEffect(() => {
    if (open) setRendered(true);
  }, [open]);

  useEffect(() => {
    if (!rendered) return;

    animateProgress(progress, open ? 1 : 0, reduceMotionEnabled, () => {
      if (!open) setRendered(false);
    });
  }, [open, progress, reduceMotionEnabled, rendered]);

  // While a row's screen is opening under it, Back is swallowed: closing then
  // would slide the drawer off over Home before the screen is drawn, with the
  // screen still on its way (review of #974).
  const screenOpening = handoff.chosen !== null;
  useEffect(() => {
    if (IS_TEST_ENVIRONMENT || !open || !BackHandler.addEventListener) return;

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!screenOpening) onClose();
      return true;
    });

    return () => subscription.remove();
  }, [onClose, open, screenOpening]);

  const openScreen = (path: string) => {
    // A Stack screen arrives in place under the menu, which leaves once it is
    // on screen (lib/menu-screen-arrival.ts).
    handoff.handOff(path, () => router.push(menuRowHref(path) as never), {
      awaitArrival: menuRowArrivesInPlace(path),
    });
  };
  // A row whose screen is being built stays drawn as pressed until the drawer leaves.
  const held = (path: string, pressed: boolean) => pressed || handoff.chosen === path;

  const handleAuthPress = async () => {
    if (!user) {
      openScreen('/auth');
      return;
    }
    if (!handoff.claim()) return;
    // A sign-out opens no screen, so the menu steps aside at once: the
    // app-wide cover in components/sign-out-overlay.tsx shows the progress; it
    // draws in the app's own window, which this menu's Modal would otherwise
    // sit on top of.
    onClose();
    try {
      await onSignOut();
    } catch {
      showMessageDialog({ title: 'Could not sign out', message: 'Please try again.' });
    }
  };

  // Revealed by dragging in from the left edge, so it closes by dragging back
  // to it. Motion: "Strive for realistic feedback motion that follows people's
  // gestures and expectations … if someone reveals a view by sliding it down
  // from the top, they don't expect to dismiss the view by sliding it to the
  // side." Tapping the backdrop or Close still works; this is the shortcut.
  //
  // Claimed in the capture phase, and only for a drag that is dominantly
  // leftward: the drawer's body is a ScrollView that would otherwise own every
  // move, and capture is what lets the parent take a horizontal drag back from
  // it without touching vertical scrolling or taps.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // A brand-new offset for every opening, the way `useSheetDismissDrag` does
  // it, rather than one value reset in place. Once the native driver has
  // touched an `Animated.Value` it carries history across the panel's unmount
  // — a dropped native node, a read-back of its last native value scheduled at
  // detach, a JS mirror that read-back overwrites later — and a `setValue(0)`
  // on it while nothing is attached trusts the order those land in. The sheets
  // reopened one drag-offset too low about one time in five that way.
  const [opening, setOpening] = useState(() => ({ visible, dragX: createAnimatedValue(0) }));
  if (opening.visible !== visible) {
    setOpening({ visible, dragX: visible ? createAnimatedValue(0) : opening.dragX });
  }
  const dragX = opening.dragX;

  const closeDrag = useMemo(() => PanResponder?.create?.({
    onMoveShouldSetPanResponderCapture: (_event, gesture) => (
      gesture.dx < -DRAWER_DRAG_CLAIM_DISTANCE && Math.abs(gesture.dx) > Math.abs(gesture.dy)
    ),
    onPanResponderMove: (_event, gesture) => {
      dragX?.setValue(Math.min(0, gesture.dx));
    },
    onPanResponderRelease: (_event, gesture) => {
      if (gesture.vx < -SHEET_DISMISS_VELOCITY || gesture.dx < -SHEET_DISMISS_DISTANCE) {
        onCloseRef.current();
        return;
      }
      if (dragX && Animated?.spring) {
        // Same surface, same spring as the entrance. These were the literals
        // 190/13 — numerically the theme's tension/friction, copied by hand,
        // so they looked correct while tracking nothing.
        Animated.spring(dragX, { toValue: 0, useNativeDriver: true, ...appTheme.motion.spring.panel }).start();
      } else {
        dragX?.setValue(0);
      }
    },
    onPanResponderTerminate: () => {
      dragX?.setValue(0);
    },
  }), [dragX]);

  // The slide's and the backdrop's nodes are built once per opening, not on
  // every render. The drawer re-renders mid-slide: its owner's close lands a
  // render after its exit over the chosen screen has begun, and nodes built
  // anew there are connected to the views again under the running slide.
  // Drawn from the root, where that came on every exit, the drawer was filmed
  // stopping for 72 ms on its way out (Pixel 9a emulator, 2026-11-03). The
  // compiler skips this component, so the memos are written out.
  const backdropOpacity = useMemo(() => (
    progress
      ? progress.interpolate({ inputRange: [0, 1], outputRange: [0, 0.64 * theme.dim.scale] })
      : 0.64
  ), [progress, theme.dim.scale]);
  // No opacity ramp on the panel itself. The old 0.86 -> 1 fade existed to
  // paper over a drawer that barely moved; a surface that slides in from the
  // edge should not also dissolve into place. The backdrop still fades.
  const entryTranslateX = useMemo(() => (
    progress
      ? progress.interpolate({
          inputRange: [0, 1],
          // Its own width plus slop for the shadow. The panel casts
          // `16px 0 40px`, so parking it at exactly -drawerWidth would leave
          // roughly 56pt of shadow spilling across the closed screen.
          outputRange: [-(drawerWidth + DRAWER_HIDDEN_SLOP), 0],
        })
      : 0
  ), [drawerWidth, progress]);
  // Folded into one transform entry rather than stacked: a JS-driven value
  // beside a native-driven one on the same view does not compose.
  const drawerTranslateX = useMemo(() => (
    progress && dragX
      ? Animated.add(entryTranslateX, dragX)
      : entryTranslateX
  ), [dragX, entryTranslateX, progress]);

  const accountButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={user ? 'Sign out' : 'Sign in'}
      onPress={() => void handleAuthPress()}
      style={({ pressed }) => ({
        minHeight: 52,
        borderRadius: appTheme.radii.md,
        borderCurve: 'continuous',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        borderWidth: 1,
        borderColor: user ? theme.semantic.danger.border : theme.colors.primaryFill,
        backgroundColor: user
          ? (pressed ? theme.colors.surfaceStrong : theme.semantic.danger.background)
          : (held('/auth', pressed) ? theme.colors.primaryFillPressed : theme.colors.primaryFill),
        opacity: held('/auth', pressed) ? appTheme.opacity.pressed : 1,
      })}
    >
      {user ? <LogOut size={20} color={theme.colors.danger} /> : <LogIn size={20} color={theme.colors.onPrimary} />}
      <Text style={{ color: user ? theme.colors.danger : theme.colors.onPrimary, fontSize: 15, lineHeight: 20, fontWeight: '800' }}>{user ? 'Sign out' : 'Sign in'}</Text>
    </Pressable>
  );

  return (
    <ModalSurface
      visible={rendered}
      transparent
      animationType="none"
      presentationStyle="overFullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View pointerEvents={open ? 'auto' : 'none'} style={{ flex: 1, flexDirection: 'row' }}>
        <AnimatedView
          importantForAccessibility="no-hide-descendants"
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: theme.dim.color,
            opacity: backdropOpacity,
          }}
        >
          <Pressable accessible={false} onPress={onClose} style={{ flex: 1 }} />
        </AnimatedView>

        <AnimatedView
          {...(closeDrag?.panHandlers ?? {})}
          accessibilityViewIsModal
          importantForAccessibility="yes"
          style={{
            width: drawerWidth,
            // With the button pinned, the rows scroll below the status bar
            // rather than under it.
            paddingTop: pinnedAccountButton ? topInset : 0,
            borderRightWidth: 1,
            borderRightColor: theme.colors.border,
            backgroundColor: theme.colors.background,
            transform: [{ translateX: drawerTranslateX }],
            boxShadow: theme.shadow.drawer.boxShadow,
          }}
        >
          <ScrollView
            keyboardShouldPersistTaps="never"
            // Where the rows can run on under the pinned button, the platform's
            // scrollbar says they scroll: on a short window a row can end
            // exactly at the button, with nothing cut to show there is more.
            // Android keeps it drawn while there is anything to scroll.
            showsVerticalScrollIndicator={pinnedAccountButton}
            persistentScrollbar={pinnedAccountButton}
            contentContainerStyle={{
              flexGrow: 1,
              gap: 16,
              paddingTop: (pinnedAccountButton ? 0 : topInset) + 12,
              paddingBottom: pinnedAccountButton ? 16 : bottomInset + 16,
              paddingHorizontal: 16,
            }}
          >
            <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 }}>
                <BrandLockup />
              </View>
              <IconButton icon={CloseGlyph} label="Close menu" onPress={onClose} />
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={user ? `Open profile for ${displayName}` : 'Open profile and sign-in options'}
              onPress={() => openScreen('/profile')}
              style={({ pressed }) => ({
                minHeight: 88,
                borderRadius: appTheme.radii.lg,
                borderCurve: 'continuous',
                borderWidth: 1,
                borderColor: held('/profile', pressed) ? theme.colors.primaryStrong : theme.colors.border,
                padding: 14,
                backgroundColor: held('/profile', pressed) ? theme.colors.pressed : theme.colors.panel,
                opacity: held('/profile', pressed) ? appTheme.opacity.pressed : 1,
              })}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View
                  style={{
                    width: 54,
                    height: 54,
                    borderRadius: appTheme.radii.pill,
                    overflow: 'hidden',
                    borderWidth: 1,
                    borderColor: theme.colors.primaryStrong,
                    backgroundColor: theme.colors.pressed,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {profile?.avatarUrl ? (
                    <Image source={{ uri: profile.avatarUrl }} contentFit="cover" style={{ position: 'absolute', inset: 0 }} />
                  ) : (
                    <Text style={{ color: theme.colors.primary, fontSize: 21, fontWeight: '800' }}>{initial}</Text>
                  )}
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text numberOfLines={1} style={{ color: theme.colors.text, fontSize: 17, lineHeight: 22, fontWeight: '800', flexShrink: 1 }}>
                      {displayName}
                    </Text>
                    {user ? <BadgeCheck size={17} color={theme.colors.primary} /> : null}
                  </View>
                  <Text
                    numberOfLines={user ? 1 : 2}
                    style={{ color: theme.colors.muted, fontSize: 13, lineHeight: 18, fontWeight: '600' }}
                  >
                    {handle}
                  </Text>
                </View>
                <ChevronRight size={19} color={theme.colors.muted} />
              </View>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={balanceKnown ? `${formatCreditAmount(credits)} credits. Open credits` : 'Credits, balance loading. Open credits'}
              onPress={() => openScreen('/pricing')}
              style={({ pressed }) => ({
                minHeight: 68,
                borderRadius: appTheme.radii.lg,
                borderCurve: 'continuous',
                borderWidth: 1,
                borderColor: held('/pricing', pressed) ? hexWithAlpha(theme.colors.amber, 0.34) : theme.colors.border,
                paddingHorizontal: 14,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                backgroundColor: held('/pricing', pressed) ? hexWithAlpha(theme.colors.amber, 0.08) : theme.colors.panel,
                opacity: held('/pricing', pressed) ? appTheme.opacity.pressed : 1,
              })}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
                <View style={{ width: 44, height: 44, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: hexWithAlpha(theme.colors.amber, 0.12) }}>
                  <Crown size={21} color={theme.colors.amber} />
                </View>
                <View style={{ gap: 1, minWidth: 0, flex: 1 }}>
                  <Text style={{ color: theme.colors.text, fontSize: 18, lineHeight: 23, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{balanceKnown ? `${formatCreditAmount(credits)} Credits` : 'Credits'}</Text>
                  <Text style={{ color: theme.colors.muted, fontSize: 12, lineHeight: 16, fontWeight: '600' }}>{balanceKnown ? 'View balance and packs' : CREDIT_BALANCE_LOADING_LABEL}</Text>
                </View>
              </View>
              <ChevronRight size={19} color={theme.colors.muted} />
            </Pressable>

            <View
              accessibilityLabel={totalSalesUsdCents === null ? 'Tracked earnings loading' : `Tracked earnings ${formatUsdCents(totalSalesUsdCents)}`}
              style={{
                minHeight: 72,
                borderRadius: appTheme.radii.lg,
                borderCurve: 'continuous',
                borderWidth: 1,
                borderColor: theme.colors.border,
                padding: 14,
                backgroundColor: theme.colors.panel,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ width: 44, height: 44, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: hexWithAlpha(theme.colors.workflow, 0.10) }}>
                  <Wallet size={21} color={theme.colors.success} />
                </View>
                <View style={{ gap: 1, minWidth: 0, flex: 1 }}>
                  <Text style={{ color: theme.colors.muted, fontSize: 11, lineHeight: 15, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 }}>Tracked earnings</Text>
                  <Text style={{ color: totalSalesUsdCents === null ? theme.colors.muted : theme.colors.text, fontSize: 22, lineHeight: 28, fontWeight: '800', fontVariant: ['tabular-nums'] }}>
                    {totalSalesUsdCents === null ? UNKNOWN_AMOUNT_LABEL : formatUsdCents(totalSalesUsdCents)}
                  </Text>
                </View>
              </View>
            </View>

            <View style={{ gap: 8 }}>
              <MenuRow icon={<Gift size={21} color={theme.colors.commerce} />} label="Invite & Earn" chosen={handoff.chosen === '/invite'} onPress={() => openScreen('/invite')} />
              <MenuRow icon={<LayoutDashboard size={21} color={theme.colors.text} />} label="Recipe Sales" chosen={handoff.chosen === '/seller-dashboard'} onPress={() => openScreen('/seller-dashboard')} />
              {/* The recipes this account unlocked from other creators, in the
                  glossary's words: "Your Recipes" read like the ones it made. */}
              <MenuRow icon={<PackageOpen size={21} color={theme.colors.text} />} label={UNLOCKED_RECIPES_LABEL} chosen={handoff.chosen === UNLOCKED_RECIPES_PATH} onPress={() => openScreen(UNLOCKED_RECIPES_PATH)} />
              <View style={{ height: 1, backgroundColor: theme.colors.borderSubtle, marginVertical: 4 }} />
              <MenuRow icon={<Settings size={21} color={theme.colors.text} />} label="Settings" chosen={handoff.chosen === '/settings'} onPress={() => openScreen('/settings')} />
              {/* Straight into the support chat (owner, 2026-11-26): its screen
                  answers a guest with sign-in and the email beside it. The dot
                  says an update is waiting under Help & Support's Updates. */}
              <MenuRow
                icon={<CircleHelp size={21} color={theme.colors.text} />}
                label={HELP_AND_SUPPORT_LABEL}
                accessibilityLabel={supportUpdatesUnseen ? `${HELP_AND_SUPPORT_LABEL}, ${SUPPORT_HUB_WORDS.unreadUpdates}` : HELP_AND_SUPPORT_LABEL}
                dot={supportUpdatesUnseen}
                chosen={handoff.chosen === SUPPORT_CONVERSATION_PATH}
                onPress={() => openScreen(SUPPORT_CONVERSATION_PATH)}
              />
            </View>

            {pinnedAccountButton ? null : <View style={{ flex: 1, minHeight: 16 }} />}

            {pinnedAccountButton ? null : accountButton}
          </ScrollView>
          {pinnedAccountButton ? (
            <View
              style={{
                paddingHorizontal: 16,
                paddingTop: 12,
                paddingBottom: bottomInset + 16,
                borderTopWidth: 1,
                borderTopColor: theme.colors.borderSubtle,
              }}
            >
              {accountButton}
            </View>
          ) : null}
        </AnimatedView>
      </View>
    </ModalSurface>
  );
}

function MenuRow({
  icon,
  label,
  accessibilityLabel,
  dot = false,
  chosen,
  onPress,
}: {
  icon: React.ReactNode;
  label: string;
  /** Spoken in the label's place, when the row says more than its word (an unread dot). */
  accessibilityLabel?: string;
  /** Something new behind the row: a dot in the badge colour before the chevron. */
  dot?: boolean;
  /** Its screen is being built under the drawer: drawn as pressed until the drawer leaves. */
  chosen: boolean;
  onPress: () => void;
}) {
  const theme = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 52,
        borderRadius: appTheme.radii.md,
        borderCurve: 'continuous',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 12,
        backgroundColor: pressed || chosen ? theme.colors.pressed : theme.colors.surface,
        opacity: pressed || chosen ? appTheme.opacity.pressed : 1,
      })}
    >
      <View style={{ width: 36, height: 36, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.surfaceStrong }}>
        {icon}
      </View>
      <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.text, fontSize: 15, lineHeight: 20, fontWeight: '700' }}>
        {label}
      </Text>
      {dot ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            width: MENU_ROW_DOT_SIZE,
            height: MENU_ROW_DOT_SIZE,
            borderRadius: appTheme.radii.pill,
            backgroundColor: theme.colors.badge,
          }}
        />
      ) : null}
      <ChevronRight size={18} color={theme.colors.muted} />
    </Pressable>
  );
}

function createAnimatedValue(initialValue: number): Animated.Value | null {
  if (IS_TEST_ENVIRONMENT) return null;
  return new Animated.Value(initialValue);
}

/**
 * Drive the drawer's entrance and exit.
 *
 * A spring, not a timing. The previous `Animated.timing` passed no `easing`,
 * so it fell back to React Native's default `easeInOut` — a symmetric curve
 * that starts slow, which reads as lag on a surface the user just tapped for,
 * and then arrives with no settle at all. That is the whole of why this drawer
 * felt harsh next to the rest of the app.
 */
function animateProgress(
  progress: Animated.Value | null,
  toValue: number,
  reduceMotionEnabled: boolean,
  onComplete: () => void
) {
  if (!progress || !Animated?.spring || reduceMotionEnabled) {
    progress?.setValue(toValue);
    onComplete();
    return;
  }

  progress.stopAnimation();
  Animated.spring(progress, {
    toValue,
    ...appTheme.motion.spring.panel,
    useNativeDriver: true,
  }).start(({ finished }) => {
    if (finished) onComplete();
  });
}
