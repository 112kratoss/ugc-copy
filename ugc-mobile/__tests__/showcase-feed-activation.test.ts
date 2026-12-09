import { describe, expect, it, vi } from 'vitest';

// The policy table only: the live network hook would pull react-native in.
vi.mock('@/lib/playback-device', () => ({ useNetworkKind: () => 'unknown' }));

import { resolveAutoplayPolicy } from '../lib/autoplay-preference';
import { SHOWCASE_MAX_PREPARED_VIDEO_PREVIEWS } from '../lib/media-performance';
import {
  INITIAL_SHOWCASE_ACTIVATION_STATE,
  OPENED_POST_BLUR_WINDOW_MS,
  getVisibleCardItems,
  openedEventAtBlur,
  openedPostTap,
  reduceShowcaseActivation,
  sameStringList,
  selectPreparedActivationIds,
  type ShowcaseActivationEvent,
  type ShowcaseActivationState,
} from '../lib/showcase-feed-activation';
import type { ShowcaseFeedItem } from '../lib/types';

/** The feed's own allowance, as a bare number used to be. */
const feedOnly = (feed: number) => ({ feed, shelf: 0 });


function item(id: string, overrides: Partial<ShowcaseFeedItem> = {}) {
  const mediaUrl = `https://cdn.example.com/${id}.mp4`;
  return {
    id,
    title: id,
    body: '',
    prompt: '',
    category: 'video',
    mediaKind: 'video',
    mediaUrl,
    // What a feed plays in the tile. Without it the server left the tile a poster.
    mediaItems: [{ id: `${id}:cover`, url: mediaUrl, mediaKind: 'video', feedStreamUrl: `https://cdn.example.com/${id}-feed.mp4` }],
    creator: { username: id },
    ...overrides,
  } as unknown as ShowcaseFeedItem;
}

/** A clip the server left a poster in feeds: its small copy is not ready, so nothing streams there. */
const posterOnlyItem = (id: string) => item(id, {
  mediaItems: [{ id: `${id}:cover`, url: `https://cdn.example.com/${id}.mp4`, mediaKind: 'video', feedStreamUrl: null }],
} as unknown as Partial<ShowcaseFeedItem>);

const imageItem = (id: string) => item(id, { category: 'image', mediaKind: 'image' });

function run(events: ShowcaseActivationEvent[], start: ShowcaseActivationState = INITIAL_SHOWCASE_ACTIVATION_STATE) {
  return events.reduce((state, event) => reduceShowcaseActivation(state, event, feedOnly(1)), start);
}

const sawVideos = (items: ShowcaseFeedItem[]): ShowcaseActivationEvent => ({
  type: 'viewableItemsChanged',
  items,
});

