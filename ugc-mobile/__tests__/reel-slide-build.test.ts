import { describe, expect, it } from 'vitest';

import {
  createReelMotion,
  keepReelSlideBuilds,
  nextReelSlideStep,
  REEL_DETAILS_PAGE_PARTS,
  reelSlideBuild,
  reelSlideBuildsDrawn,
  reelSlideDetailsParts,
  reelSlideIdsBeside,
  reelSlideIdsForDrag,
  reelSlideRestBuilds,
  reelSlidesStaged,
  withoutReelSlideBuild,
  withReelSlideBuild,
  withReelSlidesBuilt,
  type ReelSlideBuild,
} from '@/lib/reel-slide-build';

const builds = (entries: [string, ReelSlideBuild][] = []) => new Map<string, ReelSlideBuild>(entries);
const rows = (...ids: string[]) => ids.map((id) => (id.startsWith('notes') ? { id, noteSet: { key: id } } : { id }));

describe('what a reel slide draws', () => {
  it('draws the slide in view whole, whatever it built before', () => {
    expect(reelSlideBuild({ itemId: 'a', active: true, builds: builds() })).toBe('full');
    expect(reelSlideBuild({ itemId: 'a', active: true, builds: builds([['a', 'shell']]) })).toBe('full');
  });

  it('starts a slide entering the window as a shell', () => {
    expect(reelSlideBuild({ itemId: 'b', active: false, builds: builds() })).toBe('shell');
  });

  it('keeps what a neighbour has built', () => {
    expect(reelSlideBuild({ itemId: 'b', active: false, builds: builds([['b', 'chrome']]) })).toBe('chrome');
    expect(reelSlideBuild({ itemId: 'b', active: false, builds: builds([['b', 'full']]) })).toBe('full');
  });
});

describe('the details page in parts', () => {
  it('draws no part before the chrome, one more part per step, and all of them whole', () => {
    expect(reelSlideDetailsParts('shell')).toBe(0);
    expect(reelSlideDetailsParts('chrome')).toBe(0);
    expect(reelSlideDetailsParts('details1')).toBe(1);
    expect(reelSlideDetailsParts('details2')).toBe(2);
    expect(reelSlideDetailsParts('full')).toBe(REEL_DETAILS_PAGE_PARTS);
  });
});

describe('where slides are staged', () => {
  it('stages them on Android only', () => {
    expect(reelSlidesStaged('android')).toBe(true);
    expect(reelSlidesStaged('ios')).toBe(false);
  });
});

describe('raising slides', () => {
  it('raises and never lowers', () => {
    const start = builds([['a', 'full']]);
    expect(withReelSlideBuild(start, 'a', 'chrome')).toBe(start);
    expect(withReelSlideBuild(start, 'a', 'full')).toBe(start);
    expect(withReelSlideBuild(start, 'b', 'chrome').get('b')).toBe('chrome');
    expect(start.has('b')).toBe(false);
  });

  it('raises several at once, and keeps the same map when none changes', () => {
    const start = builds([['a', 'full'], ['b', 'chrome']]);
    const next = withReelSlidesBuilt(start, ['a', 'b', 'c'], 'chrome');
    expect([...next]).toEqual([['a', 'full'], ['b', 'chrome'], ['c', 'chrome']]);
    expect(withReelSlidesBuilt(start, ['a', 'b'], 'chrome')).toBe(start);
  });
});

describe('the slides beside a row', () => {
  it('lists the one after first, and leaves out pages of notes and the ends', () => {
    expect(reelSlideIdsBeside(rows('a', 'b', 'c'), 1)).toEqual(['c', 'a']);
    expect(reelSlideIdsBeside(rows('a', 'b', 'c'), 0)).toEqual(['b']);
    expect(reelSlideIdsBeside(rows('a', 'notes-1', 'c'), 2)).toEqual([]);
    // One past the last post is the closing slide.
    expect(reelSlideIdsBeside(rows('a', 'b'), 2)).toEqual(['b']);
  });
});

