import type { FeedVideoActivationSnapshot, FeedVideoActivationStore } from './feed-video-activation';
import {
  FEED_DECELERATION_PER_MS,
  FEED_FAST_COAST_PT_PER_MS,
  FEED_PREPARED_WINDOW_STEP_MS,
  HOME_MAX_LIVE_VIDEO_PLAYERS,
  PLAYER_RELEASE_GRACE_MS,
  SHOWCASE_PLAYBACK_ALLOWANCE,
  type VideoPlaybackAllowance,
} from './media-performance';
import {
  isShowcaseVideoPreviewCandidate,
  selectActiveShowcaseVideoIds,
} from './showcase-display';
import {
  INITIAL_SHOWCASE_ACTIVATION_STATE,
  reduceShowcaseActivation,
  sameStringList,
  selectPreparedActivationIds,
  SHOWCASE_SETTLE_CONFIRM_MS,
  type ShowcaseActivationEvent,
  type ShowcaseOpenedOnScreen,
} from './showcase-feed-activation';
import type { ShowcaseFeedItem } from './types';

export type HomeFeedPlaybackEvent =
  | ShowcaseActivationEvent
  /** The screen blurred or the app left the foreground: native scroll end events may never arrive. */
  | { type: 'stop' }
  /** The feed's items in card order, for choosing the prepared neighbours. */
  | { type: 'itemsChanged'; items: ShowcaseFeedItem[] };

/**
 * How many videos away from the cards the reader is on a prepared player may be
 * and still be kept when it is not in the window's target. Two covers both
 * neighbours of either card of a pair the reader rocks between.
 */
const KEPT_VIDEO_GAP = 2;

/** Distance in videos (image and text posts do not count) from `id` to the nearest of `rangeIds`. */
function videoGap(items: ShowcaseFeedItem[], id: string, rangeIds: string[]) {
  const videos = items.filter(isShowcaseVideoPreviewCandidate).map((item) => item.id);
  const position = videos.indexOf(id);
  const range = rangeIds.map((rangeId) => videos.indexOf(rangeId)).filter((index) => index !== -1);
  if (position === -1 || !range.length) return Number.POSITIVE_INFINITY;
  return Math.min(...range.map((index) => Math.abs(index - position)));
}

/**
 * How long, from a release at `releaseVelocity` points per millisecond, the
 * feed keeps coasting faster than `FEED_FAST_COAST_PT_PER_MS`: the speed decays
 * by `FEED_DECELERATION_PER_MS` each millisecond, so it crosses the threshold
 * after log(threshold / speed) / log(rate) ms. Zero for a slow or unknown release.
 */
export function fastCoastHoldMs(releaseVelocity: number | undefined) {
  const speed = Math.abs(releaseVelocity ?? 0);
  if (!(speed > FEED_FAST_COAST_PT_PER_MS)) return 0;
  return Math.log(FEED_FAST_COAST_PT_PER_MS / speed) / Math.log(FEED_DECELERATION_PER_MS);
}

/**
 * Decides what the Home feed plays and prepares, and when each change lands.
 *
 * Two rules keep a video's start out of the scroll's frames:
 *
 * - An election in motion is only ever a resume. While the feed moves, a card
 *   may take the slot only if its tile reports a drawn player (the store's
 *   readiness), so flipping it to `active` calls `play()` on a picture already
 *   on screen. A qualified card without one waits for its player to draw, or
 *   for the feed to rest, whichever comes first.
 * - The prepared window moves one step at a time, `FEED_PREPARED_WINDOW_STEP_MS`
 *   apart, starting after the election has been published. Mounting a prepared
 *   player and unmounting a released one are the native view changes that cost
 *   a frame, so none of them shares a commit with the election or with each
 *   other. Releases go before mounts, so live players never exceed the
 *   decoder ceiling (`HOME_MAX_LIVE_VIDEO_PLAYERS`, playing and prepared
 *   together, with the autoplay policy's prepared limit inside it: two on
 *   Wi-Fi, 0 on mobile data under "Wi-Fi only"), plus one waiting out its
 *   release grace.
 *
 * Home elects for two surfaces at once: the "Make this" shelf's clips and the
 * feed's card each spend an allowance of their own (`VideoPlaybackAllowance`),
 * so neither silences the other, and what they play comes off the prepared
 * window's share of the ceiling.
 *
 * A card whose post the reader opened takes its surface's slot as Home loses
 * the focus to the reel (`opened`, lib/showcase-feed-activation.ts) and keeps
 * it until the reader drags the feed, or the card has left the screen with no
 * drag (the screen says so through `connect`): the reel closes into that card,
 * which then carries on with the clip, where the card that had been playing
 * used to start over beside it.
 *
 * A handoff between two cards the window covers touches only the winner and
 * the video it takes over from: the outgoing video stays prepared until the
 * window moves, so that commit mounts and unmounts nothing. Two things an
 * election does beyond that, both for the ceiling (`publishElection`): a
 * winner with no player yet is built one per commit, the rest held a step
 * (`admissibleActiveIds`), and an outgoing player the ceiling has no room for
 * is released there, farthest from the reader first.
 *
 * The window only trades one near neighbour for another when the reader has
 * reached a card it was not built around. Scrolling up and down between two
 * cards flips which one plays, and each flip moved a three-player window by one
 * card: one player released and a new one created on the main thread, on every
 * reversal (measured on the iPhone, 2026-09-23). Now a rock between cards the
 * window already covers only flips play and pause; players two or more videos
 * away still go, the card the reader reached always gets its player, and a
 * spare slot is always filled.
 *
 * The window holds while a fling coasts fast (`fastCoastHoldMs`): the cards it
 * passes are gone before a player could draw, and creating one is main-thread
 * work plus synchronous media-server calls in the fling's frames. A finger on
 * the feed, the end of the coast, or its slowing past the threshold lets the
 * window move again, so a slow scroll prepares and starts videos as before.
 */
