import type { ViewToken } from '@shopify/flash-list';

import {
  HOME_MAX_LIVE_VIDEO_PLAYERS,
  SHOWCASE_MAX_PREPARED_VIDEO_PREVIEWS,
  SHOWCASE_PLAYBACK_ALLOWANCE,
  type VideoPlaybackAllowance,
} from '@/lib/media-performance';
import {
  isShowcaseVideoPreviewCandidate,
  selectActiveShowcaseVideoIds,
  selectPreparedShowcaseVideoIds,
  showcaseCoverStreamsInFeed,
} from '@/lib/showcase-display';
import type { VideoTilePlacement } from '@/lib/showcase-video-placement';
import type { ShowcaseFeedItem } from '@/lib/types';

/** How a screen that measures its tiles says where one sits; null for a tile it cannot measure. */
export type ShowcaseVideoPlacementOf = (item: ShowcaseFeedItem) => VideoTilePlacement | null;

/**
 * How a screen says whether the tile of the post the reader opened still has
 * any part on screen (`listCellOnScreen`, lib/showcase-video-placement.ts);
 * null where it cannot tell, which changes nothing.
 */
export type ShowcaseOpenedOnScreen = (itemId: string) => boolean | null;

/**
 * How long to wait after a drag ends before concluding that momentum will
 * never arrive. `onScrollEndDrag` reports a velocity, but a fling that the
 * platform never follows with `onMomentumScrollBegin` would otherwise leave
 * the feed stuck in `settling` and never elect anything.
 */
export const SHOWCASE_SETTLE_CONFIRM_MS = 120;

/**
 * A drag that releases at or below this speed has come to rest, so it can
 * elect immediately instead of paying the confirm delay. Deliberately small:
 * guessing "at rest" wrongly elects mid-fling, which is the flicker.
 */
export const SHOWCASE_DRAG_END_REST_VELOCITY = 0.1;

export type ShowcaseScrollPhase = 'idle' | 'dragging' | 'settling' | 'momentum';

export interface ShowcaseActivationState {
  scroll: ShowcaseScrollPhase;
  /** Latest viewability report, buffered while the feed is in motion. */
  candidates: ShowcaseFeedItem[];
  /** Committed winners. Reference-stable when an election changes nothing. */
  activeIds: string[];
  /**
   * Both set from the autoplay preference against the network
   * (`lib/autoplay-preference.ts`). True: a report taken in motion elects
   * nothing, even among drawn players.
   */
  electOnlyAtRest: boolean;
  /** How many neighbour players the feed may prepare: `selectPreparedActivationIds`. */
  preparedLimit: number;
  /**
   * The video whose post the reader opened from its tile (`opened`), until the
   * reader drags the feed again or the tile has left the screen. Offered its
   * slot first at every election meanwhile, and some run under the reel: the
   * list reports a scroll's end as the reel's zoom lands (iPhone simulator,
   * 2026-12-09).
   */
  openedId: string | null;
}

export type ShowcaseActivationEvent =
  | { type: 'dragBegin' }
  | { type: 'dragEnd'; velocityY?: number }
  | { type: 'momentumBegin' }
  | { type: 'momentumEnd' }
  | { type: 'settleTimeout' }
  | { type: 'viewableItemsChanged'; items: ShowcaseFeedItem[] }
  /**
   * The reader opened this post from its tile. Sent once the screen has lost
   * the focus to the reel, so the tile is given the slot without a player to
   * build under an opening reel (`components/feed-video-preview.tsx` streams
   * only on a focused screen).
   */
  | { type: 'opened'; item: ShowcaseFeedItem }
  /** The post opened has left the feed (hidden or blocked from its reel): its tile holds nothing any more. */
  | { type: 'openedGone' }
  /**
   * `shelfActiveLimit` is Home's alone, and the reducer does not keep it: the
   * allowance is a parameter, so Home's controller reads it off this event and
   * passes it in. Explore sends no policy at all.
   */
  | { type: 'policyChanged'; electOnlyAtRest: boolean; preparedLimit: number; shelfActiveLimit?: number }
  | { type: 'reset' };

/** A tile's tap that opened its post: the post, and when (`Date.now()`). */
export interface OpenedPostTap {
  item: ShowcaseFeedItem;
  at: number;
}

/**
 * How long after a tile opens its post the feed's losing the focus is still
 * that open's doing. Expo Router pushes from a queue, a render or two after the
 * tap; an open the navigator never answers must not hand the playing slot over
 * at some later tab switch.
 */
export const OPENED_POST_BLUR_WINDOW_MS = 2000;

/**
 * The tap a tile has just opened its post with, timed here. A feed's open
 * handler that read the clock itself was one React Compiler could not tell
 * from a render (Home's, 2026-12-09), and it skipped the whole screen.
 */
export function openedPostTap(item: ShowcaseFeedItem, now = Date.now()): OpenedPostTap {
  return { item, at: now };
}

/**
 * What a feed sends as it loses the focus, for the post one of its tiles has
 * just opened (`opened`): null when none has, or none recently enough.
 */