describe('what a drag can bring in', () => {
  it('is the slides beside the post in view, at rest', () => {
    expect(reelSlideIdsForDrag(rows('a', 'b', 'c', 'd'), 1, 1)).toEqual(['c', 'a', 'b']);
  });

  // Review of #979: a second swipe begun while the first still settled found
  // the reel still settled on the post before (Android never sent the first
  // one's momentum end), so the slide after the page in view came in bare.
  it('reaches past the settled post when a drag starts while the last swipe still settles', () => {
    expect(reelSlideIdsForDrag(rows('a', 'b', 'c', 'd'), 0, 1)).toEqual(['b', 'a', 'c']);
    expect(reelSlideIdsForDrag(rows('a', 'b', 'c', 'd'), 0, 2)).toEqual(['b', 'c', 'd']);
  });

  // Re-review of #979: begun before that settle passed the half-page mark, the
  // drag read the page in view as the settled post, and a long second drag
  // could bring in the post after next without its rail and caption.
  it('reaches one page further when the reel is between two pages', () => {
    expect(reelSlideIdsForDrag(rows('a', 'b', 'c', 'd', 'e'), 1, 1.4)).toEqual(['c', 'a', 'b', 'd']);
    expect(reelSlideIdsForDrag(rows('a', 'b', 'c', 'd', 'e'), 2, 1.6)).toEqual(['d', 'b', 'a', 'c']);
  });

  it('reads a page the reel rests on as that page, whatever the float error', () => {
    expect(reelSlideIdsForDrag(rows('a', 'b', 'c', 'd', 'e'), 2, 2.000001)).toEqual(['d', 'b', 'c']);
    expect(reelSlideIdsForDrag(rows('a', 'b', 'c', 'd', 'e'), 2, 1.999999)).toEqual(['d', 'b', 'c']);
  });

  it('leaves out pages of notes and the closing slide', () => {
    expect(reelSlideIdsForDrag(rows('a', 'notes-1', 'c'), 0, 1)).toEqual(['a', 'c']);
    expect(reelSlideIdsForDrag(rows('a', 'b'), 1, 2)).toEqual(['a', 'b']);
  });
});

// Re-review of #979: a slide that left the window kept its record until a rest
// cleared it, and a quick back-and-forth brought it back whole mid-swipe.
describe('a slide that leaves the window', () => {
  it('forgets what it built, and the map stays the same when it had no record', () => {
    const map = builds([['a', 'full'], ['b', 'chrome']]);
    expect([...withoutReelSlideBuild(map, 'a')]).toEqual([['b', 'chrome']]);
    expect(withoutReelSlideBuild(map, 'z')).toBe(map);
  });
});

// Android's order of events (React Native 0.83's ReactScrollView, read for the
// review of #979 and checked on the Pixel 9a): a release, then a momentum begin,
// then a momentum end once the list has been still for three checks.
describe('when the reel is still', () => {
  it('is still once a released swipe has settled', () => {
    const motion = createReelMotion();
    expect(motion.still()).toBe(true);
    motion.reel('dragBegan');
    expect([motion.moving(), motion.still()]).toEqual([true, false]);
    motion.reel('dragEnded');
    motion.reel('momentumBegan');
    expect(motion.still()).toBe(false);
    motion.reel('momentumEnded');
    expect([motion.moving(), motion.still()]).toEqual([false, true]);
  });

  // Re-review of #979: a drag begun after the last swipe stopped but before
  // Android's stillness check had finished does not stop that check, and with
  // the finger then held still it sends its momentum end mid-drag.
  it('is not still at a momentum end that comes with the finger still down', () => {
    const motion = createReelMotion();
    motion.reel('dragBegan');
    motion.reel('momentumEnded');
    expect([motion.moving(), motion.still()]).toEqual([true, false]);
    // Let go, a momentum end always follows: the reel is on the move until it does.
    motion.reel('dragEnded');
    expect(motion.still()).toBe(false);
    motion.reel('momentumBegan');
    motion.reel('momentumEnded');
    expect(motion.still()).toBe(true);
  });

  it('stays on the move after a let-go that brings no momentum begin, until the momentum end', () => {
    const motion = createReelMotion();
    motion.reel('dragBegan');
    motion.reel('dragEnded');
    expect(motion.still()).toBe(false);
    motion.reel('momentumEnded');
    expect(motion.still()).toBe(true);
  });

  // Re-review of #979: Back from Details scrolls the slide's pages from code,
  // 250 ms on Android, and a step landed in that slide.
  it('is not still while a sideways list moves, a scroll from code included', () => {
    const motion = createReelMotion();
    motion.sideways('momentumBegan');
    expect([motion.moving(), motion.still()]).toEqual([false, false]);
    motion.sideways('momentumEnded');
    expect(motion.still()).toBe(true);
  });

  // Review of #981: a drag that takes a slide's pages mid-snap cuts the snap
  // short, and Android sends its momentum end with the finger down; a drag
  // begun in the post-touch check's last frames can get one the same way.
  it('is not still while a finger is on a sideways list, at a momentum end mid-drag too', () => {
    const motion = createReelMotion();
    motion.sideways('dragBegan');
    motion.sideways('momentumEnded');
    expect(motion.still()).toBe(false);
    motion.sideways('dragEnded');
    expect(motion.still()).toBe(false);
    motion.sideways('momentumBegan');
    motion.sideways('momentumEnded');
    expect(motion.still()).toBe(true);
  });

  // Re-review of #981: Android's back gesture from the screen's edge takes the
  // touch from the pages it began on (ACTION_CANCEL), which never send their end.
  it("forgets a sideways drag the system took, and holds through Back's scroll after it", () => {
    const motion = createReelMotion();
    motion.sideways('dragBegan');
    motion.sidewaysTaken();
    expect(motion.still()).toBe(true);
    motion.sideways('momentumBegan');
    expect(motion.still()).toBe(false);
    motion.sideways('momentumEnded');
    expect(motion.still()).toBe(true);
  });

  it('forgets a sideways swipe the system cut short once the reel is dragged', () => {
    const motion = createReelMotion();
    motion.sideways('dragBegan');
    motion.reel('dragBegan');
    motion.reel('dragEnded');
    motion.reel('momentumEnded');
    expect(motion.still()).toBe(true);
  });
});

