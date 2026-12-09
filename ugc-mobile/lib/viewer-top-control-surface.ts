import { isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Platform } from 'react-native';

/**
 * Whether the reel's Back and sound controls stand on a surface of their own.
 *
 * Only where the system has Liquid Glass (iOS 26 on). There the reel's Back is
 * the navigation bar's own item (lib/viewer-native-back.ts), which UIKit draws
 * on glass, and the controls the app draws itself (the loading shell's, the
 * ones beside the Details panel, the copies in the window a post grows in) take
 * the same surface so nothing changes as one hands over to the other: glass, or
 * the dark disc that stands in for it under Reduce Transparency and in the
 * window's inert copies.
 *
 * Everywhere else (Android, iOS before 26) they are bare glyphs on the reel's
 * top shade, in the halo the rail's glyphs carry. They stood on a dark disc
 * there until 2026-12-09: the owner found the dark shapes around the reel's
 * icons took the eye off the post. `hig-full-screen.test.ts` holds the shade
 * and the halo to 4.5:1 for a white glyph over a white picture.
 *
 * One answer for the process, read by `components/viewer-top-control.tsx` and
 * `components/zoom-post-chrome.tsx`, so the two cannot disagree.
 */
export function viewerTopControlsHaveSurface(): boolean {
  return Platform.OS === 'ios' && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
}
