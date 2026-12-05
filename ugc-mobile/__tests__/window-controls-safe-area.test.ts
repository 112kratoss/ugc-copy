import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { insetsClearOfWindowControls, showsWindowControls } from '../lib/window-controls-safe-area';

const rootLayout = readFileSync(join(__dirname, '..', 'app', '_layout.tsx'), 'utf8');
const provider = readFileSync(join(__dirname, '..', 'lib', 'window-controls-provider.tsx'), 'utf8');

// iPadOS 26 draws a window's controls (close, minimize, full screen) over the
// app's own top-leading corner. On the iPad Air 11-inch simulator (iPadOS 26.4,
// C7, 2026-12-05) they covered the rail's Create or sidebar button, the side
// menu's mark, the sign-in page's Close and, in a window narrow enough for the
// tab bar, the header's menu button. The insets below are what that iPad
// reported (react-native-safe-area-context's corner-adapted insets).
const ipadScreen = { width: 1180, height: 820 };
const windowed = {
  regular: { top: 10, right: 0, bottom: 10, left: 0 },
  cornerAdapted: { top: 53, right: 0, bottom: 10, left: 0 },
};

describe('showsWindowControls', () => {
  it('is an iOS window smaller than the screen', () => {
    expect(showsWindowControls({ ios: true, window: { width: 780, height: 642 }, screen: ipadScreen })).toBe(true);
    expect(showsWindowControls({ ios: true, window: { width: 620, height: 777 }, screen: ipadScreen })).toBe(true);
    expect(showsWindowControls({ ios: true, window: { width: 1180, height: 777 }, screen: ipadScreen })).toBe(true);
  });

  // Full screen, UIKit's own bar keeps its Back at the usual margin, though the
  // corner-adapted top read 75 against 32 sideways.
  it('is not a window that fills the screen, an iPhone, or Android', () => {
    expect(showsWindowControls({ ios: true, window: ipadScreen, screen: ipadScreen })).toBe(false);
    expect(showsWindowControls({ ios: true, window: { width: 1179.5, height: 820 }, screen: ipadScreen })).toBe(false);
    expect(showsWindowControls({ ios: true, window: { width: 402, height: 874 }, screen: { width: 402, height: 874 } })).toBe(false);
    expect(showsWindowControls({ ios: false, window: { width: 600, height: 800 }, screen: { width: 900, height: 1200 } })).toBe(false);
  });
});

describe('insetsClearOfWindowControls', () => {
  it('starts every surface under the controls while they show', () => {
    expect(insetsClearOfWindowControls({ ...windowed, shows: true })).toEqual({ top: 53, right: 0, bottom: 10, left: 0 });
  });

  it('keeps the safe area as it is otherwise', () => {
    const fullScreen = { regular: { top: 32, right: 0, bottom: 10, left: 0 }, cornerAdapted: { top: 75, right: 0, bottom: 10, left: 0 } };
    expect(insetsClearOfWindowControls({ ...fullScreen, shows: false })).toBe(fullScreen.regular);
    expect(insetsClearOfWindowControls({ ...windowed, shows: false })).toBe(windowed.regular);
  });

  // Before iPadOS 26, and on Android, the corner-adapted insets are the plain ones.
  it('never lowers the top', () => {
    const plain = { top: 24, right: 0, bottom: 20, left: 0 };
    expect(insetsClearOfWindowControls({ regular: plain, cornerAdapted: { ...plain, top: 10 }, shows: true })).toBe(plain);
    expect(insetsClearOfWindowControls({ regular: plain, cornerAdapted: plain, shows: true })).toBe(plain);
  });
});

describe('the root gives every safe-area reader the top clear of the controls', () => {
  it('wraps everything inside the safe-area provider', () => {
    expect(rootLayout).toMatch(/<SafeAreaProvider>\s*<WindowControlsSafeArea>/);
    expect(rootLayout).toMatch(/<\/WindowControlsSafeArea>\s*<\/SafeAreaProvider>/);
  });

  it('reads the vertical corner adaptation and hears the window and the screen change', () => {
    expect(provider).toContain("useSafeAreaInsets({ cornerAdaptation: 'vertical' })");
    expect(provider).toContain("Dimensions.addEventListener('change'");
    expect(provider).toContain('<SafeAreaInsetsContext.Provider value={insets}>');
  });
});
