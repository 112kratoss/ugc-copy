import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { createLeavesMediaReport, LEAVES_MEDIA_AFTER, leavesMediaPage, reelUsesNativeBar, viewerNativeBackOptions, viewerNativeBarSoundOptions } from '../lib/viewer-native-back';

const viewer = readFileSync(join(__dirname, '..', 'app', 'viewer.tsx'), 'utf8');

describe('the reel\'s Back on iOS is the navigation bar\'s own', () => {
  it('shows a minimal, labelled Back over the post with no bar or shade of its own', () => {
    const options = viewerNativeBackOptions({ hidden: false });
    expect(options).toMatchObject({
      headerShown: true,
      headerTransparent: true,
      title: '',
      headerBackTitle: 'Go back',
      headerBackButtonDisplayMode: 'minimal',
      headerBackButtonMenuEnabled: false,
      headerShadowVisible: false,
      headerStyle: { backgroundColor: 'transparent' },
      headerBlurEffect: 'none',
      scrollEdgeEffects: { top: 'hidden', bottom: 'hidden', left: 'hidden', right: 'hidden' },
    });
    // Mute is set apart, by the control that follows the page with the screen.
    expect(options).not.toHaveProperty('unstable_headerRightItems');
    expect(viewerNativeBarSoundOptions(null).unstable_headerRightItems?.({ tintColor: '#ffffff', canGoBack: true })).toEqual([]);
  });

  it('takes the bar away while Details is open or being swiped to', () => {
    expect(viewerNativeBackOptions({ hidden: true }).headerShown).toBe(false);
  });

  it('puts Mute beside Back, saying and showing which way it goes, on the same glass either way', () => {
    const onPress = vi.fn();
    const items = (muted: boolean) => viewerNativeBarSoundOptions({ muted, onPress })
      .unstable_headerRightItems?.({ tintColor: '#ffffff', canGoBack: true });
    expect(items(false)).toEqual([expect.objectContaining({
      type: 'button',
      accessibilityLabel: 'Mute video',
      icon: { type: 'sfSymbol', name: 'speaker.wave.2.fill' },
    })]);
    const [unmute] = items(true) ?? [];
    expect(unmute).toEqual(expect.objectContaining({
      accessibilityLabel: 'Unmute video',
      icon: { type: 'sfSymbol', name: 'speaker.slash.fill' },
    }));
    // Never the bar's selected look: with the reel's white tint that is a white
    // disc, and a reel opens muted (2026-12-09).
    for (const muted of [true, false]) expect(items(muted)?.[0]).not.toHaveProperty('selected');
    if (unmute?.type === 'button') unmute.onPress();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('is used on iOS 26 only, and only when there is a screen to go back to', () => {
    expect(viewer).toContain("const [nativeBack] = useState(() => Platform.OS === 'ios' && isLiquidGlassAvailable() && canGoBack);");
    // From the hook, which reads the state being rendered: asked of the
    // router during the reel's first render, the container's ref answered for
    // the state before the push, and the first reel of a session got our own
    // Back (2026-12-09).
    expect(viewer).toContain('const canGoBack = useCanGoBack();');
    expect(viewer).not.toMatch(/useState\(\(\) => [^\n]*router\.canGoBack\(\)/);
    expect(viewer).toContain('...(barBack ? viewerNativeBackOptions({');
    // Our own Back and Mute stand aside for the bar's; elsewhere they stay.
    expect(viewer).toContain('{detailsOpenForActive || barBack ? null : (');
    expect(viewer).toContain('<ReelSoundControl items={items} settledIndex={activeIndex} handoff={handoffPage} topInset={topInset} />');
    // The bar's Mute follows the page with the screen, as ours does (lib/reel-chrome-page.ts).
    expect(viewer).toContain('{barBack ? <ReelBarSound items={items} settledIndex={activeIndex} handoff={handoffPage} /> : null}');
  });

  it('hears from the active slide as its swipe leaves the media page, on iOS only', () => {
    expect(viewer).toContain('onLeavesMedia={barBack ? setLeavingMediaItemId : undefined}');
    expect(viewer).toContain('const leaving = leavesMediaPage(offset, detailsPageIndex, width);');
    expect(viewer).toContain('leavesMediaReport.scrolled(leaving, item.id);');
    // A slide opened on Details starts out as having left the media.
    expect(viewer).toContain('leaving: leavesMediaPage(initialHorizontalOffset.x, detailsPageIndex, width),');
    // The slide's latest props after every commit, and its say as it becomes the one on screen.
    expect(viewer).toContain('leavesMediaReport.update({ active, onLeavesMedia });');
    expect(viewer).toContain('if (active) leavesMediaReport.announce(item.id);');
  });

  describe('createLeavesMediaReport', () => {
    it('tells the reel only of a crossing, and only from the slide on screen', () => {
      const onLeavesMedia = vi.fn();
      const report = createLeavesMediaReport({ leaving: false, active: true, onLeavesMedia });
      report.scrolled(false, 'post-1');
      expect(onLeavesMedia).not.toHaveBeenCalled();
      report.scrolled(true, 'post-1');
      report.scrolled(true, 'post-1');
      expect(onLeavesMedia.mock.calls).toEqual([['post-1']]);
      report.scrolled(false, 'post-1');
      expect(onLeavesMedia.mock.calls).toEqual([['post-1'], [null]]);
    });

    it('keeps a neighbour quiet but follows where its swipe stands', () => {
      const onLeavesMedia = vi.fn();
      const report = createLeavesMediaReport({ leaving: false, active: false, onLeavesMedia });
      report.scrolled(true, 'post-2');
      expect(onLeavesMedia).not.toHaveBeenCalled();
      // On screen, it says where it stands: past the media.
      report.update({ active: true, onLeavesMedia });
      report.announce('post-2');
      expect(onLeavesMedia.mock.calls).toEqual([['post-2']]);
    });

    it('starts where the slide opened, and tells the listener it was last given', () => {
      const first = vi.fn();
      const later = vi.fn();
      const report = createLeavesMediaReport({ leaving: true, active: true, onLeavesMedia: first });
      report.announce('post-3');
      expect(first.mock.calls).toEqual([['post-3']]);
      report.update({ active: true, onLeavesMedia: later });
      report.scrolled(false, 'post-3');
      expect(later.mock.calls).toEqual([[null]]);
      expect(first).toHaveBeenCalledTimes(1);
      // A bar with no Back of its own hears nothing.
      report.update({ active: true, onLeavesMedia: undefined });
      expect(() => report.scrolled(true, 'post-3')).not.toThrow();
      expect(later).toHaveBeenCalledTimes(1);
    });
  });

  it('gives the bar back to the states drawn instead of the reel', () => {
    expect(viewer).toContain("const shellHidesBar = nativeBack ? <Stack.Screen options={{ headerShown: false }} /> : null;");
    // Unavailable, loading, could not load, nothing left: each keeps its own Back.
    expect(viewer.match(/<ViewerShell [^>]*>\n\s*\{shellHidesBar\}/g)).toHaveLength(4);
  });

  describe('leavesMediaPage', () => {
    const width = 402;
    it('never leaves on a post without a Details page', () => {
      expect(leavesMediaPage(5000, -1, width)).toBe(false);
      expect(leavesMediaPage(5000, 0, width)).toBe(false);
    });

    it('leaves once the swipe passes the last media page by the threshold', () => {
      expect(leavesMediaPage(0, 1, width)).toBe(false);
      expect(leavesMediaPage(LEAVES_MEDIA_AFTER, 1, width)).toBe(false);
      expect(leavesMediaPage(LEAVES_MEDIA_AFTER + 1, 1, width)).toBe(true);
      expect(leavesMediaPage(width, 1, width)).toBe(true);
    });

    it('stays between the media pages of a carousel', () => {
      // Three media pages, then Details: pages 0–2 keep the bar.
      expect(leavesMediaPage(width, 3, width)).toBe(false);
      expect(leavesMediaPage(2 * width, 3, width)).toBe(false);
      expect(leavesMediaPage(2 * width + LEAVES_MEDIA_AFTER + 1, 3, width)).toBe(true);
    });
  });
});

// Since 2026-11-08 a picture flies home alone on iOS only with
// `IOS_BACK_FLIES_PICTURE`, which is off: every post has the bar's own Back,
// and UIKit's zoom shrinks the page into its tile, as Instagram's Back does.
describe('a picture out of a tile keeps the reel\'s own Back only while its picture flies home alone', () => {
  it('hides the bar for it, and the bar\'s Back stands aside for the rest only', () => {
    expect(viewer).toContain('const flownBack = IOS_BACK_FLIES_PICTURE && Boolean(nativeZoomSourceId) && !onEndSlide && closesPictureAlone({');
    expect(reelUsesNativeBar({ nativeBack: true, flownBack: true, besidePanel: false })).toBe(false);
    expect(viewer).toContain('...(barBack ? viewerNativeBackOptions({');
    expect(viewer).toContain('{detailsOpenForActive || barBack ? null : (');
  });
});

// The navigation bar spans the window, the Details panel included: on the iPad
// Air sideways (iPadOS 26.4, C7, 2026-12-05) its Mute stood over the panel's ⋮,
// and its clear strip took every touch in the panel's top row, the ⋮ and the
// comments' "Back to details" with them. The reel's own Back and Mute stand in
// its pane.
describe('beside the Details panel the reel keeps its own Back and Mute', () => {
  it('uses the bar only for a reel that fills the window', () => {
    expect(reelUsesNativeBar({ nativeBack: true, flownBack: false, besidePanel: false })).toBe(true);
    expect(reelUsesNativeBar({ nativeBack: true, flownBack: false, besidePanel: true })).toBe(false);
    expect(reelUsesNativeBar({ nativeBack: false, flownBack: false, besidePanel: false })).toBe(false);
    expect(viewer).toContain('const barBack = reelUsesNativeBar({ nativeBack, flownBack, besidePanel: Boolean(detailsPanel) });');
  });

  // Options are laid over the last ones set, so a bar the reel set up before
  // the window widened stays unless it is told to go.
  it('hides a bar it set up once the reel stops using it', () => {
    expect(viewer).toContain('...(nativeBack && !barBack ? { headerShown: false } : null),');
    expect(viewer).not.toContain('...(nativeBack && flownBack ? { headerShown: false } : null),');
  });
});
