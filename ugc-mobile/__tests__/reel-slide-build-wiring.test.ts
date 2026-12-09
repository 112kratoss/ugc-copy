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
const zoomSource = readFileSync('components/media-zoom.tsx', 'utf8');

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
      'const builds = slidesStaged\n    ? reelSlideBuildsDrawn({ builds: slideBuilds, activeItemId, neighbourIds: slideNeighbourIds, opened: zoom.opened, underPlayingClip })\n    : slideBuilds;',
    );
    expect(viewer).toMatch(/useEffect\(\(\) => \{\s+if \(!slidesStaged\) return;\s+setSlideBuilds\(\(current\) => reelSlideBuildsDrawn\(\{ builds: current, activeItemId, neighbourIds: slideNeighbourIds, opened: zoom\.opened, underPlayingClip \}\)\);\s+\}, \[activeItemId, slideNeighbourIds, slidesStaged, underPlayingClip, zoom\.opened\]\);/);
  });

  // S24, 2026-12-09: a zoom that landed on a clip its tile was already playing built some 500 views under
  // it in frames of up to 65 ms, about 300 of them the two neighbours', and the clip stood still for 80 ms.
  it('leaves the neighbours shells under a clip that plays through the landing, by the rule its own slide plays it by', () => {
    // Held from the reel's first render (review of PR 1057, F6): a loan that ends before the reel
    // has opened would have had the neighbours drawn whole, and a build is never lowered.
    expect(viewer).toContain('const [underPlayingClip] = useState(() => mediaZoomLentVideoFor(zoom.lentVideo, activeMedia.playbackUrl) !== null);');
    expect(zoomSource).toContain('return mediaZoomLentVideoFor(useContext(MediaZoomLentVideoContext), url);');
    // A shell still reports its layout: the zoom uncovers the reel once its neighbours are drawn.
    expect(viewer.match(/onLayoutAsNeighbour=\{index === activeIndex \? undefined : zoom\.reportNeighbourDrawn\}/g)).toHaveLength(2);
    expect(viewer.match(/<View collapsable=\{false\} onLayout=\{onLayoutAsNeighbour\}/g)).toHaveLength(2);
  });

  // Review of #979: steps landed in a close's shrink and under a screen pushed over the reel.
  it('builds nothing while the reel moves, a sideways swipe settles, a sheet is up, a screen is over it or it closes', () => {
    expect(viewer).toContain('const reelHeldStill = isHorizontalScrolling || Boolean(overlayOpenItemId);');
    expect(viewer).toContain('if (!slidesStaged || !zoom.opened || !neighbourSlidesAllowed || !isFocused || leaving || reelHeldStill) return undefined;');
    expect(viewer).toContain('if (!reelMotion.still() || rested === builds) return undefined;');
    expect(viewer).toContain('if (!reelMotion.still() || closing.isClosing()) return;');
    expect(viewer).toContain('setSlideBuilds((current) => reelSlideRestBuilds({ builds: current, activeItemId, neighbourIds: slideNeighbourIds }));');
  });

  // Review of #979: a timer after each release marked a rest when no momentum
  // had begun within 100 ms, mid-drag or mid-snap. Android sends a momentum end
  // once the last release has settled. Re-review: that end can come with the
  // finger still down, so the let-go is waited for too.
  it('tells the reel when its list is dragged, let go, and its momentum begins and ends', () => {
    expect(viewer).toContain('const [reelMotion] = useState(createReelMotion);');
    expect(viewer).toMatch(/onScrollBeginDrag=\{\(event\) => \{\s+if \(!slidesStaged\) return;\s+reelMotion\.reel\('dragBegan'\);/);
    expect(viewer).toMatch(/onScrollEndDrag=\{\(\) => \{\s+reelMotion\.reel\('dragEnded'\);\s+\}\}/);
    expect(viewer).toMatch(/onMomentumScrollBegin=\{\(\) => \{\s+reelMotion\.reel\('momentumBegan'\);\s+\}\}/);
    expect(viewer).toMatch(/onMomentumScrollEnd=\{\(event\) => \{\s+reelMotion\.reel\('momentumEnded'\);\s+\/\/ iOS builds every slide whole[^\n]*\n\s+if \(slidesStaged && reelMotion\.still\(\)\) markReelRest\(\);/);
    expect(viewer).not.toContain('reelMomentumRef');
    expect(viewer).not.toContain('reelMovingRef');
    expect(viewer).not.toContain('reelSidewaysRef');
  });

  // Re-review of #979: every momentum end re-rendered the whole reel, a swipe
  // that sprang back with nothing left to build too.
  it('looks again at a rest only when something is left to build', () => {
    expect(viewer).toContain('reelRestWorkRef.current = rested !== builds;');
    expect(viewer).toMatch(/const markReelRest = useCallback\(\(\) => \{\s+if \(reelRestWorkRef\.current\) setReelRestTick\(\(tick\) => tick \+ 1\);\s+\}, \[\]\);/);
    expect(viewer).toMatch(/reelMotion\.sideways\(event\);\s+if \(event === 'momentumEnded' && reelMotion\.still\(\)\) markReelRest\(\);/);
  });

  // Review of #979: released, a sideways swipe still snaps after `isHorizontalScrolling`
  // has turned off. Re-review: a page of notes let go of the reel at its let-go too.
  // Review of #981: a page taken mid-snap sends its momentum end with the finger down.
  it("tells the reel when a slide's pages or a page of notes are dragged, let go, and their momentum begins and ends", () => {
    expect(viewer.match(/onSidewaysScroll=\{slidesStaged \? onSidewaysScroll : undefined\}/g)).toHaveLength(2);
    expect(viewer).toMatch(/onScrollBeginDrag=\{\(\) => \{\s+onHorizontalScrollToggle\?\.\(true\);\s+onSidewaysScroll\?\.\('dragBegan'\);\s+\}\}/);
    expect(viewer).toMatch(/onScrollEndDrag=\{\(\) => \{\s+onHorizontalScrollToggle\?\.\(false\);\s+onSidewaysScroll\?\.\('dragEnded'\);\s+\}\}/);
    expect(viewer).toMatch(/onHorizontalScrollToggle\?\.\(false\);\s+onSidewaysScroll\?\.\('momentumEnded'\);\s+\}\}/);
  });

  // Re-review of #979: Back from Details scrolls the pages from code, 250 ms on
  // Android, and a step left waiting under Details landed in that slide.
  it('holds the builds while the pages scroll from code', () => {
    expect(viewer).toContain("onMomentumScrollBegin={() => onSidewaysScroll?.('momentumBegan')}");
    // Re-review of #981: Android's back gesture over Details takes the pages' touch without an end.
    expect(viewer).toMatch(/const showMediaForActive = useCallback\(\(\) => \{\s+\/\/[^\n]*\n\s+reelMotion\.sidewaysTaken\(\);\s+activeSlideRef\.current\?\.showMedia\(\);\s+\}, \[reelMotion\]\);/);
  });

  // Review of #979: a second swipe begun while the first still settled brought the
  // next post in bare. Re-review: begun before the half-page mark, a long one still could.
  it('gives the slides a drag can bring in their chrome at once, and posts that arrive mid-swipe theirs', () => {
    expect(viewer).toContain('const dragIds = reelSlideIdsForDrag(items, activeIndex, event.nativeEvent.contentOffset.y / height);');
    expect(viewer).toContain("setSlideBuilds((current) => withReelSlidesBuilt(current, dragIds, 'chrome'));");
    expect(viewer).toMatch(/if \(!slidesStaged \|\| !reelMotion\.moving\(\)\) return;\s+setSlideBuilds\(\(current\) => withReelSlidesBuilt\(current, slideNeighbourIds, 'chrome'\)\);\s+\}, \[reelMotion, slideNeighbourIds, slidesStaged\]\);/);
  });

  // Re-review of #979: a quick back-and-forth brought a slide back whole from a
  // record no rest had cleared yet (emulator: `build … full` as it remounted).
  it('forgets what a slide built once it leaves the window, so it comes back a shell', () => {
    expect(viewer).toContain('onLeaveWindow={slidesStaged ? forgetSlideBuild : undefined}');
    expect(viewer).toContain('useEffect(() => () => onLeaveWindow?.(item.id), [item.id, onLeaveWindow]);');
    expect(viewer).toMatch(/const forgetSlideBuild = useCallback\(\(itemId: string\) => \{\s+setSlideBuilds\(\(current\) => withoutReelSlideBuild\(current, itemId\)\);\s+\}, \[\]\);/);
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
