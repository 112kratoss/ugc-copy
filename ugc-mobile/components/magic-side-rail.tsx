import { LinearGradient } from 'expo-linear-gradient';
import { PanelLeft, Plus } from 'lucide-react-native';
import { useEffect, useRef, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { CreateMenuBeside } from '@/components/magic-create-menu';
import { WorkspaceSideMenuGlyph, WORKSPACE_SIDE_MENU_LABEL } from '@/components/workspace-side-menu-glyph';
import type { MenuRect } from '@/lib/anchored-menu-layout';
import { RAIL_WIDTH, SIDEBAR_WIDTH, type AppShellLayout } from '@/lib/app-shell-layout';
import { hexWithAlpha } from '@/lib/eased-fade';
import { haptic } from '@/lib/haptics';
import { MotionView, usePressMotion, useReducedMotion, useSpringState } from '@/lib/motion';
import { reportedBottomInset, resolvedTopInset } from '@/lib/safe-area';
import { useSideMenuHost } from '@/lib/side-menu-host';
import {
  SIDE_RAIL_CREATE_SIZE,
  SIDE_RAIL_CREATE_SLOT,
  SIDE_RAIL_EDGE,
  SIDE_RAIL_HEAD_SIZE,
  SIDE_RAIL_HEAD_SLOT,
  SIDE_RAIL_ICON_CENTRE,
  SIDE_RAIL_PILL,
  SIDEBAR_LABEL_LEFT,
  SIDEBAR_ROW_WIDTH,
  sideRailColumn,
  type SideRailSlots,
} from '@/lib/side-rail-layout';
import { setSidebarFolded } from '@/lib/sidebar-preference';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/**
 * The tabs' navigation beside a wide window (foldables and tablets plan, W1):
 * the icon rail from 600pt, and from 768pt the web's labelled sidebar, which
 * folds back to the rail from the button at its head (`appShellFor`,
 * `lib/app-shell-layout.ts`). `MagicTabBar` draws it in place of the dock; it
 * holds what the dock holds (the Create disc and its running ring, Home,
 * Explore, Alerts with its badge, Profile) and, at its foot, the side menu's
 * button.
 *
 * Drawn in JS, as the dock is. UIKit's sidebar tab bar and Material's
 * NavigationRail have no binding in the binaries people have, and this ships
 * by an update over the air.
 *
 * One column at two widths (`lib/side-rail-layout.ts`): every icon keeps its
 * place, and a fold of the sidebar moves the surface's edge while the labels
 * under the icons give way to the labels beside them. The tab screens beside it
 * are laid out once for the new width at the start (the tabs layout's
 * `sceneStyle`), never at each frame: folding, the surface slides back over the
 * content as it narrows; opening, it slides out over the plain background the
 * content left. A plain surface, the screens' own background: there is nothing
 * behind it to tint (`lib/tab-bar-ambient.ts` is the dock's).
 *
 * The column is spaced to fit the window between the status bar and the
 * system's bar at the foot (`sideRailColumn`): a tablet's places stand apart
 * with their labels under the icons, and a phone held sideways closes them up
 * to 44pt controls, without the labels under the icons, so its menu is on
 * screen with no scroll.
 */

export type SideRailIcon = typeof PanelLeft;

export interface SideRailPlace {
  route: string;
  label: string;
  Icon: SideRailIcon;
}

export interface MagicSideRailProps {
  shell: AppShellLayout;
  /** The dock's places, in its order (`VISIBLE_TABS` in `magic-tab-bar.tsx`). */
  places: readonly SideRailPlace[];
  activeRoute: string | undefined;
  /** Alerts' badge, formatted (`formatBadgeCount`); null draws none. */
  alertsBadge: string | null;
  /** The Create control's label, the running count in it (`createControlLabel`). */
  createLabel: string;
  createBusy: boolean;
  /** The create menu is up: the Create control is expanded. */
  createMenuOpen: boolean;
  /** The running ring the dock draws around its disc (`GenerationRing`), drawn around this disc. */
  generationRing: ReactNode;
  onNavigate: (route: string) => void;
  /**
   * The Create control was pressed: the create menu opens at it, beside the
   * navigation, from the boxes the window read as it was pressed; null where
   * the control could not be measured, and the menu is the dock's sheet.
   */
  onCreate: (beside: CreateMenuBeside | null) => void;
}

// Unfolding takes a little longer than folding: an exit is quicker than an
// entrance, since what the eye wants next is the content (emil-design-eng).
// The strong ease-out of the overlays in `lib/motion.ts`: the surface answers
// at the press and settles, and nothing here runs past 300 ms.
const SIDEBAR_OPEN_MS = 240;
const SIDEBAR_FOLD_MS = 200;
const SIDEBAR_EASING = Easing.bezier(0.23, 1, 0.32, 1);
const CONTROL_PRESS_SCALE = appTheme.motion?.scale.pressedControl ?? 0.9;
const ICON_SIZE = appTheme.icon.feature;
const RING_ROOM = (SIDE_RAIL_CREATE_SLOT - SIDE_RAIL_CREATE_SIZE) / 2;
/** How long a press waits for the Create control's measure before opening the sheet: a detached view never answers. */
const CREATE_MEASURE_WAIT_MS = 32;

type MeasurableView = {
  measureInWindow?: (callback: (x: number, y: number, width: number, height: number) => void) => void;
};

/** A view's box as the window reads it, or null where it cannot be read. On Fabric it answers before it returns. */
function measureInWindowThen(view: MeasurableView | null, done: (box: MenuRect | null) => void) {
  let answered = false;
  const answer = (box: MenuRect | null) => {
    if (answered) return;
    answered = true;
    done(box);
  };
  if (typeof view?.measureInWindow !== 'function') {
    answer(null);
    return;
  }
  try {
    view.measureInWindow((x, y, width, height) => {
      answer([x, y, width, height].every(Number.isFinite) && width > 0 && height > 0 ? { x, y, width, height } : null);
    });
  } catch {
    answer(null);
    return;
  }
  if (!answered) setTimeout(() => answer(null), CREATE_MEASURE_WAIT_MS);
}

/**
 * The rail's labels show while the column is narrow and give way first as it
 * widens; the sidebar's come in as it reaches its width. `form` is 0 for the
 * rail, 1 for the sidebar.
 */
function useRailFormStyle(form: SharedValue<number>) {
  return useAnimatedStyle(() => ({
    opacity: interpolate(form.get(), [0, 0.45], [1, 0], Extrapolation.CLAMP),
  }));
}

function useSidebarFormStyle(form: SharedValue<number>) {
  return useAnimatedStyle(() => ({
    opacity: interpolate(form.get(), [0.4, 1], [0, 1], Extrapolation.CLAMP),
  }));
}

export function MagicSideRail({
  shell,
  places,
  activeRoute,
  alertsBadge,
  createLabel,
  createBusy,
  createMenuOpen,
  generationRing,
  onNavigate,
  onCreate,
}: MagicSideRailProps) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const sideMenu = useSideMenuHost();
  const sidebar = shell.navigation === 'sidebar';
  const inset = shell.navigationInset;
  // The top the screens beside the rail start under, and the system's own bar
  // at the foot: the rail is opaque and nothing floats over it, so it keeps
  // clear of the bar alone, not of the dock's Android floor.
  const topInset = resolvedTopInset(insets.top);
  const bottomInset = reportedBottomInset(insets.bottom);
  const column = sideRailColumn({
    windowHeight: shell.window.height,
    holdsSidebar: shell.holdsSidebar,
    topInset,
    bottomInset,
  });
  const railWidth = RAIL_WIDTH + inset;
  const sidebarWidth = SIDEBAR_WIDTH + inset;
  // The Create control stands at the rail's edge right of the inset, so where
  // the navigation ends is read from the control's own box, in the space the
  // window reads boxes in (Android's starts inside its system bars).
  const createControlLeft = inset + SIDE_RAIL_EDGE;
  const openCreate = (control: MeasurableView | null) => {
    measureInWindowThen(control, (box) => {
      onCreate(box ? { anchor: box, edge: box.x - createControlLeft + shell.navigationWidth } : null);
    });
  };

  const form = useSharedValue(sidebar ? 1 : 0);
  useEffect(() => {
    const target = sidebar ? 1 : 0;
    // Reduced motion: a cut, the surface and its labels at their new place at once.
    form.set(reducedMotion
      ? target
      : withTiming(target, { duration: sidebar ? SIDEBAR_OPEN_MS : SIDEBAR_FOLD_MS, easing: SIDEBAR_EASING }));
  }, [form, reducedMotion, sidebar]);

  const panelStyle = useAnimatedStyle(() => ({
    width: interpolate(form.get(), [0, 1], [railWidth, sidebarWidth], Extrapolation.CLAMP),
  }));

  return (
    <Animated.View
      testID="side-rail"
      style={[
        {
          position: 'absolute',
          left: 0,
          // The tab bar's view stands 1pt above the window (`MagicTabBar`), for
          // TalkBack's order; the surface starts at the window's top.
          top: 1,
          bottom: 0,
          overflow: 'hidden',
          backgroundColor: theme.colors.background,
          borderRightWidth: StyleSheet.hairlineWidth,
          borderRightColor: theme.colors.borderSubtle,
        },
        panelStyle,
      ]}
    >
      <ScrollView
        // Never scrolls where the column fits, a phone held sideways included
        // (`__tests__/side-rail-layout.test.ts`); a window shorter still, or
        // larger insets, can reach the menu at its foot.
        bounces={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        // With Explore's search keyboard up, a place opens at the first press,
        // as on the dock, and a press between the controls puts the keyboard away.
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: topInset + column.endSpace,
          paddingBottom: bottomInset + column.endSpace,
          paddingLeft: inset,
        }}
      >
        {shell.holdsSidebar ? <SideRailHead folded={!sidebar} /> : null}
        <SideRailCreate
          label={createLabel}
          busy={createBusy}
          menuOpen={createMenuOpen}
          ring={generationRing}
          sidebar={sidebar}
          form={form}
          onPress={openCreate}
        />
        {places.map((place) => (
          <SideRailControl
            key={place.route}
            role="tab"
            label={place.label}
            accessibilityLabel={place.route === 'studio' && alertsBadge ? `${place.label}, ${alertsBadge} unread` : place.label}
            Icon={place.Icon}
            active={activeRoute === place.route}
            badge={place.route === 'studio' ? alertsBadge : null}
            sidebar={sidebar}
            form={form}
            pitch={column.pitch}
            slots={column.slots}
            labelsBelow={column.labelsBelow}
            onPress={() => onNavigate(place.route)}
          />
        ))}
        <View style={{ flexGrow: 1 }} />
        {sideMenu ? (
          <SideRailControl
            role="button"
            label="Menu"
            accessibilityLabel={WORKSPACE_SIDE_MENU_LABEL}
            Icon={WorkspaceSideMenuGlyph}
            active={false}
            badge={null}
            sidebar={sidebar}
            form={form}
            pitch={column.pitch}
            slots={column.slots}
            labelsBelow={column.labelsBelow}
            onPress={sideMenu.open}
          />
        ) : null}
      </ScrollView>
    </Animated.View>
  );
}