export function openedEventAtBlur(tap: OpenedPostTap | null, now: number): ShowcaseActivationEvent | null {
  return tap && now - tap.at <= OPENED_POST_BLUR_WINDOW_MS ? { type: 'opened', item: tap.item } : null;
}

export const INITIAL_SHOWCASE_ACTIVATION_STATE: ShowcaseActivationState = {
  scroll: 'idle',
  candidates: [],
  activeIds: [],
  electOnlyAtRest: false,
  preparedLimit: SHOWCASE_MAX_PREPARED_VIDEO_PREVIEWS,
  openedId: null,
};

export function sameStringList(left: string[], right: string[]) {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

export function getVisibleCardItems<Card extends { item: ShowcaseFeedItem }>(
  viewableItems: Array<ViewToken<Card>>,
) {
  const items: ShowcaseFeedItem[] = [];

  for (const token of viewableItems) {
    if (!token.isViewable || !token.item) continue;
    items.push(token.item.item);
  }

  return items;
}

/**
 * Decides *when* the showcase's single autoplay slot changes hands.
 *
 * The feed used to re-elect on every viewability tick, so a scroll handed the
 * slot around every ~180ms and each handoff destroyed and rebuilt an ExoPlayer
 * plus its hardware decoder — visible as flicker. Here elections happen only
 * once the feed is at rest; viewability reports taken while it moves are
 * buffered and applied at the next settle.
 *
 * *Which* card then wins is `selectActiveShowcaseVideoIds`, which holds the
 * playing video for as long as it stays viewable. The two rules cover different
 * halves: gating stops handoffs while the feed moves, holding stops them when
 * viewability jitters at rest or a new card appears above the one playing.
 *
 * A feed that keeps players prepared around the playing one can afford to hand
 * the slot over while moving, because starting a player that has drawn is a
 * resume rather than a mount. Such a feed passes `readyWhileMoving`: a report
 * taken in motion then elects among the candidates it accepts, plus the ones
 * already playing, and a winner it rejects waits for its readiness or for rest.
 * `electOnlyAtRest` (on mobile data, under the Wi-Fi only preference) sets
 * readiness aside: a feed that prepares nothing waits for rest, as one without
 * readiness does.
 *
 * A screen that can measure its tiles passes `placementOf`, read at each
 * election and never at a report buffered while the feed moved: the winner is
 * then the clip best in view where the feed came to rest
 * (`lib/showcase-video-placement.ts`).
 *
 * And a post opened from its tile takes the slot for that tile (`opened`),
 * whatever was playing: the reel closes into the tile that was tapped
 * (`zoomCloseItemId`), so that is where the reader is looking when the grid is
 * back, and the clip playing there used to be another one (the owner's
 * recording, 2026-12-09: "the video which auto play is not the one i
 * clicked"). Holding the slot is also what lets the tile take the reel's
 * player back and carry on with it (`takesReturn`,
 * components/feed-video-preview.tsx). The tile keeps the slot, whatever its
 * place, until the reader drags the feed (`openedId`); from then on it is held
 * as any slot is. A tile with nothing to play in a feed (a poster the server
 * left it, `showcaseCoverStreamsInFeed`) is never given the slot this way: the
 * grid would stand still under it, so the clip playing before keeps its slot.
 *
 * A drag is not the only way a feed moves: the tab pressed again or the status
 * bar tapped takes the list to the top, and a refresh deals its posts afresh,
 * with no drag in any of them. The tile opened then kept the slot where nobody
 * could see it, and no clip played on screen until the next drag. So a screen
 * passes `openedOnScreen`, asked at each election that still holds a tile: one
 * with no part left on screen lets go, and that election hands the slot on.
 * Never anywhere else, where the slot would stay with the tile that has gone.
 */
export function reduceShowcaseActivation(
  state: ShowcaseActivationState,
  event: ShowcaseActivationEvent,
  allowance: VideoPlaybackAllowance = SHOWCASE_PLAYBACK_ALLOWANCE,
  readyWhileMoving?: (item: ShowcaseFeedItem) => boolean,
  placementOf?: ShowcaseVideoPlacementOf,
  openedOnScreen?: ShowcaseOpenedOnScreen,
): ShowcaseActivationState {
  const at: ElectionReadings = { allowance, placementOf, openedOnScreen };
  switch (event.type) {
    case 'opened': {
      if (!isShowcaseVideoPreviewCandidate(event.item)) return state;
      // A tile the server left a poster plays nothing and takes no player
      // back. Given the slot it would hold it over a still grid until the
      // next drag, so the clip that was playing keeps it instead.
      if (!showcaseCoverStreamsInFeed(event.item)) return state;
      // Elected at once, in motion or not: the feed is under a reel now.
      return elect({ ...state, openedId: event.item.id }, at);
    }

    case 'openedGone':
      return state.openedId === null ? state : elect({ ...state, openedId: null }, at);

    case 'reset': {
      // The policy belongs to the phone, not to the list a refetch replaces.
      const { electOnlyAtRest, preparedLimit } = state;
      const initial = INITIAL_SHOWCASE_ACTIVATION_STATE;
      return electOnlyAtRest === initial.electOnlyAtRest && preparedLimit === initial.preparedLimit
        ? initial
        : { ...initial, electOnlyAtRest, preparedLimit };
    }

    case 'policyChanged': {
      const preparedLimit = Math.max(0, event.preparedLimit);
      // Who plays stays as it is: a feed in motion keeps its winner to rest,
      // and the next report or readiness change elects under the new policy.
      return state.electOnlyAtRest === event.electOnlyAtRest && state.preparedLimit === preparedLimit
        ? state
        : { ...state, electOnlyAtRest: event.electOnlyAtRest, preparedLimit };
    }

    case 'viewableItemsChanged': {
      const next = { ...state, candidates: event.items };
      // An idle report is not just the initial mount: layout shifts, refetches
      // and non-animated jumps all land here, and nothing else would re-fire
      // on a resting screen. Skipping them strands a stale winner.
      if (state.scroll === 'idle') return elect(next, at);
      if (!readyWhileMoving || state.electOnlyAtRest) return next;
      return electAmong(
        next,
        next.candidates.filter((item) => readyWhileMoving(item) || state.activeIds.includes(item.id)),
        at,
      );
    }

    case 'dragBegin':
      // The reader is moving on from the tile they opened: the usual rule from here.
      return state.scroll === 'dragging' && state.openedId === null
        ? state
        : { ...state, scroll: 'dragging', openedId: null };

    case 'dragEnd': {
      // Defensive: the bridge can deliver a stray end without a matching begin.
      if (state.scroll !== 'dragging') return state;
      const velocityY = event.velocityY;
      const restedUnderFinger = velocityY !== undefined
        && Math.abs(velocityY) <= SHOWCASE_DRAG_END_REST_VELOCITY;
      // An unknown velocity is treated as a fling: waiting one confirm window
      // costs nothing, while electing into a fling is the bug being fixed.
      return restedUnderFinger
        ? elect({ ...state, scroll: 'idle' }, at)
        : { ...state, scroll: 'settling' };
    }

    case 'momentumBegin':
      return { ...state, scroll: 'momentum' };

    case 'momentumEnd':
      // A finger is already back down, so this is the previous fling expiring
      // underneath it. That finger's release owns the next election.
      return state.scroll === 'dragging' ? state : elect({ ...state, scroll: 'idle' }, at);

    case 'settleTimeout':
      // Stale timer from a settle that momentum already resolved.
      return state.scroll === 'settling' ? elect({ ...state, scroll: 'idle' }, at) : state;

    default:
      return state;
  }
}

/**
 * The videos a feed keeps a paused, loaded player for beside the one playing
 * (`selectPreparedShowcaseVideoIds`), under the activation's policy. A limit of
 * 0 prepares nothing at all: not the neighbours, and not the card the reader is
 * reaching either, whose player would otherwise start loading before the feed
 * rests.
 *
 * What is playing comes off the limit first, because a decoder is a decoder
 * whether its player is playing or paused (`HOME_MAX_LIVE_VIDEO_PLAYERS`). So
 * Home's shelf, playing two clips of its own beside the feed's one, leaves
 * nothing to prepare while it is on screen, one clip leaves one neighbour, and
 * a feed with no shelf over it prepares the two it always has.
 */
export function selectPreparedActivationIds(
  state: ShowcaseActivationState,
  items: ShowcaseFeedItem[],
  around: { viewableIds: string[]; anchorIds: string[]; activeIds: string[] },
): string[] {
  const limit = Math.min(state.preparedLimit, HOME_MAX_LIVE_VIDEO_PLAYERS - around.activeIds.length);
  if (limit <= 0) return [];
  return selectPreparedShowcaseVideoIds(items, around, limit);
}

/** What an election reads beside the state: how many may play, and what the screen says of its tiles. */
interface ElectionReadings {
  allowance: VideoPlaybackAllowance;
  placementOf?: ShowcaseVideoPlacementOf;
  openedOnScreen?: ShowcaseOpenedOnScreen;
}

function elect(state: ShowcaseActivationState, at: ElectionReadings): ShowcaseActivationState {
  return electAmong(state, state.candidates, at);
}

function electAmong(
  state: ShowcaseActivationState,
  eligible: ShowcaseFeedItem[],
  at: ElectionReadings,
): ShowcaseActivationState {
  // The tile opened has left the screen with no drag: it holds nothing from here.
  const held = state.openedId !== null && at.openedOnScreen?.(state.openedId) === false
    ? { ...state, openedId: null }
    : state;
  const activeIds = selectActiveShowcaseVideoIds(eligible, at.allowance, held.activeIds, at.placementOf, held.openedId);
  // Keep the previous array when the winner is unchanged, so the screen can
  // skip its setState on a pointer comparison.
  return sameStringList(activeIds, held.activeIds) ? held : { ...held, activeIds };
}
