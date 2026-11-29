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
 * then its details page are added one step at a time once the reel is at rest.
 * That is usually long before the reader can bring the slide in; a swipe begun
 * sooner gives the slides it can bring in their chrome as it starts
 * (`reelSlideIdsForDrag`). The details page is still built in advance, never on
 * demand (owner, 2026-09-25): the slide in view is always whole, and a details
 * page is reached only sideways from it. A slide keeps what it built while it
 * stays beside the one in view; one further off is drawn as a shell again at
 * the next rest, so it leaves the window cheaply on the swipe after.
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

/** The builds with each of `itemIds` raised to at least `build`; `builds` itself when nothing changes. */
export function withReelSlidesBuilt(builds: ReelSlideBuilds, itemIds: readonly string[], build: ReelSlideBuild): ReelSlideBuilds {
  return itemIds.reduce((next, itemId) => withReelSlideBuild(next, itemId, build), builds);
}

/** A row of the reel, as far as staging goes: a page of notes is never staged. */
export interface ReelSlideRow {
  id: string;
  noteSet?: unknown;
}

/** The staged slides either side of the row at `index`, the one after it first. */
export function reelSlideIdsBeside(items: readonly ReelSlideRow[], index: number): string[] {
  return [items[index + 1], items[index - 1]].flatMap((item) => (item && !item.noteSet ? [item.id] : []));
}

/**
 * The slides a drag can bring in, given their chrome as it begins: those beside
 * the post the reel settled on, and the page in view with those beside it. The
 * two differ when a drag starts while the last swipe still settles: Android
 * sends no momentum end between the two (ReactScrollView drops its post-touch
 * check on the new touch, or keeps it running through the new swipe), so the
 * reel is still settled on the post before, and the slide after the page in
 * view mounted as a shell.
 */
export function reelSlideIdsForDrag(items: readonly ReelSlideRow[], settledIndex: number, pageInView: number | null): string[] {
  const page = pageInView ?? settledIndex;
  const inView = items[page] && !items[page].noteSet ? [items[page].id] : [];
  return [...new Set([...reelSlideIdsBeside(items, settledIndex), ...inView, ...reelSlideIdsBeside(items, page)])];
}

/**
 * What the slides draw, from what they have built: the slide in view whole,
 * and until the reel has opened, its neighbours whole too. A tile's zoom
 * uncovers the reel once those are drawn (`reportNeighbourDrawn`), so they are
 * built unseen under the landed picture, as they were before staging; built
 * in steps once it had opened, they would land in its video's first second.
 */
export function reelSlideBuildsDrawn({
  builds,
  activeItemId,
  neighbourIds,
  opened,
}: {
  builds: ReelSlideBuilds;
  activeItemId: string | null;
  neighbourIds: readonly string[];
  opened: boolean;
}): ReelSlideBuilds {
  const withActive = activeItemId ? withReelSlideBuild(builds, activeItemId, 'full') : builds;
  return opened ? withActive : withReelSlidesBuilt(withActive, neighbourIds, 'full');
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
 * The builds after one step at rest: the slides no longer beside the one in
 * view are forgotten, so they draw as shells, and the next part is built.
 * Returns `builds` itself when there is nothing left to do.
 */
export function reelSlideRestBuilds({
  builds,
  activeItemId,
  neighbourIds,
}: {
  builds: ReelSlideBuilds;
  activeItemId: string | null;
  neighbourIds: readonly string[];
}): ReelSlideBuilds {
  const kept = keepReelSlideBuilds(builds, activeItemId ? [activeItemId, ...neighbourIds] : neighbourIds);
  const step = nextReelSlideStep({ neighbourIds, builds: kept });
  return step ? withReelSlideBuild(kept, step.itemId, step.build) : kept;
}

/** Forgets slides that left the reel's window, so the map stays the size of the window. */
export function keepReelSlideBuilds(builds: ReelSlideBuilds, keepIds: readonly string[]): ReelSlideBuilds {
  if ([...builds.keys()].every((itemId) => keepIds.includes(itemId))) return builds;
  return new Map([...builds].filter(([itemId]) => keepIds.includes(itemId)));
}
