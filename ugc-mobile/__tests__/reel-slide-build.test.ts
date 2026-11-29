import { describe, expect, it } from 'vitest';

import {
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
    expect(reelSlideIdsForDrag(rows('a', 'b', 'c', 'd'), 1, null)).toEqual(['c', 'a', 'b']);
  });

  // Review of #979: a second swipe begun while the first still settled found
  // the reel still settled on the post before (Android never sent the first
  // one's momentum end), so the slide after the page in view came in bare.
  it('reaches past the settled post when a drag starts while the last swipe still settles', () => {
    expect(reelSlideIdsForDrag(rows('a', 'b', 'c', 'd'), 0, 1)).toEqual(['b', 'c', 'a']);
    expect(reelSlideIdsForDrag(rows('a', 'b', 'c', 'd'), 0, 2)).toEqual(['b', 'c', 'd']);
  });

  it('leaves out pages of notes and the closing slide', () => {
    expect(reelSlideIdsForDrag(rows('a', 'notes-1', 'c'), 0, 1)).toEqual(['c', 'a']);
    expect(reelSlideIdsForDrag(rows('a', 'b'), 1, 2)).toEqual(['a', 'b']);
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
