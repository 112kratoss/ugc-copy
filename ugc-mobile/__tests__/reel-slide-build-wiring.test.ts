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
    expect(viewer).toContain('const slidesStaged = reelSlidesStaged(Platform.OS);');
    expect(viewer).toContain("build={slidesStaged ? reelSlideBuild({ itemId: item.id, active: index === activeIndex, builds }) : 'full'}");
  });

  // Review of #979: built in steps after a tile's zoom had uncovered the reel,
  // the neighbours landed in the opened video's first second.
  it('draws the neighbours whole until the reel has opened, and records what it drew; iOS records nothing', () => {
    expect(viewer).toContain(
      'const builds = slidesStaged\n    ? reelSlideBuildsDrawn({ builds: slideBuilds, activeItemId, neighbourIds: slideNeighbourIds, opened: zoom.opened })\n    : slideBuilds;',
    );
    expect(viewer).toMatch(/useEffect\(\(\) => \{\s+if \(!slidesStaged\) return;\s+setSlideBuilds\(\(current\) => reelSlideBuildsDrawn\(\{ builds: current, activeItemId, neighbourIds: slideNeighbourIds, opened: zoom\.opened \}\)\);\s+\}, \[activeItemId, slideNeighbourIds, slidesStaged, zoom\.opened\]\);/);
  });

  // Review of #979: steps landed in a close's shrink and under a screen pushed over the reel.
  it('builds nothing while the reel moves, a sideways swipe settles, a sheet is up, a screen is over it or it closes', () => {
    expect(viewer).toContain('const reelHeldStill = isHorizontalScrolling || Boolean(overlayOpenItemId);');
    expect(viewer).toContain('if (!slidesStaged || !zoom.opened || !neighbourSlidesAllowed || !isFocused || leaving || reelHeldStill) return undefined;');
    expect(viewer).toContain('if (reelMovingRef.current || reelSidewaysRef.current) return undefined;');
    expect(viewer).toContain('if (reelMovingRef.current || reelSidewaysRef.current || closing.isClosing()) return;');
    expect(viewer).toContain('setSlideBuilds((current) => reelSlideRestBuilds({ builds: current, activeItemId, neighbourIds: slideNeighbourIds }));');
  });

  // Review of #979: a timer after each release marked a rest when no momentum
  // had begun within 100 ms, mid-drag or mid-snap. Android sends a momentum end
  // once the last release has settled.
  it('marks the reel moving from a drag until its momentum ends, and a rest once it does', () => {
    expect(viewer).toMatch(/onScrollBeginDrag=\{\(\) => \{\s+if \(!slidesStaged\) return;\s+reelMovingRef\.current = true;/);
    expect(viewer).toMatch(/onMomentumScrollBegin=\{\(\) => \{\s+reelMovingRef\.current = true;\s+\}\}/);
    expect(viewer).toMatch(/onMomentumScrollEnd=\{\(event\) => \{\s+reelMovingRef\.current = false;\s+\/\/ iOS builds every slide whole[^\n]*\n\s+if \(slidesStaged\) setReelRestTick/);
    expect(viewer).not.toContain('reelMomentumRef');
  });

  // Review of #979: released, a sideways swipe still snaps after `isHorizontalScrolling` has turned off.
  it('holds the builds from a sideways drag until its page has settled', () => {
    expect(viewer).toContain('onSidewaysMotion={slidesStaged ? onSidewaysMotion : undefined}');
    expect(viewer).toMatch(/onScrollBeginDrag=\{\(\) => \{\s+onHorizontalScrollToggle\?\.\(true\);\s+onSidewaysMotion\?\.\(true\);\s+\}\}/);
    expect(viewer).toMatch(/onHorizontalScrollToggle\?\.\(false\);\s+onSidewaysMotion\?\.\(false\);\s+\}\}/);
  });

  // Review of #979: a second swipe begun while the first still settled brought the next post in bare.
  it('gives the slides a drag can bring in their chrome at once, and posts that arrive mid-swipe theirs', () => {
    expect(viewer).toContain('const dragIds = reelSlideIdsForDrag(items, activeIndex, handoffPage.page());');
    expect(viewer).toContain("setSlideBuilds((current) => withReelSlidesBuilt(current, dragIds, 'chrome'));");
    expect(viewer).toMatch(/if \(!slidesStaged \|\| !reelMovingRef\.current\) return;\s+setSlideBuilds\(\(current\) => withReelSlidesBuilt\(current, slideNeighbourIds, 'chrome'\)\);\s+\}, \[slideNeighbourIds, slidesStaged\]\);/);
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