/**
 * The head of a window that holds the sidebar: the button that folds it to the
 * rail and opens it again (the web's "Hide sidebar"), in the same place either
 * way. No name beside it: the product draws its name in one component
 * (`BrandLockup`, hig-onboarding), which at its smallest is wider than the
 * 132pt the sidebar leaves beside the button. The side menu, opened from the
 * foot of this column, carries it.
 */
function SideRailHead({ folded }: { folded: boolean }) {
  const theme = useAppTheme();
  const label = folded ? 'Show sidebar' : 'Hide sidebar';

  return (
    <View style={{ height: SIDE_RAIL_HEAD_SLOT }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: !folded }}
        onPress={() => {
          haptic.select();
          setSidebarFolded(!folded);
        }}
        style={({ pressed }) => ({
          position: 'absolute',
          left: SIDE_RAIL_ICON_CENTRE - SIDE_RAIL_HEAD_SIZE / 2,
          top: 0,
          width: SIDE_RAIL_HEAD_SIZE,
          height: SIDE_RAIL_HEAD_SIZE,
          borderRadius: SIDE_RAIL_HEAD_SIZE / 2,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: pressed ? theme.colors.surfaceStrong : theme.colors.panel,
        })}
      >
        <PanelLeft size={appTheme.icon.default} color={theme.colors.muted} />
      </Pressable>
    </View>
  );
}

