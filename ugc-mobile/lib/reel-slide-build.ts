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
 * the next rest, so it leaves the window cheaply on the swipe after, and one
 * that leaves the window forgets what it built, so it comes back a shell.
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

/** How far from a page the reel may sit and still count as resting on it, in pages (float error only). */
const REEL_AT_PAGE_SLACK = 0.01;

/**
 * The slides a drag can bring in, given their chrome as it begins: those beside
 * the post the reel settled on, and every page within one of where the reel
 * sits as the drag begins (`reelAt`, in pages). A finger moves the reel a
 * screen at most and the snap after it goes on to the next page only, so from
 * rest on a page that is the page and those beside it; from between two pages,
 * one more. The reel sits between pages when a drag starts while the last
 * swipe still settles: Android sends no momentum end between the two
 * (ReactScrollView drops its post-touch check on the new touch, or keeps it
 * running through the new swipe), so the reel is still settled on the post
 * before, and a long second drag can bring in the post after next.
 */
export function reelSlideIdsForDrag(items: readonly ReelSlideRow[], settledIndex: number, reelAt: number): string[] {
  const page = Math.round(reelAt);
  const at = Math.abs(reelAt - page) < REEL_AT_PAGE_SLACK ? page : reelAt;
  const reach: string[] = [];
  for (let index = Math.floor(at) - 1; index <= Math.ceil(at) + 1; index += 1) {
    const item = items[index];
    if (item && !item.noteSet) reach.push(item.id);
  }
  return [...new Set([...reelSlideIdsBeside(items, settledIndex), ...reach])];
}

/** The builds without a slide's record; `builds` itself when it has none. */
export function withoutReelSlideBuild(builds: ReelSlideBuilds, itemId: string): ReelSlideBuilds {
  if (!builds.has(itemId)) return builds;
  const next = new Map(builds);
  next.delete(itemId);
  return next;
}

/** What a list of the reel reports: its drag and its momentum, each as it begins and ends. */
export type ReelScrollEvent = 'dragBegan' | 'dragEnded' | 'momentumBegan' | 'momentumEnded';

interface ReelListMotion {
  dragging: boolean;
  momentum: boolean;
}

const LIST_AT_REST: ReelListMotion = { dragging: false, momentum: false };

function nextListMotion(list: ReelListMotion, event: ReelScrollEvent): ReelListMotion {
  switch (event) {
    case 'dragBegan':
      return { dragging: true, momentum: true };
    // Android follows every let-go with a momentum end (its post-touch check, or the snap's animator), and a
    // release in that check's gap gets no momentum begin of its own: the list is on the move until that end.
    case 'dragEnded':
      return { dragging: false, momentum: true };
    case 'momentumBegan':
      return { ...list, momentum: true };
    case 'momentumEnded':
      return { ...list, momentum: false };
  }
}

/**
 * Whether the reel is still enough for a step, from what its lists report
 * (Android; React Native 0.83's ReactScrollView and ReactHorizontalScrollView,
 * checked on the Pixel 9a, 2026-11-30):
 * - a release is followed by a momentum begin, and by a momentum end once the
 *   list has been still for three checks about 20 ms apart;
 * - a scroll from code that animates (Back from Details, a page's snap) sends a
 *   momentum begin as it starts and an end when it finishes or is cut short;
 * - a drag that starts while that check still runs does not stop it: if the
 *   finger then holds still for three checks, the check sends its momentum end
 *   with the finger still down. A drag that takes a page mid-snap cuts the
 *   snap short, so its end comes with the finger down too.
 * So the reel rests only with no finger and no momentum on its own list or on a
 * sideways one (a slide's pages, a page of notes). These are Android's orders:
 * on iOS a release without deceleration may send no momentum end, so the
 * motion is read only where the reel stages its slides (`reelSlidesStaged`).
 */
export interface ReelMotion {
  /** The reel's own list. */
  reel(event: ReelScrollEvent): void;
  /** A sideways list: a slide's pages, a page of notes. */
  sideways(event: ReelScrollEvent): void;
  /**
   * The system took a sideways list's touch (Android's back gesture from the
   * screen's edge, over Details): that drag never sends its end, so it is forgotten.
   */
  sidewaysTaken(): void;
  /** The reel's own list has a finger on it or momentum. */
  moving(): boolean;
  /** Nothing moves: the reel's list nor a sideways one. */
  still(): boolean;
}

export function createReelMotion(): ReelMotion {
  let reel = LIST_AT_REST;
  let sideways = LIST_AT_REST;
  return {
    reel(event) {
      reel = nextListMotion(reel, event);
      // A sideways swipe the system cut short never says it settled.
      if (event === 'dragBegan') sideways = LIST_AT_REST;
    },
    sideways(event) {
      sideways = nextListMotion(sideways, event);
    },
    sidewaysTaken() {
      sideways = LIST_AT_REST;
    },
    moving() {
      return reel.dragging || reel.momentum;
    },
    still() {
      return !reel.dragging && !reel.momentum && !sideways.dragging && !sideways.momentum;
    },
  };
}

/**
 * What the slides draw, from what they have built: the slide in view whole,
 * and until the reel has opened, its neighbours whole too. A tile's zoom
 * uncovers the reel once those are drawn (`reportNeighbourDrawn`), so they are
 * built unseen under the landed picture, as they were before staging; built
 * in steps once it had opened, they would land in its video's first second.
 *
 * Not so under a clip that plays through the landing (`underPlayingClip`: the
 * tile lent the reel its playing video). Nothing there is built unseen: the
 * clip draws on the thread that builds the views, and it has no first second
 * to keep clear. Traced on the S24 (store app 0.1.11, 2026-12-09,
 * archive/media-open-close-2026-12/android-smoothness.md): the landing built
 * some 500 views in frames of up to 65 ms, about 300 of them the two
 * neighbours', and the clip stood still for 80 ms as it arrived. So those
 * neighbours stay shells, drawn all the same (the zoom still waits for them),
 * and are built by the steps at rest once the reel has opened, as after any
 * swipe.
 */
export function reelSlideBuildsDrawn({
  builds,
  activeItemId,
  neighbourIds,
  opened,
  underPlayingClip = false,
}: {
  builds: ReelSlideBuilds;
  activeItemId: string | null;
  neighbourIds: readonly string[];
  opened: boolean;
  underPlayingClip?: boolean;
}): ReelSlideBuilds {
  const withActive = activeItemId ? withReelSlideBuild(builds, activeItemId, 'full') : builds;
  return opened || underPlayingClip ? withActive : withReelSlidesBuilt(withActive, neighbourIds, 'full');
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
