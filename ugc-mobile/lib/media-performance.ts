export const IMMERSIVE_VERTICAL_LIST_TUNING = {
  initialNumToRender: 1,
  maxToRenderPerBatch: 2,
  windowSize: 3,
} as const;

export const IMMERSIVE_HORIZONTAL_LIST_TUNING = {
  initialNumToRender: 1,
  maxToRenderPerBatch: 2,
  windowSize: 3,
} as const;

/**
 * How far past the viewport FlashList mounts showcase cells, in dp.
 *
 * 500 was roughly two masonry rows, so a normal flick outran it and landed on
 * cells that were still mounting. ~900 keeps three to four rows staged ahead
 * without changing what actually streams: feed cards are poster-only, and
 * autoplay stays capped at SHOWCASE_MAX_ACTIVE_VIDEO_PREVIEWS by viewability,
 * so the extra staged cells cost small preview images, not video.
 */
export const SHOWCASE_DRAW_DISTANCE = 900;
export const SHOWCASE_MAX_ACTIVE_VIDEO_PREVIEWS = 1;

/**
 * The two surfaces that elect clips, and how a player's id says which it is.
 *
 * Home draws both: the "Make this" shelf across the top and the feed under it.
 * They share one election and one store (`lib/feed-video-activation.ts`), and a
 * shelf card plays under an id of its own (`homeShelfPlaybackId`) because the
 * same post can sit on the shelf and in the feed, and the two tiles must not
 * answer to one activation. That prefix is also what tells the budget below
 * which surface a candidate belongs to, so it lives here beside the numbers
 * rather than in the view model that formats it.
 *
 * Explore's grid is a feed too: it has no shelf, so its allowance is
 * `SHOWCASE_PLAYBACK_ALLOWANCE`, whose shelf half is zero and never used.
 */
export type VideoPlaybackSurface = 'feed' | 'shelf';

export const HOME_SHELF_PLAYBACK_ID_PREFIX = 'home-shelf:';

export function videoPlaybackSurfaceOf(id: string): VideoPlaybackSurface {
  return id.startsWith(HOME_SHELF_PLAYBACK_ID_PREFIX) ? 'shelf' : 'feed';
}

/** How many clips each surface may play at once. */
export interface VideoPlaybackAllowance {
  feed: number;
  shelf: number;
}

/**
 * How many of the shelf's clips play at once.
 *
 * Every card the row shows, which is two: a card is `(contentWidth - gap) / 2.3`
 * wide and the row snaps to a card's edge, so at rest two cards clear the 55%
 * the election counts as in view (`SHOWCASE_PLAYBACK_VIEWABILITY`) and the third
 * shows about a third of itself. Adding cards to the shelf does not change that
 * — it is the card width that decides it — so this number does not grow with the
 * lineup, and the decoder budget below does not either.
 *
 * Owner, 2026-11-29: "i want to make all the videos in the sliders playing
 * simultaneously … both the paper boat and the kunfu cats should be playing
 * without one being paused".
 */
export const HOME_SHELF_MAX_ACTIVE_VIDEO_PREVIEWS = 2;

/** A feed with no shelf over it: Explore's grid, and Home once the shelf has gone. */
export const SHOWCASE_PLAYBACK_ALLOWANCE: VideoPlaybackAllowance = {
  feed: SHOWCASE_MAX_ACTIVE_VIDEO_PREVIEWS,
  shelf: 0,
};

