import { Platform, StatusBar } from 'react-native';

const ANDROID_STATUS_BAR_FALLBACK = 24;
const ANDROID_NAV_BAR_FALLBACK = 48;
const MAX_TOP_SAFE_AREA = 64;
const MAX_BOTTOM_SAFE_AREA = 80;

function clampInset(value: number, max: number) {
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), max) : 0;
}

export function resolvedTopInset(inset: number) {
  if (Platform.OS !== 'android') {
    return clampInset(inset, MAX_TOP_SAFE_AREA);
  }

  return clampInset(Math.max(inset, StatusBar.currentHeight ?? ANDROID_STATUS_BAR_FALLBACK), MAX_TOP_SAFE_AREA);
}

export function resolvedBottomInset(inset: number) {
  if (Platform.OS !== 'android') {
    return clampInset(inset, MAX_BOTTOM_SAFE_AREA);
  }

  return clampInset(Math.max(inset, ANDROID_NAV_BAR_FALLBACK), MAX_BOTTOM_SAFE_AREA);
}

/**
 * The bottom inset as the system reports it, clamped, without Android's 48pt
 * floor. For a surface whose foot keeps clear of the system's own bar and of
 * nothing else: the side rail (`components/magic-side-rail.tsx`) is opaque and
 * stands beside the content, where the floor, kept for the dock that floats
 * over it, would push the rail's menu off a phone held sideways (Android
 * reports the gesture bar's 24 there).
 */
export function reportedBottomInset(inset: number) {
  return clampInset(inset, MAX_BOTTOM_SAFE_AREA);
}
