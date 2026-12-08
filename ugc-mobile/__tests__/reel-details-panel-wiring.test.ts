import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Where the details panel of an expanded window is wired in
 * (lib/reel-panel-layout.ts, foldables and tablets plan, Phase 3). Every place
 * that must agree on where the reel's media is asks the same rule of the same
 * window: the reel's slides, the zoom into the reel and out of it, the window a
 * post grows in out of its tile and the reel's loading shell.
 */
const mobileRoot = path.resolve(__dirname, '..');
const read = (name: string) => readFileSync(path.join(mobileRoot, name), 'utf8');
const viewer = read('app/viewer.tsx');
const zoom = read('components/media-zoom.tsx');
const zoomChrome = read('components/zoom-post-chrome.tsx');
const postPage = read('app/post/[id].tsx');
const panel = read('components/reel-details-panel.tsx');
const comments = read('components/comments-sheet.tsx');

describe('the reel beside its details panel', () => {
  it('lays the reel out in what the panel leaves, and builds its slides without a details page', () => {
    expect(viewer).toContain('const detailsPanel = reelPanelLayout({ width, height }, windowSides.right);');
    expect(viewer).toContain('const reelWidth = detailsPanel?.reelWidth ?? width;');
    expect(viewer).toContain('const detailsPage = !detailsPanel;');
    expect(viewer).toContain('            width={reelWidth}\n            detailsPage={detailsPage}\n');
    expect(viewer).toContain('const pages = useMemo(() => buildImmersiveSlidePages(item, { detailsPage }), [detailsPage, item]);');
  });

  it('keeps one tree through a turn between the two, so the reel keeps its place', () => {
    expect(viewer).toContain("<View style={{ flex: 1, flexDirection: detailsPanel ? 'row' : 'column' }}>");
  });

  it('flies the zoom to and from the reel\'s pane, and closes a picture into a tile anywhere on the window', () => {
    expect(viewer).toContain('  const zoom = useMediaZoomStage({\n    screen: reelScreen,\n');
    expect(viewer).toContain('<MediaZoomStage stage={zoom} screen={reelScreen} groundClear={groundClear}>');
    expect(zoom.match(/reelScreenFor\(layerScreen, layerRightInset\)/g)).toHaveLength(2);
    // The viewer says whether a panel stands; with none, every close is judged
    // on the reel's screen as before (the layer's size takes in Android's
    // navigation bar on 14 and older). Beside it, a picture the flight layer
    // carries crosses the whole layer; a close the reel shrinks itself stays in
    // its pane, and fades where its tile reaches into the panel, the tile shown
    // again under the fade.
    expect(viewer).toContain('  const zoom = useMediaZoomStage({\n    screen: reelScreen,\n    besidePanel: Boolean(detailsPanel),\n');
    expect(zoom).toContain('const reach = panelBeside && !live && layerScreen.width > 0 ? layerScreen : screenRef.current;');
    expect(zoom).toContain('const intoPanel = panelBeside && live && rect !== null && crossesIntoPanel(rect, screenRef.current);');
    expect(zoom).toContain('if (!isReturnableRect(rect, reach) || intoPanel) {');
    expect(zoom).toContain('        if (intoPanel) {\n          clearHiddenZoomSources();\n          hiddenItemRef.current = null;\n        }\n        cannotFly();');
    expect(zoomChrome).toContain('const { width, height } = reelScreenFor(window, windowSides.right);');
    expect(zoomChrome).toContain('const detailsPage = !reelPanelLayout(window, windowSides.right);');
  });

  it('opens the thread in the panel, not a sheet over the media, and lets the video play beside it', () => {
    expect(viewer).toContain('{!detailsPanel && activeItem?.canComment && activeItem.showcasePostId ? (\n        <CommentsSheet');
    expect(viewer).toContain('commentsOpenItemId: detailsPanel ? null : commentsOpenItemId,');
    expect(viewer).toContain('commentsOpen={commentsOpenItemId === activeItem.id}');
  });

  it('brings the panel in as the reel lands and takes it out as its close sets off', () => {
    expect(viewer).toContain('landed={zoom.landed && zoom.drawn}\n          closing={closing}\n          reelStill={reelMotion.still}');
    // The panel hears the close for itself: the reel is not drawn again as it sets off.
    expect(viewer.match(/useReelClosing\(closing\)/g)).toHaveLength(1);
    expect(viewer).toContain('function ReelSystemBars({ closing }: { closing: ReelClosing }) {\n  const isFocused = useIsFocused();\n  const closed = useReelClosing(closing);');
    expect(panel).toContain('const closed = useReelClosing(closing);');
    // Out of a tile by UIKit's zoom it waits, with Back, for the push to have
    // crossfaded to the reel: its page is solid (review of #1054).
    expect(panel).toContain('const pushedIn = useViewerTopControlsShown();\n  const shown = landed && !closed && pushedIn;');
    // Its side darkens with the reel's ground as the zoom runs: drawn by the
    // flight beside the pane, then by the reel's own panel from the hand-off.
    expect(viewer).toContain('groundStyle={zoom.groundStyle}\n          stageStyle={zoom.stageStyle}');
    expect(zoom).toContain('{still && still.geometry.screen.width < windowWidth ? (');
    expect(zoom).toContain('opacity: stillOpacity.value * interpolate(flightProgress.value, [GROUND_RAMP_FROM, 1], [0, 1], Extrapolation.CLAMP),');
  });

  it('closes a thread open in the panel with the back key before the reel, and the sheet\'s back key is the sheet\'s alone', () => {
    expect(viewer).toContain('useHardwareBack(isFocused && panelThreadOpen, closePanelThread);');
    expect(viewer).toContain('useHardwareBack(\n    isFocused && !detailsOpenForActive && !overlayOpenItemId && !panelThreadOpen,\n    zoom.dismiss\n  );');
    expect(comments).toContain("useHardwareBack(shown && presentation === 'sheet', onClose);");
  });

  it('closes the thread as another post lands, or the closing slide, and stands empty beside the closing slide', () => {
    expect(viewer.match(/if \(detailsPanel\) closePanelThread\(\);/g)).toHaveLength(2);
    expect(viewer).toContain('activeItem && !onEndSlide ? (\n        <ReelDetailsPanel');
    expect(viewer).toContain('<ReelDetailsPanelGround width={detailsPanel.panelWidth} groundStyle={zoom.groundStyle} stageStyle={zoom.stageStyle} nativeZoom={zoom.nativeZoom} />');
  });

  it('keeps a slide\'s shape through a turn across an expanded window, so its clip keeps its place', () => {
    expect(viewer).toContain('const paged = useMemo(() => buildImmersiveSlidePages(item).length > 1, [item]);');
    expect(viewer).toContain('  if (!paged) {\n');
    expect(viewer).not.toContain('if (pages.length <= 1)');
    // A pager of one page there does not drag sideways.
    expect(viewer).toContain('scrollEnabled={active && pages.length > 1}');
  });

  it('has no swipe-left page beside the panel: a place kept on one is its media page', () => {
    expect(viewer).toContain("resolved && !detailsPage && resolved.pageKey === 'details'");
    expect(viewer).toContain('const detailsPageOpenItemId = detailsPage && isDetailsPageCovering(items[activeIndex], position)');
  });
});

describe('a written post\'s page beside its details panel', () => {
  it('stands the details beside the post and its thread, with no page to swipe to', () => {
    // Laid out in the page's ground: the window on a phone, the room beside the rail or the sidebar (W7).
    expect(postPage).toContain('const detailsPanel = reelPanelLayout({ width: groundWidth, height }, sides.right);');
    expect(postPage).toContain("() => (hasDetails && !detailsBeside ? ['post', 'details'] : ['post']),");
    expect(postPage).toContain('{renderDetails({ active: true, width: detailsPanel.panelWidth - detailsPanel.panelInset })}');
  });

  it('gives a post with no details the whole window, and pages its details a window wide', () => {
    expect(postPage).toContain('const width = detailsBeside && detailsPanel ? detailsPanel.reelWidth - sides.left : pageWidth;');
    expect(postPage).toContain('inputRange: [0, pageWidth],\n    outputRange: [0, -pageWidth],');
  });
});