describe('what the slides draw as the reel opens', () => {
  it('draws the neighbours whole until the reel has opened, under the landed picture', () => {
    const drawn = reelSlideBuildsDrawn({ builds: builds(), activeItemId: 'a', neighbourIds: ['b', 'c'], opened: false });
    expect([...drawn]).toEqual([['a', 'full'], ['b', 'full'], ['c', 'full']]);
  });

  it('draws only the slide in view whole once it has opened, and keeps what was drawn before', () => {
    const drawn = reelSlideBuildsDrawn({ builds: builds([['b', 'full']]), activeItemId: 'a', neighbourIds: ['b', 'c'], opened: true });
    expect([...drawn]).toEqual([['b', 'full'], ['a', 'full']]);
  });

  it('keeps the same map when nothing more is drawn', () => {
    const start = builds([['a', 'full'], ['b', 'full']]);
    expect(reelSlideBuildsDrawn({ builds: start, activeItemId: 'a', neighbourIds: ['b'], opened: false })).toBe(start);
    expect(reelSlideBuildsDrawn({ builds: start, activeItemId: 'a', neighbourIds: ['b', 'c'], opened: true })).toBe(start);
  });
});

// S24, store app 0.1.11, 2026-12-09: a zoom that landed on a clip its tile was already playing built both
// neighbours under it, some 320 of the landing's 480 views in two frames of 17 and 65 ms, and the clip
// stood still for 80 ms as it arrived.
describe('what the slides draw as the reel opens on a clip that is already playing', () => {
  it('draws the slide in view whole and leaves its neighbours shells', () => {
    const drawn = reelSlideBuildsDrawn({ builds: builds(), activeItemId: 'a', neighbourIds: ['b', 'c'], opened: false, underPlayingClip: true });
    expect([...drawn]).toEqual([['a', 'full']]);
    expect(reelSlideBuild({ itemId: 'a', active: true, builds: drawn })).toBe('full');
    expect(reelSlideBuild({ itemId: 'b', active: false, builds: drawn })).toBe('shell');
    expect(reelSlideBuild({ itemId: 'c', active: false, builds: drawn })).toBe('shell');
  });

  it('records nothing more once the reel has opened', () => {
    const start = builds([['a', 'full']]);
    expect(reelSlideBuildsDrawn({ builds: start, activeItemId: 'a', neighbourIds: ['b', 'c'], opened: false, underPlayingClip: true })).toBe(start);
    expect(reelSlideBuildsDrawn({ builds: start, activeItemId: 'a', neighbourIds: ['b', 'c'], opened: true, underPlayingClip: true })).toBe(start);
  });

  it('builds those neighbours by the steps at rest, the one after first', () => {
    let current: ReadonlyMap<string, ReelSlideBuild> = reelSlideBuildsDrawn({
      builds: builds(), activeItemId: 'a', neighbourIds: ['b', 'c'], opened: false, underPlayingClip: true,
    });
    const seen: string[] = [];
    for (let step = 0; step < 9; step += 1) {
      const next = reelSlideRestBuilds({ builds: current, activeItemId: 'a', neighbourIds: ['b', 'c'] });
      if (next === current) break;
      current = next;
      seen.push(`${current.get('b') ?? 'shell'}/${current.get('c') ?? 'shell'}`);
    }
    expect(seen).toEqual([
      'chrome/shell', 'chrome/chrome',
      'details1/chrome', 'details1/details1',
      'details2/details1', 'details2/details2',
      'full/details2', 'full/full',
    ]);
  });

  it('keeps what a neighbour had built before', () => {
    const drawn = reelSlideBuildsDrawn({ builds: builds([['b', 'chrome']]), activeItemId: 'a', neighbourIds: ['b', 'c'], opened: false, underPlayingClip: true });
    expect([...drawn]).toEqual([['b', 'chrome'], ['a', 'full']]);
  });

  it('builds the neighbours whole under a picture that stands still, as before', () => {
    const drawn = reelSlideBuildsDrawn({ builds: builds(), activeItemId: 'a', neighbourIds: ['b', 'c'], opened: false, underPlayingClip: false });
    expect([...drawn]).toEqual([['a', 'full'], ['b', 'full'], ['c', 'full']]);
  });
});

