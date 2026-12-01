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

describe('the reel beside its details panel', () => {
  it('lays the reel out in what the panel leaves, and builds its slides without a details page', () => {
    expect(viewer).toContain('const detailsPanel = reelPanelLayout({ width, height });');
    expect(viewer).toContain('const reelWidth = detailsPanel?.reelWidth ?? width;');
    expect(viewer).toContain('const detailsPage = !detailsPanel;');
    expect(viewer).toContain('            width={reelWidth}\n            detailsPage={detailsPage}\n');
    expect(viewer).toContain('const pages = useMemo(() => buildImmersiveSlidePages(item, { detailsPage }), [detailsPage, item]);');
  });

  it('keeps one tree through a turn between the two, so the reel keeps its place', () => {
    expect(viewer).toContain("<View style={{ flex: 1, flexDirection: detailsPanel ? 'row' : 'column' }}>");
  });

  it('flies the zoom to and from the reel\'s pane, and closes into a tile anywhere on the window', () => {
    expect(viewer).toContain('  const zoom = useMediaZoomStage({\n    screen: reelScreen,\n');
    expect(viewer).toContain('<MediaZoomStage stage={zoom} screen={reelScreen} groundClear={groundClear}>');
    expect(zoom.match(/reelScreenFor\(layerScreen\)/g)).toHaveLength(2);
    expect(zoom).toContain('isReturnableRect(rect, layerScreen.width > 0 ? layerScreen : screenRef.current)');
    expect(zoomChrome).toContain('const { width, height } = reelScreenFor(window);');
    expect(zoomChrome).toContain('const detailsPage = !reelPanelLayout(window);');
  });

  it('opens the thread in the panel, not a sheet over the media, and lets the video play beside it', () => {
    expect(viewer).toContain('{!detailsPanel && activeItem?.canComment && activeItem.showcasePostId ? (\n        <CommentsSheet');
    expect(viewer).toContain('commentsOpenItemId: detailsPanel ? null : commentsOpenItemId,');
    expect(viewer).toContain('commentsOpen={commentsOpenItemId === activeItem.id}');
  });

  it('brings the panel in as the reel lands and takes it out as its close sets off', () => {
    expect(viewer).toContain('shown={zoom.landed && zoom.drawn && !reelClosed}');
    // Its side darkens with the reel's ground as the zoom runs: drawn by the
    // flight beside the pane, then by the reel's own panel from the hand-off.
    expect(viewer).toContain('groundStyle={zoom.groundStyle}\n          stageStyle={zoom.stageStyle}');
    expect(zoom).toContain('{still && still.geometry.screen.width < windowWidth ? (');
    expect(zoom).toContain('opacity: stillOpacity.value * interpolate(flightProgress.value, [GROUND_RAMP_FROM, 1], [0, 1], Extrapolation.CLAMP),');
  });

  it('has no swipe-left page beside the panel: a place kept on one is its media page', () => {
    expect(viewer).toContain("resolved && !detailsPage && resolved.pageKey === 'details'");
    expect(viewer).toContain('const detailsPageOpenItemId = detailsPage && isDetailsPageCovering(items[activeIndex], position)');
  });
});

describe('a written post\'s page beside its details panel', () => {
  it('stands the details beside the post and its thread, with no page to swipe to', () => {
    expect(postPage).toContain('const detailsPanel = reelPanelLayout({ width: windowWidth, height });');
    expect(postPage).toContain("() => (hasDetails && !detailsBeside ? ['post', 'details'] : ['post']),");
    expect(postPage).toContain('{renderDetails({ active: true, width: detailsPanel.panelWidth })}');
  });
});