describe('reduceShowcaseActivation', () => {
  it('elects on the first viewability report so a resting feed starts playing', () => {
    const state = run([sawVideos([item('a'), item('b')])]);

    expect(state.scroll).toBe('idle');
    expect(state.activeIds).toEqual(['a']);
  });

  it('buffers candidates without electing while the feed is in motion', () => {
    const state = run([
      sawVideos([item('a')]),
      { type: 'dragBegin' },
      sawVideos([item('b')]),
      { type: 'momentumBegin' },
      sawVideos([item('c')]),
    ]);

    // 'c' is staged, but 'a' is still the one playing: no mid-scroll handoff.
    expect(state.candidates.map((candidate) => candidate.id)).toEqual(['c']);
    expect(state.activeIds).toEqual(['a']);
  });

  it('holds the playing video when a new one appears above it', () => {
    const state = run([
      sawVideos([item('a')]),
      { type: 'dragBegin' },
      { type: 'dragEnd', velocityY: 2.4 },
      { type: 'momentumBegin' },
      // 'b' is now topmost, but 'a' is still on screen and still playing.
      sawVideos([item('b'), item('a')]),
      { type: 'momentumEnd' },
    ]);

    expect(state.scroll).toBe('idle');
    expect(state.activeIds).toEqual(['a']);
  });

  it('promotes the topmost video once the playing one leaves the viewport', () => {
    const state = run([
      sawVideos([item('a')]),
      { type: 'dragBegin' },
      { type: 'dragEnd', velocityY: 2.4 },
      { type: 'momentumBegin' },
      sawVideos([item('b'), item('c')]),
      { type: 'momentumEnd' },
    ]);

    expect(state.activeIds).toEqual(['b']);
  });

  it('elects immediately when a drag is released at rest', () => {
    const state = run([
      { type: 'dragBegin' },
      sawVideos([item('a')]),
      { type: 'dragEnd', velocityY: 0.02 },
    ]);

    expect(state.scroll).toBe('idle');
    expect(state.activeIds).toEqual(['a']);
  });

  it('waits for the confirm window when a drag is released with a fling', () => {
    const flung = run([
      { type: 'dragBegin' },
      sawVideos([item('a')]),
      { type: 'dragEnd', velocityY: 3.1 },
    ]);

    expect(flung.scroll).toBe('settling');
    expect(flung.activeIds).toEqual([]);

    // The timer fires only when momentum never arrived.
    const settled = reduceShowcaseActivation(flung, { type: 'settleTimeout' }, feedOnly(1));
    expect(settled.scroll).toBe('idle');
    expect(settled.activeIds).toEqual(['a']);
  });

  it('treats an unreported drag-end velocity as a fling rather than as rest', () => {
    const state = run([
      { type: 'dragBegin' },
      sawVideos([item('a')]),
      { type: 'dragEnd' },
    ]);

    expect(state.scroll).toBe('settling');
    expect(state.activeIds).toEqual([]);
  });

  it('ignores a settle timeout that momentum already resolved', () => {
    const state = run([
      { type: 'dragBegin' },
      sawVideos([item('a')]),
      { type: 'dragEnd', velocityY: 3.1 },
      { type: 'momentumBegin' },
    ]);

    const stale = reduceShowcaseActivation(state, { type: 'settleTimeout' }, feedOnly(1));
    expect(stale).toBe(state);
    expect(stale.activeIds).toEqual([]);
  });

  it('does not elect when an old fling expires under a new finger', () => {
    const state = run([
      sawVideos([item('a')]),
      { type: 'dragBegin' },
      { type: 'dragEnd', velocityY: 4 },
      { type: 'momentumBegin' },
      sawVideos([item('b')]),
      // The user grabs the feed again mid-fling.
      { type: 'dragBegin' },
      { type: 'momentumEnd' },
    ]);

    expect(state.scroll).toBe('dragging');
    expect(state.activeIds).toEqual(['a']);
  });

  it('ignores a drag-end that arrives without a matching drag-begin', () => {
    const start = run([sawVideos([item('a')])]);
    const state = reduceShowcaseActivation(start, { type: 'dragEnd', velocityY: 0 }, feedOnly(1));

    expect(state).toBe(start);
  });

  it('survives an idle reorder, such as a masonry relayout, without a handoff', () => {
    const start = run([sawVideos([item('a'), item('b')])]);
    const state = reduceShowcaseActivation(start, sawVideos([item('b'), item('a')]), feedOnly(1));

    // Reordering must not restart playback: 'a' is still on screen.
    expect(state.activeIds).toBe(start.activeIds);
  });

  it('re-elects on an idle viewability change that drops the playing video', () => {
    const start = run([sawVideos([item('a'), item('b')])]);
    const state = reduceShowcaseActivation(start, sawVideos([item('b')]), feedOnly(1));

    expect(state.activeIds).toEqual(['b']);
  });

  it('stops playback when a settled viewport holds no video', () => {
    const state = run([
      sawVideos([item('a')]),
      { type: 'dragBegin' },
      { type: 'dragEnd', velocityY: 0 },
      sawVideos([imageItem('x'), imageItem('y')]),
    ]);

    expect(state.activeIds).toEqual([]);
  });

  it('keeps the previous array when an election changes nothing', () => {
    const start = run([sawVideos([item('a')])]);
    const state = reduceShowcaseActivation(start, sawVideos([item('a')]), feedOnly(1));

    expect(state.activeIds).toBe(start.activeIds);
  });

  it('elects a drawn card while moving when asked to, and holds the one playing', () => {
    const ready = new Set(['b']);
    const isReady = (candidate: ShowcaseFeedItem) => ready.has(candidate.id);
    const moving = [sawVideos([item('a')]), { type: 'dragBegin' } as const]
      .reduce((state, event) => reduceShowcaseActivation(state, event, feedOnly(1), isReady), INITIAL_SHOWCASE_ACTIVATION_STATE);

    // 'c' has no player yet: the slot stays with 'a' while it is still on screen…
    const held = reduceShowcaseActivation(moving, sawVideos([item('c'), item('a')]), feedOnly(1), isReady);
    expect(held.activeIds).toBe(moving.activeIds);
    // …and empties once 'a' leaves, rather than mounting 'c' mid-scroll.
    const waiting = reduceShowcaseActivation(held, sawVideos([item('c')]), feedOnly(1), isReady);
    expect(waiting.activeIds).toEqual([]);
    // A drawn player is a resume: 'b' starts at once.
    const resumed = reduceShowcaseActivation(waiting, sawVideos([item('b'), item('c')]), feedOnly(1), isReady);
    expect(resumed.activeIds).toEqual(['b']);
    // Rest elects among everyone, as before.
    const rested = reduceShowcaseActivation(waiting, { type: 'dragEnd', velocityY: 0 }, feedOnly(1), isReady);
    expect(rested.activeIds).toEqual(['c']);
  });

  it('still buffers in motion for a feed that passes no readiness', () => {
    const moving = run([sawVideos([item('a')]), { type: 'dragBegin' }, sawVideos([item('b')])]);
    expect(moving.activeIds).toEqual(['a']);
  });

  describe('a feed losing the focus after a tile opened its post', () => {
    const tap = { item: item('tapped'), at: 1_000 };

    it('sends that post as opened while the open is recent', () => {
      expect(openedEventAtBlur(tap, 1_100)).toEqual({ type: 'opened', item: tap.item });
      expect(openedEventAtBlur(tap, 1_000 + OPENED_POST_BLUR_WINDOW_MS)).toEqual({ type: 'opened', item: tap.item });
    });

    it('times a tap as it is made', () => {
      expect(openedPostTap(tap.item, 1_000)).toEqual(tap);
      const before = Date.now();
      const made = openedPostTap(tap.item);
      expect(made.item).toBe(tap.item);
      expect(made.at).toBeGreaterThanOrEqual(before);
      expect(made.at).toBeLessThanOrEqual(Date.now());
    });

    it('sends nothing with no open, or one the navigator never answered', () => {
      expect(openedEventAtBlur(null, 1_100)).toBeNull();
      // A tab switch much later is not that open's doing.
      expect(openedEventAtBlur(tap, 1_001 + OPENED_POST_BLUR_WINDOW_MS)).toBeNull();
    });
  });

  describe('a post opened from its tile', () => {
    it('hands the slot to that tile, and holds it there when the reader comes back', () => {
      // The owner's recording, 2026-12-09: a clip opened from Explore and closed
      // again, and the clip playing in the grid was another one.
      const opened = run([sawVideos([item('playing'), item('tapped')]), { type: 'opened', item: item('tapped') }]);

      expect(opened.activeIds).toEqual(['tapped']);
      // Back on the grid, a report of the same tiles changes nothing.
      expect(run([sawVideos([item('playing'), item('tapped')])], opened).activeIds).toEqual(['tapped']);
    });

    it('leaves the slot where it is when the post is a picture', () => {
      const state = run([sawVideos([item('playing'), imageItem('picture')])]);

      expect(reduceShowcaseActivation(state, { type: 'opened', item: imageItem('picture') }, feedOnly(1))).toBe(state);
    });

    it('leaves the slot with the clip playing when the tile opened has nothing to play in a feed', () => {
      // Review of PR 1057, F1: a clip just posted is a poster in feeds until its
      // small copy is ready. Given the slot it played nothing and took no player
      // back, and every tile stood still until the next drag.
      const state = run([sawVideos([item('playing'), posterOnlyItem('poster')])]);
      expect(state.activeIds).toEqual(['playing']);

      const opened = reduceShowcaseActivation(state, { type: 'opened', item: posterOnlyItem('poster') }, feedOnly(1));

      expect(opened).toBe(state);
      expect(opened.openedId).toBeNull();
      // Back on the grid, the clip that was playing is still the one elected.
      expect(run([sawVideos([item('playing'), posterOnlyItem('poster')])], opened).activeIds).toEqual(['playing']);
    });

    it('keeps the playing list as it is when the tile opened is the one playing', () => {
      const state = run([sawVideos([item('playing'), item('other')])]);

      const opened = reduceShowcaseActivation(state, { type: 'opened', item: item('playing') }, feedOnly(1));

      expect(opened.activeIds).toBe(state.activeIds);
      expect(opened.openedId).toBe('playing');
    });

    it('gives the slot to a tile too far off the edge to have been a candidate', () => {
      const opened = run([sawVideos([item('playing')]), { type: 'opened', item: item('cut-off') }]);

      expect(opened.activeIds).toEqual(['cut-off']);
      // A report that still leaves it out does not take the slot away.
      expect(run([sawVideos([item('playing'), item('another')])], opened).activeIds).toEqual(['cut-off']);
    });

    it('keeps the slot through an election under the reel, whatever the tile\'s place', () => {
      // iPhone simulator, 2026-12-09: the list reported a scroll's end as the
      // reel's zoom landed, a second after the open, and the election it ran
      // gave the slot back to the clip in full view.
      const placementOf = (placed: ShowcaseFeedItem) => (
        placed.id === 'tapped' ? { visible: 0.47, offCentre: 0.5 } : { visible: 1, offCentre: 0.03 }
      );
      const reduce = (state: ShowcaseActivationState, event: ShowcaseActivationEvent) => (
        reduceShowcaseActivation(state, event, feedOnly(1), undefined, placementOf)
      );
      let state = reduce(INITIAL_SHOWCASE_ACTIVATION_STATE, sawVideos([item('tapped'), item('whole')]));
      expect(state.activeIds).toEqual(['whole']);

      state = reduce(state, { type: 'opened', item: item('tapped') });
      state = reduce(state, { type: 'momentumEnd' });

      expect(state.activeIds).toEqual(['tapped']);
    });

    it('goes back to the usual rule once the reader moves the feed', () => {
      const placementOf = (placed: ShowcaseFeedItem) => (
        placed.id === 'tapped' ? { visible: 0.47, offCentre: 0.5 } : { visible: 1, offCentre: 0.03 }
      );
      const reduce = (state: ShowcaseActivationState, event: ShowcaseActivationEvent) => (
        reduceShowcaseActivation(state, event, feedOnly(1), undefined, placementOf)
      );
      let state = reduce(INITIAL_SHOWCASE_ACTIVATION_STATE, sawVideos([item('tapped'), item('whole')]));
      state = reduce(state, { type: 'opened', item: item('tapped') });

      state = reduce(state, { type: 'dragBegin' });
      expect(state.openedId).toBeNull();
      // Still playing while the feed moves, as any clip is.
      expect(state.activeIds).toEqual(['tapped']);

      state = reduce(state, { type: 'dragEnd', velocityY: 0 });
      expect(state.activeIds).toEqual(['whole']);
    });

    it('lets the slot go once the opened tile has left the screen with no drag', () => {
      // The tab pressed again, or the status bar tapped: the list goes to the
      // top with no drag, and the tile opened further down kept the slot
      // there, off screen, with no clip playing at the top.
      let onScreen: boolean | null = true;
      const reduce = (state: ShowcaseActivationState, event: ShowcaseActivationEvent) => (
        reduceShowcaseActivation(state, event, feedOnly(1), undefined, undefined, () => onScreen)
      );
      let state = reduce(INITIAL_SHOWCASE_ACTIVATION_STATE, sawVideos([item('playing'), item('tapped')]));
      state = reduce(state, { type: 'opened', item: item('tapped') });

      // On screen, or under a screen that cannot say: the tile keeps its slot.
      expect(reduce(state, sawVideos([item('top')])).activeIds).toEqual(['tapped']);
      onScreen = null;
      expect(reduce(state, sawVideos([item('top')])).activeIds).toEqual(['tapped']);

      onScreen = false;
      state = reduce(state, sawVideos([item('top')]));
      expect(state.openedId).toBeNull();
      expect(state.activeIds).toEqual(['top']);
    });

    it('lets go of a tile off screen only at an election, which hands the slot on', () => {
      const openedOnScreen = vi.fn((_id: string) => false as boolean | null);
      const reduce = (state: ShowcaseActivationState, event: ShowcaseActivationEvent) => (
        reduceShowcaseActivation(state, event, feedOnly(1), undefined, undefined, openedOnScreen)
      );
      let state = reduce(INITIAL_SHOWCASE_ACTIVATION_STATE, sawVideos([item('playing'), item('tapped')]));
      // No tile is held: nothing to ask.
      state = reduce(state, { type: 'momentumEnd' });
      expect(openedOnScreen).not.toHaveBeenCalled();

      openedOnScreen.mockReturnValue(true);
      state = reduce(state, { type: 'opened', item: item('tapped') });
      expect(openedOnScreen).toHaveBeenLastCalledWith('tapped');

      // A change of policy and the start of a coast elect nothing: a hold let
      // go there would leave the slot with a tile nobody can see.
      openedOnScreen.mockReturnValue(false);
      state = reduce(state, { type: 'policyChanged', electOnlyAtRest: true, preparedLimit: 0 });
      state = reduce(state, { type: 'momentumBegin' });
      state = reduce(state, sawVideos([item('top')]));
      expect(state.openedId).toBe('tapped');
      expect(state.activeIds).toEqual(['tapped']);

      state = reduce(state, { type: 'momentumEnd' });
      expect(state.openedId).toBeNull();
      expect(state.activeIds).toEqual(['top']);
    });

    it('lets the slot go when the opened post has left the feed', () => {
      const opened = run([sawVideos([item('playing')]), { type: 'opened', item: item('hidden-from-the-reel') }]);

      const state = reduceShowcaseActivation(opened, { type: 'openedGone' }, feedOnly(1));

      expect(state.openedId).toBeNull();
      expect(state.activeIds).toEqual(['playing']);
      // And says nothing where no post is held open.
      expect(reduceShowcaseActivation(state, { type: 'openedGone' }, feedOnly(1))).toBe(state);
    });

    it('takes a slot of its own surface only', () => {
      const shelfCard = item('home-shelf:clip');
      const allowance = { feed: 1, shelf: 1 };
      const state = reduceShowcaseActivation(
        INITIAL_SHOWCASE_ACTIVATION_STATE,
        sawVideos([shelfCard, item('feed-playing'), item('feed-tapped')]),
        allowance,
      );
      expect(state.activeIds).toEqual(['home-shelf:clip', 'feed-playing']);

      const opened = reduceShowcaseActivation(state, { type: 'opened', item: item('feed-tapped') }, allowance);

      expect(opened.activeIds).toEqual(['home-shelf:clip', 'feed-tapped']);
    });

    it('leaves the others playing where the opened tile\'s surface has no allowance', () => {
      const state = run([sawVideos([item('playing')])]);

      const opened = reduceShowcaseActivation(state, { type: 'opened', item: item('home-shelf:clip') }, feedOnly(1));

      expect(opened.activeIds).toBe(state.activeIds);
    });
  });

  describe('a screen that can say how each tile sits', () => {
    const places = (table: Record<string, { visible: number; offCentre: number }>) => (
      (placed: ShowcaseFeedItem) => table[placed.id] ?? null
    );

    it('moves the slot, once the feed rests, off a clip an edge has cut to one in full view', () => {
      const placementOf = places({ top: { visible: 0.6, offCentre: 0.45 }, middle: { visible: 1, offCentre: 0.05 } });
      const events: ShowcaseActivationEvent[] = [
        sawVideos([item('top')]),
        { type: 'dragBegin' },
        sawVideos([item('top'), item('middle')]),
        { type: 'dragEnd', velocityY: 0 },
      ];

      const state = events.reduce(
        (current, event) => reduceShowcaseActivation(current, event, feedOnly(1), undefined, placementOf),
        INITIAL_SHOWCASE_ACTIVATION_STATE,
      );

      expect(state.activeIds).toEqual(['middle']);
    });

    it('measures at the election, not at the report it buffered while the feed moved', () => {
      const measured: string[] = [];
      const placementOf = (placed: ShowcaseFeedItem) => {
        measured.push(placed.id);
        return null;
      };
      const reduce = (state: ShowcaseActivationState, event: ShowcaseActivationEvent) => (
        reduceShowcaseActivation(state, event, feedOnly(1), undefined, placementOf)
      );

      let state = reduce(INITIAL_SHOWCASE_ACTIVATION_STATE, { type: 'dragBegin' });
      state = reduce(state, sawVideos([item('a'), item('b')]));
      expect(measured).toEqual([]);

      reduce(state, { type: 'dragEnd', velocityY: 0 });
      expect(measured.sort()).toEqual(['a', 'b']);
    });
  });

  it('clears everything on reset', () => {
    const start = run([sawVideos([item('a')]), { type: 'dragBegin' }]);
    const state = reduceShowcaseActivation(start, { type: 'reset' }, feedOnly(1));

    expect(state).toEqual(INITIAL_SHOWCASE_ACTIVATION_STATE);
  });
});

