import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Source pins for how the reel wires its staged slide build (lib/reel-slide-build.ts,
 * whose rules are tested on their own). The screen is not rendered in tests.
 *
 * Why it exists: on the S24 every swipe built the slide after the next one while
 * the reel moved (10–34 ms frames 130–200 ms into the swipe). A slide entering the
 * window mid-swipe is a shell, and its chrome and details page are built a step at
 * a time while the reel is still (lab A/B, 2026-11-30).
 */
const viewer = readFileSync('app/viewer.tsx', 'utf8');
const detailsPage = readFileSync('components/post-details-page.tsx', 'utf8');

describe('the reel builds a slide entering its window in steps', () => {
  it('tells each slide how much of it is built, the slide in view always whole', () => {
    // Android only until it is measured on an iPhone.
    expect(viewer).toContain("build={reelSlidesStaged(Platform.OS) ? reelSlideBuild({ itemId: item.id, active: index === activeIndex, builds }) : 'full'}");
    expect(viewer).toContain("const builds = activeItemId ? withReelSlideBuild(slideBuilds, activeItemId, 'full') : slideBuilds;");
  });

  it('builds nothing while the reel moves, a sideways swipe runs or a sheet is up', () => {
    expect(viewer).toContain('const reelHeldStill = isHorizontalScrolling || Boolean(overlayOpenItemId);');
    expect(viewer).toContain('if (!reelSlidesStaged(Platform.OS) || !neighbourSlidesAllowed || reelHeldStill || reelMovingRef.current) return undefined;');
    expect(viewer).toContain('if (reelMovingRef.current) return;');
  });

  it('marks the reel moving from a drag until its momentum ends, and a rest once it does', () => {
    expect(viewer).toMatch(/onScrollBeginDrag=\{\(\) => \{\s+if \(!reelSlidesStaged\(Platform\.OS\)\) return;\s+reelMovingRef\.current = true;/);
    expect(viewer).toMatch(/onScrollEndDrag=\{\(\) => \{\s+if \(!reelSlidesStaged\(Platform\.OS\)\) return;/);
    expect(viewer).toMatch(/onMomentumScrollBegin=\{\(\) => \{\s+reelMovingRef\.current = true;/);
    expect(viewer).toMatch(/onMomentumScrollEnd=\{\(event\) => \{\s+reelMovingRef\.current = false;\s+reelMomentumRef\.current = false;\s+\/\/ iOS builds every slide whole[^\n]*\n\s+if \(reelSlidesStaged\(Platform\.OS\)\) setReelRestTick/);
  });

  it('gives the neighbours their chrome at once when a drag begins before they have it', () => {
    expect(viewer).toContain('setSlideBuilds((current) => reelSlideBuildsForDrag({ neighbourIds: slideNeighbourIds, builds: current }));');
  });

  it('draws a shell without chrome, and the details page by parts', () => {
    expect(viewer).toContain("const chromeBuilt = isReelSlideBuiltTo(build, 'chrome');");
    expect(viewer).toContain('const renderChrome = () => (zoomLanded && !chromeHidden && chromeBuilt ? (');
    expect(viewer).toContain("renderItem={({ item: page, index: pageIndex }) => (page.type === 'details' && !detailsBuilt ? (");
    expect(viewer).toContain('detailsParts={reelSlideDetailsParts(build)}');
    expect(viewer).toContain('parts={detailsParts}');
    // Every other host of the page draws it whole.
    expect(detailsPage).toContain('parts = Number.POSITIVE_INFINITY,');
  });
});