/**
 * How many players Home may hold at once, playing and prepared together.
 *
 * Hardware decoders are a hard per-device limit — the Pixel emulator refuses a
 * fifth — and the handoff grace means one more player can be alive for a moment
 * beyond this count, so three is what keeps the device at four at its worst.
 *
 * It is a ceiling over the two budgets rather than a third budget: the shelf's
 * clips are paid for out of the feed's read-ahead, and only while the shelf is
 * on screen. Two shelf clips and one feed card playing leaves nothing to
 * prepare; one shelf clip leaves one; no shelf leaves the two the feed has
 * always had (`SHOWCASE_MAX_PREPARED_VIDEO_PREVIEWS`). The shelf is more than
 * half on screen only at the very top of Home, where the reader has not started
 * on the feed, so the read-ahead being spent there is read-ahead for cards they
 * were not about to reach.
 *
 * What that costs the feed, walked through the controller and pinned in
 * `__tests__/home-playback-budget.test.ts`: the first feed video stays
 * prepared under a shelf playing two (two and one is the ceiling), so it starts
 * warm. Only while all three play is nothing prepared, and the window builds
 * the next feed video as soon as the shelf has gone.
 *
 * A prepared player counts in full: paused, it still holds its hardware
 * decoder. Live players and hardware decoders were equal in every sample on
 * the Pixel emulator (2026-11-29, `ExoPlayerImpl` Init/Release in logcat
 * against `dumpsys media.resource_manager`, on a build that plays one clip, so
 * the second player of a pair was a paused one). There is no room to reclaim
 * by treating prepared players as free.
 */
export const HOME_MAX_LIVE_VIDEO_PLAYERS = 3;

/**
 * How long a feed player outlives the tile that held it, paused, before it is
 * released.
 *
 * Fabric can apply a queued VideoView mount after React has already unmounted
 * the layer, and releasing the player in that same commit leaves Android trying
 * to attach a dead one; the pause gives the native view transaction time to
 * detach (`components/feed-video-preview.tsx`).
 *
 * Through it the player still holds its decoder. That is the "one more" beyond
 * `HOME_MAX_LIVE_VIDEO_PLAYERS`, and it is one only if the controller makes it
 * so: two players dropped a frame apart are two more. So the controller counts
 * the players still inside this grace and builds a new one only when the device
 * would hold four at most (`lib/home-feed-playback.ts`).
 */
export const PLAYER_RELEASE_GRACE_MS = 100;

/**
 * How far ahead a feed preview may buffer, in seconds.
 *
 * ExoPlayer defaults to 20s of forward buffer on Android, so a single
 * activation downloads 20s of video no matter how briefly it is watched — and
 * for a clip whose rendition failed (long sources time out at 120s of ffmpeg
 * and then fall back to the full-size original) that is the most expensive
 * request the feed can make. A preview is glanced at, not watched, so 8s keeps
 * the loop seamless while cutting the worst case roughly by a third.
 *
 * Feed only. The immersive viewer keeps ExoPlayer's defaults, because there
 * the user has chosen to watch and stalling matters more than bytes.
 *
 * Set once, when a tile's player is created, and never changed while it
 * lives: a prepared player (SHOWCASE_MAX_PREPARED_VIDEO_PREVIEWS) buffers as
 * far ahead as a playing one. Prepared players used to hold 3s and widen to
 * this on playing, then narrow again on pausing. On iOS each change is a
 * media-server request on the player's queue, and AVFoundation's main-thread
 * notification handler can end up waiting on that same queue. So a handoff
 * onto a video that was still loading, which is what scrolling onto a new
 * card produces, froze scrolling for 40–80ms on the iPhone 16e, and the same
 * handoff with the target left alone did not (alternated runs, 2026-09-23).
 * The price is at most 5s more of a clip the reader scrolls past before it
 * plays; most feed clips are shorter than 8s anyway.
 */
export const FEED_PREVIEW_FORWARD_BUFFER_SECONDS = 8;

/**
 * How many feed videos beside the playing one keep a paused, loaded player.
 *
 * Creating a player on activation costs a fetch plus a decoder setup, and in a
 * feed that reads as the tile sitting on its poster before it moves. Two cover
 * a scroll in either direction: the nearest video below the playing one and the
 * nearest above it. The video being scrolled away from keeps its player only
 * while nothing else plays, so the feed holds at most three players — plus, for
 * a moment in each handoff, the outgoing one waiting out its release grace.
 * Hardware decoders are a hard per-device limit: the Pixel emulator refuses a
 * fifth, which an earlier selection that briefly held five ran into.
 *
 * This is the most a feed prepares. Every prepared player downloads up to
 * FEED_PREVIEW_FORWARD_BUFFER_SECONDS of a clip the reader may never reach, so
 * on mobile data under the Wi-Fi only autoplay preference a feed prepares
 * none (`lib/autoplay-preference.ts`; Always, the default, prepares this many).
 */
