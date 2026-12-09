import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createFeedVideoActivationStore,
  type FeedVideoActivationSnapshot,
} from '../lib/feed-video-activation';
import { createHomeFeedPlaybackController } from '../lib/home-feed-playback';
import { homeShelfPlaybackId } from '../lib/home-shelf-view-model';
import {
  FEED_PREPARED_WINDOW_STEP_MS,
  HOME_MAX_LIVE_VIDEO_PLAYERS,
  HOME_SHELF_MAX_ACTIVE_VIDEO_PREVIEWS,
  PLAYER_RELEASE_GRACE_MS,
  SHOWCASE_MAX_ACTIVE_VIDEO_PREVIEWS,
  SHOWCASE_MAX_PREPARED_VIDEO_PREVIEWS,
  videoPlaybackSurfaceOf,
} from '../lib/media-performance';
import type { ShowcaseFeedItem } from '../lib/types';

/**
 * The policies Home sends, as `resolveAutoplayPolicy` answers them. Written
 * out rather than imported, because that module reads the network through
 * React Native: `autoplay-preference.test.tsx` is where the table itself is
 * held, and this file is about what the controller does with it.
 */
const POLICIES = {
  wifi: {
    electOnlyAtRest: false,
    preparedLimit: SHOWCASE_MAX_PREPARED_VIDEO_PREVIEWS,
    shelfActiveLimit: HOME_SHELF_MAX_ACTIVE_VIDEO_PREVIEWS,
  },
  cellular: { electOnlyAtRest: true, preparedLimit: 0, shelfActiveLimit: 1 },
  off: { electOnlyAtRest: true, preparedLimit: 0, shelfActiveLimit: 0 },
} as const;

/**
 * Home's two surfaces against one decoder budget.
 *
 * The shelf and the feed play at the same time, each on an allowance of its
 * own, and the whole screen is held to `HOME_MAX_LIVE_VIDEO_PLAYERS` players —
 * the limit the Pixel emulator found by refusing a fifth. The arithmetic lives
 * in three places (the allowance, the prepared cap, the window's room check),
 * so the point of this file is that no combination of the three can ask a
 * device for more players than it has decoders.
 */

const video = (id: string): ShowcaseFeedItem => ({
  id,
  mediaUrl: `https://example.com/${id}`,
  category: 'video',
  mediaKind: 'video',
  // What a feed plays in the card: a card the server left a poster is not given the slot for being opened.
  mediaItems: [{ id: `${id}:cover`, url: `https://example.com/${id}`, mediaKind: 'video', feedStreamUrl: `https://example.com/${id}-feed` }],
}) as unknown as ShowcaseFeedItem;

/** A shelf card, under the id the shelf plays it by. */
const shelfCard = (postId: string) => ({
  ...video(postId),
  id: homeShelfPlaybackId({ post: { id: postId } } as never),
});

const live = (snapshot: FeedVideoActivationSnapshot) =>
  new Set([...snapshot.activeIds, ...snapshot.preparedIds]);

/** The ids that gained a player between two published states: one commit's worth of building. */
const built = (before: FeedVideoActivationSnapshot, after: FeedVideoActivationSnapshot) =>
  [...live(after)].filter((id) => !live(before).has(id));

/** The ids that lost one. Each holds its decoder through `PLAYER_RELEASE_GRACE_MS`. */
const dropped = (before: FeedVideoActivationSnapshot, after: FeedVideoActivationSnapshot) =>
  [...live(before)].filter((id) => !live(after).has(id));

/**
 * What the device holds at a commit: everything live after it, plus everything
 * it just dropped, which is still holding a decoder while its grace runs out.
 */
const decodersAt = (before: FeedVideoActivationSnapshot, after: FeedVideoActivationSnapshot) =>
  live(after).size + dropped(before, after).length;

/**
 * The most decoders a device holds at any moment of a run. A player opens at
 * the publish that first wants its id and closes `PLAYER_RELEASE_GRACE_MS`
 * after the publish that stops wanting it; an id wanted again inside that grace
 * is a second player, since the tile that lost it has gone. Counting what one
 * commit drops (`decodersAt`) cannot see two commits a frame apart whose graces
 * overlap, which is exactly how five were reached with three live.
 */
function peakDecoders(publishes: FeedVideoActivationSnapshot[], publishedAt: number[]) {
  const closing: number[] = [];
  let previous = new Set<string>();
  let peak = 0;
  publishes.forEach((snapshot, index) => {
    const now = publishedAt[index];
    const current = live(snapshot);
    for (const id of previous) if (!current.has(id)) closing.push(now + PLAYER_RELEASE_GRACE_MS);
    const open = current.size + closing.filter((until) => until > now).length;
    peak = Math.max(peak, open);
    previous = current;
  });
  return peak;
}

