import { describe, expect, it } from 'vitest';

import {
  keepReelSlideBuilds,
  nextReelSlideStep,
  REEL_DETAILS_PAGE_PARTS,
  reelSlideBuild,
  reelSlideDetailsParts,
  reelSlidesStaged,
  reelSlideBuildsForDrag,
  withReelSlideBuild,
  type ReelSlideBuild,
} from '@/lib/reel-slide-build';

const builds = (entries: [string, ReelSlideBuild][] = []) => new Map<string, ReelSlideBuild>(entries);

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

describe('raising a slide', () => {
  it('raises and never lowers', () => {
    const start = builds([['a', 'full']]);
    expect(withReelSlideBuild(start, 'a', 'chrome')).toBe(start);
    expect(withReelSlideBuild(start, 'a', 'full')).toBe(start);
    expect(withReelSlideBuild(start, 'b', 'chrome').get('b')).toBe('chrome');
    expect(start.has('b')).toBe(false);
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

describe('a drag that begins before the reel finished resting', () => {
  it('raises every neighbour to its chrome at once, details pages untouched', () => {
    const next = reelSlideBuildsForDrag({ neighbourIds: ['b', 'c'], builds: builds([['c', 'full']]) });
    expect(next.get('b')).toBe('chrome');
    expect(next.get('c')).toBe('full');
  });

  it('changes nothing when every neighbour has its chrome', () => {
    const start = builds([['b', 'chrome'], ['c', 'full']]);
    expect(reelSlideBuildsForDrag({ neighbourIds: ['b', 'c'], builds: start })).toBe(start);
  });
});

describe('the map stays the size of the window', () => {
  it('forgets slides that left it, and keeps the same map when none did', () => {
    const start = builds([['a', 'full'], ['b', 'chrome'], ['c', 'full']]);
    expect([...keepReelSlideBuilds(start, ['b', 'c', 'd']).keys()]).toEqual(['b', 'c']);
    expect(keepReelSlideBuilds(start, ['a', 'b', 'c'])).toBe(start);
  });
});