export const SHOWCASE_MAX_PREPARED_VIDEO_PREVIEWS = 2;

/**
 * How long after a feed election its prepared window starts moving, and
 * between the window's steps, in milliseconds.
 *
 * An election flips one tile to playing, which is a resume of a player already
 * drawn. Moving the window is what mounts and unmounts native video views — an
 * `AVPlayerViewController` on iOS, a `PlayerView` on Android — and each of
 * those was landing in the same frame as the election, during a scroll. Two
 * 60 Hz frames later is invisible for a player nobody has reached yet, and
 * puts every native view change in a frame of its own.
 */
export const FEED_PREPARED_WINDOW_STEP_MS = 32;

/**
 * The feed's coasting speed after a release is multiplied by this every
 * millisecond: `UIScrollView.DecelerationRate.normal`, which React Native's
 * ScrollView keeps while `decelerationRate` is unset (Home leaves it unset).
 * With the release velocity it says how long a fling stays fast.
 */
export const FEED_DECELERATION_PER_MS = 0.998;

/**
 * Coasting faster than this, in points per millisecond (about a screen height
 * a second), the feed is passing cards rather than showing them: one crosses
 * the screen in less time than a new player takes to load and draw. The
 * prepared window holds until the coast slows to it (lib/home-feed-playback.ts).
 * On the iPhone, each player created mid-fling was measured building its item
 * on the main thread and making synchronous calls to the media server from
 * AVPlayerItem's own notifications; both landed in late fling frames.
 */
export const FEED_FAST_COAST_PT_PER_MS = 1;

/**
 * How long an active feed video may take to draw its first frame before the
 * tile shows a spinner, in milliseconds.
 *
 * A prepared video starts at once and a cold one usually draws well inside a
 * second; a spinner that flashes up for those reads as the tile blinking. A
 * second is where a wait stops feeling immediate, so only a genuinely slow
 * start admits it is loading.
 */
export const FEED_PREVIEW_BUFFERING_INDICATOR_DELAY_MS = 1000;

/**
 * Auto-retry policy for a failed image load in StableMediaImage.
 *
 * Given the number of attempts that have already failed for the current
 * source (0 = the first load just failed), return how many milliseconds to
 * wait before retrying, or null to stop. On null the component latches the
 * failure UI (thumbhash tile + tap to retry) and notifies its parent, which
 * may fall back to another URL.
 *
 * Constraints to weigh:
 * - A feed screen can hold many failed tiles at once during an outage; every
 *   retry is a network request against the same CDN.
 * - Most real-world failures are sub-second blips or brief connectivity
 *   drops; retries past ~2 attempts rarely succeed and cost battery/data.
 * - Identical delays synchronize retries across tiles (thundering herd);
 *   jitter desynchronizes them.
 */
const IMAGE_RETRY_MAX_ATTEMPTS = 2;
const IMAGE_RETRY_BASE_DELAY_MS = 900;

export function imageRetryDelayMs(attempt: number): number | null {
  if (attempt >= IMAGE_RETRY_MAX_ATTEMPTS) return null;
  // ~0.9s then ~2.7s: the first retry catches sub-second blips, the second
  // brief connectivity drops. Giving up after two hands recovery to the next
  // layer (URL fallback, then the thumbhash tile with tap-to-retry) instead
  // of hammering a dead network.
  const backoff = IMAGE_RETRY_BASE_DELAY_MS * 3 ** attempt;
  // Up to +50% jitter so tiles that failed together (one outage, many cards)
  // don't stampede the CDN in sync when they come back.
  return backoff + Math.random() * backoff * 0.5;
}
