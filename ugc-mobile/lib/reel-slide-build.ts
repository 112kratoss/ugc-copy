/**
 * How much of a reel slide is built (app/viewer.tsx).
 *
 * The reel keeps the slides beside the one in view mounted (`windowSize` 3), so
 * every swipe mounts a slide: the one after the slide the swipe brings in. Traced
 * on the S24 (store app 0.1.9, 2026-11-30, archive/android-native-checks-2026-11-29):
 * React Native built that slide while the reel was still moving, 130–200 ms into
 * the swipe — its media page and rail in one frame, its details page (75–90
 * views, its SVG icons among them) two frames later — in 10–34 ms frames, where
 * most of the swipe's missed frames were.
 *
 * So a slide that enters the window is built as a shell (its media page and
 * poster), and its chrome (rail, caption, progress bar, double-tap heart) and
 * then its details page are added one step at a time once the reel is at rest,
 * long before the reader can bring that slide in. The details page is still
 * built in advance, never on demand (owner, 2026-09-25). The slide in view is
 * always whole, and one that has been in view keeps everything it built.
 *
 * The details page is built in three parts (`reelSlideDetailsParts`): built in
 * one step at rest it was one 27–29 ms frame half a second after every landing
 * on the S24 (lab A/B, 2026-11-30), as long as the frame it took out of the
 * swipe, and in the first moments of the landed post's video.
 */
export type ReelSlideBuild = 'shell' | 'chrome' | 'details1' | 'details2' | 'full';

/**
 * Android only: the swipe cost was traced and the staged build A/B'd there (S24). iOS keeps building
 * a slide whole as it enters the window until the same is measured on an iPhone.
 */
export function reelSlidesStaged(os: string) {
  return os === 'android';
}

const BUILD_ORDER: Record<ReelSlideBuild, number> = { shell: 0, chrome: 1, details1: 2, details2: 3, full: 4 };
const BUILD_STEPS = ['chrome', 'details1', 'details2', 'full'] as const;

/** How many of the details page's parts a slide draws (`PostDetailsPage`'s `parts`); 0 is its placeholder. */
export const REEL_DETAILS_PAGE_PARTS = 3;
export function reelSlideDetailsParts(build: ReelSlideBuild) {
  return Math.max(0, BUILD_ORDER[build] - BUILD_ORDER.chrome);
}

/** What each slide has built, by item id. */
export type ReelSlideBuilds = ReadonlyMap<string, ReelSlideBuild>;

/** How long the reel rests before the next step is built. */
export const REEL_SLIDE_BUILD_STEP_MS = 160;

export function isReelSlideBuiltTo(build: ReelSlideBuild, level: ReelSlideBuild) {
  return BUILD_ORDER[build] >= BUILD_ORDER[level];
}

/** What a slide draws: the active slide is always whole. */
export function reelSlideBuild({
  itemId,
  active,
  builds,
}: {
  itemId: string;
  active: boolean;
  builds: ReelSlideBuilds;
}): ReelSlideBuild {
  if (active) return 'full';
  return builds.get(itemId) ?? 'shell';
}

/** The builds with one slide raised to `build`; never lowers one. Returns `builds` itself when nothing changes. */
export function withReelSlideBuild(builds: ReelSlideBuilds, itemId: string, build: ReelSlideBuild): ReelSlideBuilds {
  const current = builds.get(itemId) ?? 'shell';
  if (isReelSlideBuiltTo(current, build)) return builds;
  const next = new Map(builds);
  next.set(itemId, build);
  return next;
}

/**
 * The next step to build while the reel rests: every neighbour's chrome before
 * any part of a details page, and each part on every neighbour before the next,
 * the neighbours in the order given (the slide after the one in view first, so
 * the usual swipe's target is ready soonest).
 */
export function nextReelSlideStep({
  neighbourIds,
  builds,
}: {
  neighbourIds: readonly string[];
  builds: ReelSlideBuilds;
}): { itemId: string; build: ReelSlideBuild } | null {
  for (const level of BUILD_STEPS) {
    for (const itemId of neighbourIds) {
      if (!isReelSlideBuiltTo(builds.get(itemId) ?? 'shell', level)) return { itemId, build: level };
    }
  }
  return null;
}

/**
 * As a drag begins on a reel that has not finished resting: every neighbour is
 * raised to at least its chrome at once, so the slide the finger brings in has
 * its rail and caption on its first frame. That build lands as the swipe
 * starts, as every build did before; it is the rare case of a second swipe
 * started within a few hundred milliseconds of a landing.
 */
export function reelSlideBuildsForDrag({
  neighbourIds,
  builds,
}: {
  neighbourIds: readonly string[];
  builds: ReelSlideBuilds;
}): ReelSlideBuilds {
  return neighbourIds.reduce((next, itemId) => withReelSlideBuild(next, itemId, 'chrome'), builds);
}

/** Forgets slides that left the reel's window, so the map stays the size of the window. */
export function keepReelSlideBuilds(builds: ReelSlideBuilds, keepIds: readonly string[]): ReelSlideBuilds {
  if ([...builds.keys()].every((itemId) => keepIds.includes(itemId))) return builds;
  return new Map([...builds].filter(([itemId]) => keepIds.includes(itemId)));
}