describe('the steps built at rest', () => {
  it('builds every neighbour chrome before any details part, each part on every neighbour before the next', () => {
    let current: ReadonlyMap<string, ReelSlideBuild> = builds([['active', 'full']]);
    const neighbourIds = ['next', 'previous'];
    const steps: string[] = [];
    for (let step = nextReelSlideStep({ neighbourIds, builds: current }); step; step = nextReelSlideStep({ neighbourIds, builds: current })) {
      steps.push(`${step.itemId}:${step.build}`);
      current = withReelSlideBuild(current, step.itemId, step.build);
    }
    expect(steps).toEqual([
      'next:chrome', 'previous:chrome',
      'next:details1', 'previous:details1',
      'next:details2', 'previous:details2',
      'next:full', 'previous:full',
    ]);
  });

  it('has nothing to build once the neighbours are whole', () => {
    expect(nextReelSlideStep({ neighbourIds: ['b', 'c'], builds: builds([['b', 'full'], ['c', 'full']]) })).toBeNull();
    expect(nextReelSlideStep({ neighbourIds: [], builds: builds() })).toBeNull();
  });

  it('skips a neighbour that was in view (already whole)', () => {
    // A swipe forward: the slide left behind was whole; only the new one is built.
    expect(nextReelSlideStep({ neighbourIds: ['new', 'left'], builds: builds([['left', 'full']]) }))
      .toEqual({ itemId: 'new', build: 'chrome' });
  });
});

describe('a step at rest', () => {
  it('forgets the slides no longer beside the one in view, and builds the next part', () => {
    // A swipe forward from b to c: a is two back now.
    const start = builds([['a', 'full'], ['b', 'full'], ['c', 'full']]);
    const next = reelSlideRestBuilds({ builds: start, activeItemId: 'c', neighbourIds: ['d', 'b'] });
    expect([...next]).toEqual([['b', 'full'], ['c', 'full'], ['d', 'chrome']]);
  });

  // Review of #979: with nothing left to build, a slide that had left the
  // window kept its record, and came back whole in the middle of a swipe.
  it('forgets them at a rest with nothing left to build, too', () => {
    const start = builds([['a', 'full'], ['b', 'full'], ['c', 'full'], ['e', 'full']]);
    const next = reelSlideRestBuilds({ builds: start, activeItemId: 'b', neighbourIds: ['c', 'a'] });
    expect([...next]).toEqual([['a', 'full'], ['b', 'full'], ['c', 'full']]);
  });

  it('keeps the same map when there is nothing to do', () => {
    const start = builds([['a', 'full'], ['b', 'full'], ['c', 'full']]);
    expect(reelSlideRestBuilds({ builds: start, activeItemId: 'b', neighbourIds: ['c', 'a'] })).toBe(start);
  });
});

describe('the map stays the size of the window', () => {
  it('forgets slides that left it, and keeps the same map when none did', () => {
    const start = builds([['a', 'full'], ['b', 'chrome'], ['c', 'full']]);
    expect([...keepReelSlideBuilds(start, ['b', 'c', 'd']).keys()]).toEqual(['b', 'c']);
    expect(keepReelSlideBuilds(start, ['a', 'b', 'c'])).toBe(start);
  });
});