/**
 * The Create disc at the head of the column, Material's place for a rail's main
 * action, with the dock's running ring around it. The sidebar names it beside
 * the disc; the whole row is the control there.
 */
function SideRailCreate({
  label,
  busy,
  menuOpen,
  ring,
  sidebar,
  form,
  onPress,
}: {
  label: string;
  busy: boolean;
  menuOpen: boolean;
  ring: ReactNode;
  sidebar: boolean;
  form: SharedValue<number>;
  /** Handed the control's own view, which the create menu opens at. */
  onPress: (control: View | null) => void;
}) {
  const theme = useAppTheme();
  const control = useRef<View>(null);
  const press = usePressMotion(false, { scale: CONTROL_PRESS_SCALE });
  const sidebarForm = useSidebarFormStyle(form);
  const discLeft = SIDE_RAIL_ICON_CENTRE - SIDE_RAIL_EDGE - SIDE_RAIL_CREATE_SIZE / 2;
  const labelLeft = discLeft + SIDE_RAIL_CREATE_SIZE + 12;

  return (
    <View style={{ height: SIDE_RAIL_CREATE_SLOT }}>
      <Pressable
        ref={control}
        // Never flattened away: the create menu opens at this view's box.
        collapsable={false}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint="Choose whether to create media or publish a post"
        accessibilityState={{ expanded: menuOpen, busy }}
        onPress={() => onPress(control.current)}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={{
          position: 'absolute',
          left: SIDE_RAIL_EDGE,
          top: RING_ROOM,
          width: sidebar ? SIDEBAR_ROW_WIDTH : SIDE_RAIL_PILL.width,
          height: SIDE_RAIL_CREATE_SIZE,
        }}
      >
        <MotionView
          style={[
            { position: 'absolute', left: discLeft, top: 0, width: SIDE_RAIL_CREATE_SIZE, height: SIDE_RAIL_CREATE_SIZE },
            press.animatedStyle,
          ]}
        >
          <View
            style={{
              flex: 1,
              borderRadius: SIDE_RAIL_CREATE_SIZE / 2,
              borderWidth: 1,
              borderColor: theme.tabBar.discRim,
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              // Each platform's disc as its dock draws it: Android's lit
              // gradient, the iPhone's coral fill.
              backgroundColor: theme.colors.primaryFill,
            }}
          >
            {Platform.OS === 'android' ? (
              <LinearGradient
                pointerEvents="none"
                colors={[theme.colors.navigationCreateTop, theme.colors.navigationCreateBottom]}
                start={{ x: 0.5, y: 0 }}
                end={{ x: 0.5, y: 1 }}
                style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
              />
            ) : null}
            <Plus size={ICON_SIZE} color={Platform.OS === 'android' ? theme.tabBar.createGlyph : theme.colors.onPrimary} />
          </View>
          {ring}
        </MotionView>
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              left: labelLeft,
              width: SIDEBAR_ROW_WIDTH - labelLeft - SIDE_RAIL_EDGE,
              top: 0,
              height: SIDE_RAIL_CREATE_SIZE,
              justifyContent: 'center',
            },
            sidebarForm,
          ]}
        >
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.3}
            style={{ color: theme.colors.text, fontSize: 15, lineHeight: 20, fontWeight: '800' }}
          >
            Create
          </Text>
        </Animated.View>
      </Pressable>
    </View>
  );
}