export function createHomeFeedPlaybackController(store: FeedVideoActivationStore) {
  let activation = INITIAL_SHOWCASE_ACTIVATION_STATE;
  // How many clips each of Home's surfaces may play. The shelf's share follows
  // the autoplay preference against the network, as the prepared limit does
  // (`policyChanged`), so Home starts on the feed's own allowance and the first
  // policy opens the shelf's share.
  let allowance: VideoPlaybackAllowance = SHOWCASE_PLAYBACK_ALLOWANCE;
  let items: ShowcaseFeedItem[] = [];
  // The last report that had any viewable card, and the videos that report
  // would elect at rest — the winner, or the qualified card whose player is
  // still drawing. Both survive the empty reports that arrive mid-scroll,
  // between two cards, so the window neither collapses on the way nor releases
  // the destination's player before the reader arrives.
  let viewableIds: string[] = [];
  let anchorIds: string[] = [];
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let stepTimer: ReturnType<typeof setTimeout> | null = null;
  // Until when (Date.now()) the window holds for a fast coast; 0 when it does not.
  let windowHoldUntil = 0;
  // The last two anchors the window was completed around, oldest first.
  let builtFor: string[] = [];
  // How the connected screen says whether the card opened is still on screen.
  let openedOnScreen: ShowcaseOpenedOnScreen | undefined;

  /**
   * Whether the decoder ceiling leaves the read-ahead whole beside `playing`
   * clips. One feed card playing does; the shelf's clips beside it do not, and
   * a window the ceiling has cut short has not been built around anything: its
   * anchors' neighbours are the players it could not hold. So such a window
   * records no anchors and forgets the ones it had. Without that, the first
   * feed card counted as built while two shelf clips played beside it and the
   * window held nothing, and once the shelf had gone the window kept both
   * spare shelf players rather than trade one for the next feed video, which
   * then started cold however long the reader rested (it was prepared on main).
   */
  const readAheadWhole = (playing: number) =>
    HOME_MAX_LIVE_VIDEO_PLAYERS - playing >= activation.preparedLimit;

  // When each player this controller has dropped is out of its release grace
  // (Date.now()). A dropped player is paused, not gone: it holds its decoder
  // until its tile releases it, `PLAYER_RELEASE_GRACE_MS` after the commit that
  // unmounts its layer — which lands some time after the publish, and latest
  // exactly when the feed is flinging and frames are being missed. The two
  // ways to be wrong are not alike: counted gone too early is a fifth decoder,
  // counted too late is a clip that starts a tenth of a second later. So the
  // grace is doubled here rather than trimmed to one step of headroom.
  const RELEASE_HOLD_MS = PLAYER_RELEASE_GRACE_MS * 2;
  let releasing: number[] = [];

  function stillReleasing() {
    const now = Date.now();
    if (releasing.length) releasing = releasing.filter((until) => until > now);
    return releasing.length;
  }

  /** Publishes to the store and notes every player the change drops. */
  function publish(next: Partial<FeedVideoActivationSnapshot>) {
    const before = store.snapshot();
    store.publish(next);
    const after = store.snapshot();
    const kept = new Set([...after.activeIds, ...after.preparedIds]);
    const until = Date.now() + RELEASE_HOLD_MS;
    for (const id of new Set([...before.activeIds, ...before.preparedIds])) {
      if (!kept.has(id)) releasing.push(until);
    }
  }

  /**
   * Whether a change that builds a player may land now: with `live` players
   * wanted after it and `dropping` more leaving in the same commit, the device
   * must hold four at most, counting the ones still in their grace. The ceiling
   * bounds what is wanted; this bounds what exists. Without it two commits a
   * frame apart, each building one player and dropping one, kept three live
   * beside two still releasing: five decoders, which the Pixel refuses.
   * Whatever is turned away is tried again a step later, and the grace is
   * short, so the wait is a tenth of a second at most.
   */
  function mayBuild(live: number, dropping: number) {
    return live + dropping + stillReleasing() <= HOME_MAX_LIVE_VIDEO_PLAYERS + 1;
  }

  /**
   * The prepared players an election keeps beside `activeIds`: the outgoing
   * winners and what was prepared already, nearest the reader first, as many
   * as the ceiling has room for.
   */
  function keptPrepared(published: FeedVideoActivationSnapshot, activeIds: string[]) {
    const outgoing = published.activeIds.filter((id) => !activeIds.includes(id));
    const range = anchorIds.length ? anchorIds : viewableIds;
    const kept = [...new Set([...published.preparedIds, ...outgoing])]
      .filter((id) => !activeIds.includes(id));
    // Each distance walks the whole feed, and this is the election's own
    // commit: measured once per player, not once per comparison of the sort.
    const gaps = new Map(kept.map((id) => [id, videoGap(items, id, range)]));
    return kept
      .sort((left, right) => gaps.get(left)! - gaps.get(right)!)
      .slice(0, Math.max(0, HOME_MAX_LIVE_VIDEO_PLAYERS - activeIds.length));
  }

  const readyWhileMoving = (item: ShowcaseFeedItem) => store.isReady(item.id);

  /** One step of the election. `ready` is left out where the feed counts as at rest whatever it was doing. */
  const reduce = (event: ShowcaseActivationEvent, ready?: typeof readyWhileMoving) =>
    reduceShowcaseActivation(activation, event, allowance, ready, undefined, openedOnScreen);

  function clearSettleTimer() {
    if (settleTimer !== null) clearTimeout(settleTimer);
    settleTimer = null;
  }

  function clearStepTimer() {
    if (stepTimer !== null) clearTimeout(stepTimer);
    stepTimer = null;
  }

  function reelect() {
    activation = reduce({ type: 'viewableItemsChanged', items: activation.candidates }, readyWhileMoving);
    publishElection();
  }

  function dispatch(event: HomeFeedPlaybackEvent) {
    if (event.type === 'itemsChanged') {
      items = event.items;
      // The post a card opened has left the feed (hidden or blocked from its
      // reel, or a refresh brought other posts): the slot it kept is free.
      const { openedId } = activation;
      if (openedId !== null && !items.some((item) => item.id === openedId)) {
        activation = reduce({ type: 'openedGone' }, readyWhileMoving);
        publishElection();
        return;
      }
      scheduleWindowStep();
      return;
    }

    const previousPhase = activation.scroll;
    // The shelf's share of the election is held here, beside the reducer's half
    // of the same policy (both follow whether the feed may load ahead). A
    // policy change does not re-elect on its own — a feed in motion keeps its
    // winner to rest — but a share that has grown is a slot standing empty, and
    // nothing else would fill it until the next report, so it elects again.
    let allowanceChanged = false;
    if (event.type === 'policyChanged') {
      const shelf = Math.max(0, event.shelfActiveLimit ?? allowance.shelf);
      allowanceChanged = shelf !== allowance.shelf;
      if (allowanceChanged) allowance = { ...allowance, shelf };
    }
    if (event.type === 'dragEnd') {
      const hold = fastCoastHoldMs(event.velocityY);
      // Whole milliseconds, so the step waiting it out fires after it, not a step later.
      windowHoldUntil = hold > 0 ? Date.now() + Math.ceil(hold) : 0;
    } else if (windowHoldUntil !== 0 && (
      event.type === 'dragBegin' || event.type === 'momentumEnd' || event.type === 'settleTimeout'
      || event.type === 'stop' || event.type === 'reset'
    )) {
      // A finger stopped the coast, or it ended: the step waiting out the hold goes now.
      windowHoldUntil = 0;
      clearStepTimer();
    }
    if (event.type === 'stop') {
      // Focus or background interruption may omit the native end event, so
      // the feed counts as resting and settles on what it holds.
      activation = { ...activation, scroll: 'idle' };
      activation = reduce({ type: 'viewableItemsChanged', items: activation.candidates });
    } else {
      activation = reduce(event, readyWhileMoving);
    }

    if (activation.scroll !== 'settling') clearSettleTimer();
    else if (previousPhase !== 'settling') {
      clearSettleTimer();
      settleTimer = setTimeout(() => {
        settleTimer = null;
        dispatch({ type: 'settleTimeout' });
      }, SHOWCASE_SETTLE_CONFIRM_MS);
    }

    if (event.type === 'reset') {
      viewableIds = [];
      anchorIds = [];
      builtFor = [];
      clearStepTimer();
      publish({ activeIds: [], preparedIds: [] });
      return;
    }

    if (allowanceChanged) reelect();
    else publishElection();
  }

  function publishElection() {
    const candidateIds = activation.candidates.map((item) => item.id);
    if (candidateIds.length) {
      if (!sameStringList(candidateIds, viewableIds)) viewableIds = candidateIds;
      const anchors = selectActiveShowcaseVideoIds(activation.candidates, allowance, activation.activeIds, undefined, activation.openedId);
      if (!sameStringList(anchors, anchorIds)) anchorIds = anchors;
    }

    const published = store.snapshot();
    let activeIds = admissibleActiveIds(published);
    if (!readAheadWhole(activation.activeIds.length)) builtFor = [];
    if (!sameStringList(activeIds, published.activeIds)) {
      // The video losing the slot keeps its player until the window moves:
      // the reader may come straight back, and unmounting it here would put a
      // native view change in the election's own commit.
      //
      // Only while the ceiling has room for it, though. An election that hands
      // slots between the surfaces can leave several behind at once — a fling
      // back to the top puts two shelf clips and the feed's first card in the
      // slots, and everything the window had built around the card deep in the
      // feed is suddenly spare. What does not fit is released here rather than
      // a step later: a release costs a commit a view change, and a decoder the
      // device will not give costs a clip that never plays.
      //
      // What is kept is the nearest to the reader, not the first the window
      // happened to mount. Keeping insertion order threw away the player of the
      // card just scrolled off — the one the comment above says to keep — and
      // the window then spent two more steps releasing a distant player and
      // rebuilding the one just discarded.
      let preparedIds = keptPrepared(published, activeIds);
      // A winner with no player yet waits while too many are still releasing
      // (`mayBuild`); the winners that have one go ahead without it, and the
      // step below brings it back to try again.
      const before = new Set([...published.activeIds, ...published.preparedIds]);
      if (activeIds.some((id) => !before.has(id))) {
        const after = new Set([...activeIds, ...preparedIds]);
        const dropping = [...before].filter((id) => !after.has(id)).length;
        if (!mayBuild(after.size, dropping)) {
          activeIds = activeIds.filter((id) => before.has(id));
          preparedIds = keptPrepared(published, activeIds);
        }
      }
      if (!sameStringList(activeIds, published.activeIds)) publish({ activeIds, preparedIds });
    }
    scheduleWindowStep();
  }

  /**
   * The winners this commit may actually publish: everything that already has
   * a player, plus at most one that does not.
   *
   * A player is built while its tile renders, so every winner a publish adds at
   * once is built before any player this same commit drops is released — and a
   * released player holds its decoder through its grace. Two shelf clips taking
   * the slots as the feed's two prepared players go is four decoders asked for
   * where three were held, and five on the device: what the Pixel refuses.
   *
   * So the winners arrive one at a time, which is the rule the prepared window
   * already follows for the same reason (`FEED_PREPARED_WINDOW_STEP_MS`). The
   * rest are held back for a step, and the election itself is untouched: the
   * ones waiting are still the winners, and the next step publishes the next.
   * A tile drawing its player re-elects too (`connect`), so in practice the
   * second clip usually arrives on that rather than on the timer.
   */
  function admissibleActiveIds(published: FeedVideoActivationSnapshot): string[] {
    const live = new Set([...published.activeIds, ...published.preparedIds]);
    const newcomers = activation.activeIds.filter((id) => !live.has(id));
    if (newcomers.length <= 1) return activation.activeIds;
    return activation.activeIds.filter((id) => live.has(id) || id === newcomers[0]);
  }

  function scheduleWindowStep() {
    // A pending step recomputes the target when it fires, so one timer is enough.
    if (stepTimer !== null) return;
    stepTimer = setTimeout(() => {
      stepTimer = null;
      stepWindow();
    }, Math.max(FEED_PREPARED_WINDOW_STEP_MS, windowHoldUntil - Date.now()));
  }

  /** Moves the published prepared set one tile closer to where it should be. */
  function stepWindow() {
    if (Date.now() < windowHoldUntil) {
      scheduleWindowStep();
      return;
    }
    const published = store.snapshot();
    // A winner held back for this step goes now, before the window spends a
    // slot on a neighbour: it is already the election's, and preparing around
    // a set that is about to change only builds something to release again.
    if (!sameStringList(admissibleActiveIds(published), published.activeIds)) {
      publishElection();
      return;
    }
    // Past that check every winner is published, so what the store holds is
    // the election's whole answer and the ceiling below is taken off all of it.
    const { activeIds, preparedIds } = published;
    // The autoplay policy's limit: 0 on mobile data under "Wi-Fi only", so
    // nothing is prepared ahead and what is prepared is released.
    const target = selectPreparedActivationIds(activation, items, { viewableIds, anchorIds, activeIds });
    const range = anchorIds.length ? anchorIds : viewableIds;
    const gap = (id: string) => videoGap(items, id, range);
    const release = (id: string) => {
      publish({ preparedIds: preparedIds.filter((preparedId) => preparedId !== id) });
      scheduleWindowStep();
    };

    // Players the reader has left behind go first, always.
    const distant = preparedIds.find((id) => !target.includes(id) && (activation.preparedLimit === 0 || gap(id) > KEPT_VIDEO_GAP));
    if (distant !== undefined) {
      release(distant);
      return;
    }

    const missing = target.filter((id) => !preparedIds.includes(id));
    if (!missing.length) {
      if (readAheadWhole(activeIds.length)) {
        builtFor = [...builtFor.filter((id) => !anchorIds.includes(id)), ...anchorIds].slice(-2);
      }
      return;
    }
    // The decoder ceiling, not the prepared limit: what plays has already
    // taken its share, so a shelf playing two leaves no room to prepare into.
    const hasRoom = new Set([...activeIds, ...preparedIds]).size < HOME_MAX_LIVE_VIDEO_PLAYERS;
    const reached = missing.find((id) => anchorIds.includes(id));
    const movedOn = anchorIds.some((id) => !builtFor.includes(id));
    if (!hasRoom && reached === undefined && !movedOn) return;

    if (!hasRoom) {
      // Make room by releasing the player farthest from the reader.
      const spare = preparedIds
        .filter((id) => !target.includes(id))
        .sort((left, right) => gap(right) - gap(left))[0];
      if (spare !== undefined) release(spare);
      return;
    }
    // The window's own mounts wait out the grace too: two releases and a mount
    // a step apart are a new player beside two still releasing.
    if (mayBuild(new Set([...activeIds, ...preparedIds]).size + 1, 0)) {
      publish({ preparedIds: [...preparedIds, reached ?? missing[0]] });
    }
    scheduleWindowStep();
  }

  return {
    dispatch,
    /**
     * Whether the feed is being dragged, coasting, or has not yet confirmed its
     * rest. Other work on the screen that can wait (the header rail's turn)
     * asks this, so it lands between scrolls rather than in their frames.
     */
    isMoving() {
      return activation.scroll !== 'idle';
    },
    /**
     * Listens for tiles' readiness until the returned disconnect runs, which
     * also cancels pending timers. Shaped for an effect: a remount or a Fast
     * Refresh that disconnects and connects again leaves a working controller.
     *
     * `screen.openedOnScreen` is how the mounted screen says whether the card
     * the reader opened still has any part on screen: it reads the list, so it
     * is given here, from an effect, and forgotten with the connection.
     */
    connect(screen: { openedOnScreen?: ShowcaseOpenedOnScreen } = {}) {
      openedOnScreen = screen.openedOnScreen;
      // A neighbour's player drawing is what lets a card the reader has
      // reached start while the feed is still moving, so it re-runs the election.
      const unsubscribe = store.subscribeReady(() => reelect());
      return () => {
        unsubscribe();
        // Only its own: a screen that connects again has given the next one already.
        if (openedOnScreen === screen.openedOnScreen) openedOnScreen = undefined;
        clearSettleTimer();
        clearStepTimer();
      };
    },
  };
}