const onSurface = (ids: string[], surface: 'feed' | 'shelf') =>
  ids.filter((id) => videoPlaybackSurfaceOf(id) === surface);

const feed = ['a', 'b', 'c', 'd'].map(video);
const shelf = ['post-1', 'post-3'].map(shelfCard);

function setup(policy: keyof typeof POLICIES = 'wifi') {
  vi.useFakeTimers();
  const store = createFeedVideoActivationStore();
  // Every state the store announced, so the ceiling is checked at each step of
  // the window as well as where it comes to rest.
  const publishes: FeedVideoActivationSnapshot[] = [];
  // When each one landed, on the fake clock: the grace is a matter of time.
  const publishedAt: number[] = [];
  const publish = store.publish;
  store.publish = (next) => {
    publish(next);
    publishes.push(store.snapshot());
    publishedAt.push(Date.now());
  };
  const controller = createHomeFeedPlaybackController(store);
  const disconnect = controller.connect();
  controller.dispatch({ type: 'policyChanged', ...POLICIES[policy] });
  // Every card drawn, as tiles report once their players are up: without it a
  // handoff in motion waits, which is a different rule from this one.
  const ready = (ids: string[]) => ids.forEach((id) => store.setReady(id, true));
  const settle = () => vi.advanceTimersByTime(FEED_PREPARED_WINDOW_STEP_MS * 8);
  return { store, controller, disconnect, publishes, publishedAt, ready, settle };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Home's playback budget", () => {
  it('gives an opened feed card the feed\'s slot and leaves the shelf\'s clips playing', () => {
    const lab = setup();
    lab.controller.dispatch({ type: 'itemsChanged', items: [...shelf, ...feed] });
    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [...shelf, feed[0], feed[1]] });
    lab.ready([...shelf.map((card) => card.id), 'a']);
    lab.settle();
    expect(onSurface(lab.store.snapshot().activeIds, 'feed')).toEqual(['a']);

    // Home loses the focus to the reel of the second card.
    lab.controller.dispatch({ type: 'stop' });
    lab.controller.dispatch({ type: 'opened', item: feed[1] });
    lab.settle();

    const snapshot = lab.store.snapshot();
    expect(onSurface(snapshot.activeIds, 'feed')).toEqual(['b']);
    expect(onSurface(snapshot.activeIds, 'shelf')).toHaveLength(HOME_SHELF_MAX_ACTIVE_VIDEO_PREVIEWS);
    expect(Math.max(...lab.publishes.map((state) => live(state).size))).toBeLessThanOrEqual(HOME_MAX_LIVE_VIDEO_PLAYERS);
    expect(peakDecoders(lab.publishes, lab.publishedAt)).toBeLessThanOrEqual(HOME_MAX_LIVE_VIDEO_PLAYERS + 1);
    lab.disconnect();
  });

  it('plays the shelf and the feed together, and prepares with what is left', () => {
    const lab = setup();
    lab.controller.dispatch({ type: 'itemsChanged', items: [...shelf, ...feed] });
    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [...shelf, feed[0]] });
    lab.ready([...shelf.map((card) => card.id), 'a']);
    lab.settle();

    const snapshot = lab.store.snapshot();
    // Both shelf clips and the feed's card: the thing the owner asked for.
    expect(onSurface(snapshot.activeIds, 'shelf')).toHaveLength(HOME_SHELF_MAX_ACTIVE_VIDEO_PREVIEWS);
    expect(onSurface(snapshot.activeIds, 'feed')).toEqual(['a']);
    // Three playing is the whole ceiling, so there is nothing to prepare into.
    expect(snapshot.preparedIds).toEqual([]);
    expect(live(snapshot).size).toBe(HOME_MAX_LIVE_VIDEO_PLAYERS);
    lab.disconnect();
  });

  it('gives the read-ahead back as the shelf gives up its slots', () => {
    const lab = setup();
    lab.controller.dispatch({ type: 'itemsChanged', items: [...shelf, ...feed] });

    // One shelf clip in view beside the feed's card: two playing, one prepared.
    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [shelf[0], feed[0]] });
    lab.ready([shelf[0].id, 'a']);
    lab.settle();
    expect(lab.store.snapshot().activeIds).toHaveLength(2);
    expect(lab.store.snapshot().preparedIds).toEqual(['b']);

    // The shelf has scrolled away: the feed is alone and prepares as it always did.
    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [feed[0]] });
    lab.settle();
    expect(lab.store.snapshot().activeIds).toEqual(['a']);
    expect(lab.store.snapshot().preparedIds).toHaveLength(SHOWCASE_MAX_PREPARED_VIDEO_PREVIEWS);
    expect(live(lab.store.snapshot()).size).toBe(HOME_MAX_LIVE_VIDEO_PLAYERS);
    lab.disconnect();
  });

  it('plays one shelf clip and loads nothing ahead on mobile data under Wi-Fi only', () => {
    const lab = setup('cellular');
    lab.controller.dispatch({ type: 'itemsChanged', items: [...shelf, ...feed] });
    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [...shelf, feed[0]] });
    lab.ready([...shelf.map((card) => card.id), 'a']);
    lab.settle();

    const snapshot = lab.store.snapshot();
    expect(onSurface(snapshot.activeIds, 'shelf')).toEqual([shelf[0].id]);
    expect(onSurface(snapshot.activeIds, 'feed')).toEqual(['a']);
    expect(snapshot.preparedIds).toEqual([]);
    lab.disconnect();
  });

  it('gives the shelf no slot and prepares nothing with previews off', () => {
    const lab = setup('off');
    lab.controller.dispatch({ type: 'itemsChanged', items: [...shelf, ...feed] });
    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [...shelf, feed[0]] });
    lab.settle();

    // The feed keeps its one slot — a tile with previews off draws its poster
    // whatever the election says (`usePreviewPlaybackAllowed`) — but the shelf
    // asks for no player of its own, so nothing is created for the row.
    expect(onSurface(lab.store.snapshot().activeIds, 'shelf')).toEqual([]);
    expect(lab.store.snapshot().preparedIds).toEqual([]);
    lab.disconnect();
  });

  it('never asks a device for more players than it has decoders', () => {
    // Every walk a reader can take across the two surfaces, including the ones
    // the window passes through on its way: the ceiling holds at each publish.
    const walks: ShowcaseFeedItem[][] = [
      [...shelf, feed[0]],
      [shelf[0], feed[0]],
      [...shelf, feed[0], feed[1]],
      [feed[0]],
      [feed[1], feed[2]],
      [...shelf],
      [],
      [...shelf, feed[2]],
    ];

    for (const policy of ['wifi', 'cellular'] as const) {
      const lab = setup(policy);
      lab.controller.dispatch({ type: 'itemsChanged', items: [...shelf, ...feed] });
      for (const items of walks) {
        lab.controller.dispatch({ type: 'viewableItemsChanged', items });
        lab.ready(items.map((item) => item.id));
        lab.settle();
      }
      const states = [{ activeIds: [], preparedIds: [] }, ...lab.publishes];
      for (const [index, snapshot] of lab.publishes.entries()) {
        expect(live(snapshot).size).toBeLessThanOrEqual(HOME_MAX_LIVE_VIDEO_PLAYERS);
        expect(onSurface(snapshot.activeIds, 'feed').length)
          .toBeLessThanOrEqual(SHOWCASE_MAX_ACTIVE_VIDEO_PREVIEWS);
        expect(onSurface(snapshot.activeIds, 'shelf').length)
          .toBeLessThanOrEqual(HOME_SHELF_MAX_ACTIVE_VIDEO_PREVIEWS);
        // One player built per commit, because every player a commit builds is
        // built before any player the same commit drops has been released.
        expect(built(states[index], snapshot).length).toBeLessThanOrEqual(1);
        // And the count a device actually sees: the grace carries the dropped ones.
        expect(decodersAt(states[index], snapshot)).toBeLessThanOrEqual(HOME_MAX_LIVE_VIDEO_PLAYERS + 1);
      }
      lab.disconnect();
    }
  });

  it('keeps the player nearest the reader when a fling to the top takes the slots', () => {
    // The trace the review found: deep in the feed, then a fling back to the
    // top where both shelf clips and the feed's first card take the slots.
    const lab = setup();
    lab.controller.dispatch({ type: 'itemsChanged', items: [...shelf, ...feed] });
    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [feed[1]] });
    lab.ready(['b']);
    lab.settle();
    expect(lab.store.snapshot().activeIds).toEqual(['b']);
    expect(lab.store.snapshot().preparedIds.slice().sort()).toEqual(['a', 'c']);

    lab.publishes.length = 0;
    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [...shelf, feed[0]] });
    lab.ready([...shelf.map((card) => card.id), 'a']);
    lab.settle();

    // 'a' is one of the winners, so its drawn player is carried into the slot
    // rather than released and rebuilt — which is what keeping the prepared
    // set in the order the window happened to mount it used to do.
    expect(lab.store.snapshot().activeIds).toContain('a');
    const rebuilt = lab.publishes.filter((snapshot, index) =>
      built(index === 0 ? { activeIds: ['b'], preparedIds: ['c', 'a'] } : lab.publishes[index - 1], snapshot)
        .includes('a'));
    expect(rebuilt).toEqual([]);
    lab.disconnect();
  });

  it('never holds a fifth decoder, counting the players still in their release grace', () => {
    // The fling back to the top: deep in the feed with both neighbours ready,
    // then at rest where two shelf clips and the first feed card take the
    // slots. Two players are built and two dropped; a frame apart, the two
    // dropped ones are both still holding their decoders beside three live.
    const lab = setup();
    lab.controller.dispatch({ type: 'itemsChanged', items: [...shelf, ...feed] });
    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [feed[1]] });
    lab.ready(['b']);
    lab.settle();
    expect(lab.store.snapshot().preparedIds.slice().sort()).toEqual(['a', 'c']);

    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [...shelf, feed[0]] });
    // Tiles report drawn as soon as they can, which re-elects at once.
    lab.ready([...shelf.map((card) => card.id), 'a']);
    lab.settle();
    lab.ready([...shelf.map((card) => card.id), 'a']);
    lab.settle();

    expect(lab.store.snapshot().activeIds.slice().sort())
      .toEqual([...shelf.map((card) => card.id), 'a'].sort());
    expect(peakDecoders(lab.publishes, lab.publishedAt)).toBeLessThanOrEqual(HOME_MAX_LIVE_VIDEO_PLAYERS + 1);
    lab.disconnect();
  });

  it('holds that over every walk across the two surfaces', () => {
    const walks: ShowcaseFeedItem[][] = [
      [...shelf, feed[0]], [feed[1]], [...shelf, feed[0]], [feed[2], feed[3]], [...shelf],
      [shelf[0], feed[0]], [feed[3]], [...shelf, feed[1]], [], [feed[0]], [...shelf, feed[0]],
    ];
    for (const policy of ['wifi', 'cellular'] as const) {
      const lab = setup(policy);
      lab.controller.dispatch({ type: 'itemsChanged', items: [...shelf, ...feed] });
      for (const items of walks) {
        lab.controller.dispatch({ type: 'viewableItemsChanged', items });
        lab.ready(items.map((item) => item.id));
        lab.settle();
      }
      expect(peakDecoders(lab.publishes, lab.publishedAt)).toBeLessThanOrEqual(HOME_MAX_LIVE_VIDEO_PLAYERS + 1);
      lab.disconnect();
    }
  });

  it('readies the next feed video once a shelf that played two has gone', () => {
    // Both shelf clips and the first feed card were all playing, so the
    // ceiling left nothing to prepare. When the shelf scrolls away its two
    // players are spare, and one of them has to make way for the video the
    // reader is heading to — or that video starts cold however long they rest.
    const lab = setup();
    lab.controller.dispatch({ type: 'itemsChanged', items: [...shelf, ...feed] });
    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [...shelf, feed[0]] });
    lab.ready([...shelf.map((card) => card.id), 'a']);
    lab.settle();
    expect(lab.store.snapshot().activeIds).toHaveLength(3);

    lab.publishes.length = 0;
    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [feed[0]] });
    lab.settle();

    const rest = lab.store.snapshot();
    expect(rest.activeIds).toEqual(['a']);
    // The next video down, and the shelf card nearest the reader for a scroll back up.
    expect(rest.preparedIds.slice().sort()).toEqual(['b', shelf[1].id].sort());
    expect(live(rest).size).toBe(HOME_MAX_LIVE_VIDEO_PLAYERS);
    lab.disconnect();
  });

  it('does so even where the window had been built around that card before', () => {
    // On the first feed card with its neighbours ready, up to the top where
    // three play, and down again: what the window built the first time is
    // gone, so having been here before must not stop it building again. (The
    // card is held through the trip here, the other order its anchor can
    // arrive in; the walk above is the one that failed before the fix.)
    const lab = setup();
    lab.controller.dispatch({ type: 'itemsChanged', items: [...shelf, ...feed] });
    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [feed[0]] });
    lab.ready(['a']);
    lab.settle();
    expect(lab.store.snapshot().preparedIds).toContain('b');

    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [...shelf, feed[0]] });
    lab.ready(shelf.map((card) => card.id));
    lab.settle();
    expect(lab.store.snapshot().preparedIds).toEqual([]);

    lab.controller.dispatch({ type: 'viewableItemsChanged', items: [feed[0]] });
    lab.settle();
    expect(lab.store.snapshot().activeIds).toEqual(['a']);
    expect(lab.store.snapshot().preparedIds).toContain('b');
    lab.disconnect();
  });

  it('holds the ceiling to what one handoff beyond it costs a device', () => {
    // The release grace keeps the outgoing player alive for a moment past the
    // ceiling, so the count a device actually sees is one more than this. The
    // Pixel emulator refused a fifth, which is where the four comes from.
    expect(HOME_MAX_LIVE_VIDEO_PLAYERS + 1).toBe(4);
    // And the two budgets together cannot exceed it on their own.
    expect(SHOWCASE_MAX_ACTIVE_VIDEO_PREVIEWS + HOME_SHELF_MAX_ACTIVE_VIDEO_PREVIEWS)
      .toBeLessThanOrEqual(HOME_MAX_LIVE_VIDEO_PLAYERS);
  });
});