/**
 * One place in the column (or the side menu's button at its foot). The icon
 * stands at the rail's centre in both forms. The rail marks the place it is on
 * with Material's pill around the icon and names it under the pill where the
 * window has room (`labelsBelow`); the sidebar marks it as the web's sidebar
 * does (the soft coral row, its edge and a coral bar at its start) and names
 * it beside the icon.
 */
function SideRailControl({
  role,
  label,
  accessibilityLabel,
  Icon,
  active,
  badge,
  sidebar,
  form,
  pitch,
  slots,
  labelsBelow,
  onPress,
}: {
  role: 'tab' | 'button';
  label: string;
  accessibilityLabel: string;
  Icon: SideRailIcon;
  active: boolean;
  badge: string | null;
  sidebar: boolean;
  form: SharedValue<number>;
  pitch: number;
  slots: SideRailSlots;
  labelsBelow: boolean;
  onPress: () => void;
}) {
  const theme = useAppTheme();
  const press = usePressMotion(false, { scale: CONTROL_PRESS_SCALE });
  const selection = useSpringState(active);
  const railForm = useRailFormStyle(form);
  const sidebarForm = useSidebarFormStyle(form);
  const iconColor = active ? theme.colors.primary : theme.colors.muted;
  const labelColor = active ? theme.colors.text : theme.colors.muted;
  const iconLeft = SIDE_RAIL_ICON_CENTRE - SIDE_RAIL_EDGE - ICON_SIZE / 2;
  const iconTop = slots.iconCentre - ICON_SIZE / 2;
  const shown = selection ?? (active ? 1 : 0);

  return (
    <View style={{ height: pitch }}>
      <Pressable
        accessibilityRole={role}
        accessibilityLabel={accessibilityLabel}
        // A button has no selected state; an empty one, never `undefined`, which
        // Android keeps the last state for (hig-accessibility-label-states).
        accessibilityState={role === 'tab' ? { selected: active } : {}}
        onPress={() => {
          if (role === 'tab') haptic.select();
          onPress();
        }}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={{
          position: 'absolute',
          left: SIDE_RAIL_EDGE,
          top: 0,
          width: sidebar ? SIDEBAR_ROW_WIDTH : SIDE_RAIL_PILL.width,
          height: slots.control,
        }}
      >
        <Animated.View
          pointerEvents="none"
          style={[{ position: 'absolute', left: 0, top: 0, width: SIDEBAR_ROW_WIDTH, height: slots.control }, sidebarForm]}
        >
          <MotionView
            style={{
              flex: 1,
              borderRadius: appTheme.radii.md,
              borderCurve: 'continuous',
              borderWidth: 1,
              borderColor: hexWithAlpha(theme.colors.primary, 0.3),
              backgroundColor: theme.colors.selected,
              opacity: shown,
            }}
          >
            <View
              style={{
                position: 'absolute',
                left: 0,
                top: (slots.control - 20) / 2,
                width: 3,
                height: 20,
                borderRadius: appTheme.radii.pill,
                backgroundColor: theme.colors.primary,
              }}
            />
          </MotionView>
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[
            { position: 'absolute', left: 0, top: slots.pillTop, width: SIDE_RAIL_PILL.width, height: SIDE_RAIL_PILL.height },
            railForm,
          ]}
        >
          <MotionView
            style={{
              flex: 1,
              borderRadius: appTheme.radii.pill,
              backgroundColor: theme.colors.selected,
              opacity: shown,
              // Material's indicator grows out from the icon as the place is chosen.
              transform: [{ scaleX: selection ? selection.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) : 1 }],
            }}
          />
        </Animated.View>
        <MotionView
          style={[
            { position: 'absolute', left: iconLeft, top: iconTop, width: ICON_SIZE, height: ICON_SIZE },
            press.animatedStyle,
          ]}
        >
          <Icon size={ICON_SIZE} color={iconColor} fill={active ? theme.colors.navigationIconFill : 'none'} fillOpacity={0.45} />
        </MotionView>
        {badge ? <SideRailBadge value={badge} left={iconLeft + ICON_SIZE - 8} top={iconTop - 5} /> : null}
        {labelsBelow ? (
          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: 'absolute',
                left: SIDE_RAIL_ICON_CENTRE - SIDE_RAIL_EDGE - RAIL_WIDTH / 2,
                width: RAIL_WIDTH,
                top: slots.labelBelowTop,
              },
              railForm,
            ]}
          >
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.3}
              style={{ textAlign: 'center', color: labelColor, fontSize: 11, lineHeight: slots.labelBelowLine, fontWeight: active ? '700' : '600' }}
            >
              {label}
            </Text>
          </Animated.View>
        ) : null}
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              left: SIDEBAR_LABEL_LEFT,
              width: SIDEBAR_ROW_WIDTH - SIDEBAR_LABEL_LEFT - SIDE_RAIL_EDGE,
              top: 0,
              height: slots.control,
              justifyContent: 'center',
            },
            sidebarForm,
          ]}
        >
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.3}
            style={{ color: labelColor, fontSize: 15, lineHeight: 20, fontWeight: active ? '700' : '600' }}
          >
            {label}
          </Text>
        </Animated.View>
      </Pressable>
    </View>
  );
}

/**
 * Alerts' count, the dock's red oval (`TabBadge`) on the icon's top-right
 * corner in both forms. Announced in the place's own label, never as a stop of
 * its own, and held at its size (`maxFontSizeMultiplier` 1) so it cannot grow
 * over the label.
 */
function SideRailBadge({ value, left, top }: { value: string; left: number; top: number }) {
  const theme = useAppTheme();
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: 'absolute',
        left,
        top,
        minWidth: 17,
        height: 17,
        paddingHorizontal: 4,
        borderRadius: appTheme.radii.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.badge,
      }}
    >
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={1}
        style={{ color: theme.colors.onBadge, fontSize: 11, lineHeight: 13, fontWeight: '800' }}
      >
        {value}
      </Text>
    </View>
  );
}