describe('the autoplay policy in the election (D3)', () => {
  /** What a screen dispatches from `useAutoplayPolicy()`. */
  function policy(preference: 'wifi' | 'always' | 'never', network: 'wifi' | 'cellular' | 'unknown'): ShowcaseActivationEvent {
    const { electOnlyAtRest, preparedLimit } = resolveAutoplayPolicy(preference, network);
    return { type: 'policyChanged', electOnlyAtRest, preparedLimit };
  }

  const everyCardDrawn = () => true;
  const feed = [item('a'), item('b'), item('c'), item('d')];

  function step(state: ShowcaseActivationState, event: ShowcaseActivationEvent) {
    return reduceShowcaseActivation(state, event, feedOnly(1), everyCardDrawn);
  }

  it('starts at the feed as it was: handoffs in motion and two prepared neighbours', () => {
    expect(INITIAL_SHOWCASE_ACTIVATION_STATE.electOnlyAtRest).toBe(false);
    expect(INITIAL_SHOWCASE_ACTIVATION_STATE.preparedLimit).toBe(SHOWCASE_MAX_PREPARED_VIDEO_PREVIEWS);
    // Always, and Wi-Fi only off mobile data, change nothing.
    for (const event of [policy('always', 'cellular'), policy('wifi', 'wifi'), policy('wifi', 'unknown')]) {
      expect(reduceShowcaseActivation(INITIAL_SHOWCASE_ACTIVATION_STATE, event, feedOnly(1))).toBe(INITIAL_SHOWCASE_ACTIVATION_STATE);
    }
  });

  it('on mobile data under Wi-Fi only, elects only once the feed rests, even a drawn card', () => {
    const playing = [sawVideos([item('a')]), policy('wifi', 'cellular'), { type: 'dragBegin' } as const]
      .reduce(step, INITIAL_SHOWCASE_ACTIVATION_STATE);
    expect(playing.activeIds).toEqual(['a']);

    // On Wi-Fi this report hands the slot to 'b' at once; here it only stages it.
    const passing = step(playing, sawVideos([item('b')]));
    expect(passing.activeIds).toEqual(['a']);
    expect(step(passing, { type: 'dragEnd', velocityY: 2.4 }).activeIds).toEqual(['a']);

    const rested = [{ type: 'dragEnd', velocityY: 2.4 } as const, { type: 'momentumBegin' } as const, { type: 'momentumEnd' } as const]
      .reduce(step, passing);
    expect(rested.activeIds).toEqual(['b']);
  });

  it('hands over in motion again once the phone is back on Wi-Fi', () => {
    const moving = [sawVideos([item('a')]), policy('wifi', 'cellular'), { type: 'dragBegin' } as const, policy('wifi', 'wifi')]
      .reduce(step, INITIAL_SHOWCASE_ACTIVATION_STATE);
    expect(step(moving, sawVideos([item('b')])).activeIds).toEqual(['b']);
  });

  it('on mobile data under Wi-Fi only, prepares nothing: no neighbour, and not the card being reached', () => {
    const resting = [policy('wifi', 'cellular'), sawVideos([item('b')])].reduce(step, INITIAL_SHOWCASE_ACTIVATION_STATE);
    expect(resting.activeIds).toEqual(['b']);
    expect(resting.preparedLimit).toBe(0);
    expect(selectPreparedActivationIds(resting, feed, { viewableIds: ['b'], anchorIds: ['b'], activeIds: ['b'] })).toEqual([]);
    expect(selectPreparedActivationIds(resting, feed, { viewableIds: ['c'], anchorIds: ['c'], activeIds: ['b'] })).toEqual([]);

    // The same feed on Wi-Fi keeps the neighbour on either side ready, as before.
    const onWifi = step(resting, policy('wifi', 'wifi'));
    expect(selectPreparedActivationIds(onWifi, feed, { viewableIds: ['b'], anchorIds: ['b'], activeIds: ['b'] })).toEqual(['c', 'a']);
  });

  it('prepares nothing and waits for rest under Never as well, where every tile shows its poster', () => {
    const state = step(INITIAL_SHOWCASE_ACTIVATION_STATE, policy('never', 'wifi'));
    expect(state).toMatchObject({ electOnlyAtRest: true, preparedLimit: 0 });
  });

  it('changes nobody\'s slot when the policy changes, and keeps the state for the same policy', () => {
    const playing = [sawVideos([item('a')]), { type: 'dragBegin' } as const].reduce(step, INITIAL_SHOWCASE_ACTIVATION_STATE);
    const saving = step(playing, policy('wifi', 'cellular'));
    expect(saving.activeIds).toBe(playing.activeIds);
    expect(saving.scroll).toBe('dragging');
    expect(step(saving, policy('wifi', 'cellular'))).toBe(saving);
  });

  it('keeps the policy through a reset, which clears only the list', () => {
    const saving = [sawVideos([item('a')]), policy('wifi', 'cellular')].reduce(step, INITIAL_SHOWCASE_ACTIVATION_STATE);
    const reset = step(saving, { type: 'reset' });
    expect(reset).toEqual({ ...INITIAL_SHOWCASE_ACTIVATION_STATE, electOnlyAtRest: true, preparedLimit: 0 });
  });
});

describe('getVisibleCardItems', () => {
  it('keeps only viewable tokens that carry a card', () => {
    const a = item('a');
    const b = item('b');
    const items = getVisibleCardItems([
      { isViewable: true, item: { item: a } },
      { isViewable: false, item: { item: b } },
      { isViewable: true, item: undefined },
    ] as never);

    expect(items).toEqual([a]);
  });
});

describe('sameStringList', () => {
  it('compares length and order', () => {
    expect(sameStringList(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameStringList(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(sameStringList(['a'], ['a', 'b'])).toBe(false);
  });
});
