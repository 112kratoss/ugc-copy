/**
 * The top every surface keeps clear of iPadOS 26's window controls.
 *
 * In a window, iPadOS 26 draws its controls (close, minimize, full screen) in the
 * top-leading corner, over the app's own content: on the iPad Air 11-inch
 * simulator (iPadOS 26.4, C7, 2026-12-05) they covered the rail's Create or
 * sidebar button, the side menu's mark, the sign-in page's Close and, in a
 * window narrow enough for the tab bar, the header's menu button. UIKit gives
 * the room they take as the safe area adapted to the corner
 * (`UIViewLayoutRegion.safeAreaLayoutRegionWithCornerAdaptation`, read through
 * react-native-safe-area-context's `cornerAdaptation`): there, a top of 53 pt
 * against the plain 10.
 *
 * Only while they show. Full screen the corner-adapted top read 75 against 32
 * sideways with nothing drawn there, and UIKit's own navigation bar kept its
 * Back at the usual margin, moving it inward only in a window. Nothing tells
 * JS whether the controls show, so a window smaller than the screen stands for
 * it. Kept free of React Native so it can be tested on its own; the provider is
 * `lib/window-controls-provider.tsx`.
 */

type Size = { width: number; height: number };
type Insets = { top: number; right: number; bottom: number; left: number };

/** Whether iPadOS 26's window controls stand over the window: an iOS window smaller than the screen. */
export function showsWindowControls({ ios, window, screen }: { ios: boolean; window: Size; screen: Size }) {
  // A point's slack: a window that fills the screen can read a fraction short.
  return ios && (window.width < screen.width - 1 || window.height < screen.height - 1);
}

/**
 * The safe area every surface keeps to: the corner-adapted top while the
 * controls show, the plain insets as they are otherwise. Before iPadOS 26, and
 * on Android, the corner-adapted insets are the plain ones, and the top is
 * never lowered.
 */
export function insetsClearOfWindowControls<T extends Insets>({
  regular,
  cornerAdapted,
  shows,
}: {
  regular: T;
  cornerAdapted: Insets;
  shows: boolean;
}): T {
  if (!shows || cornerAdapted.top <= regular.top) return regular;
  return { ...regular, top: cornerAdapted.top };
}
