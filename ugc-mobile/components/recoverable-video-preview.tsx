import { useVideoPlayer, VideoView, type VideoPlayer, type VideoPlayerStatus } from 'expo-video';
import { useIsFocused } from '@react-navigation/native';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { MediaLoadingSparkle } from '@/components/media-loading-sparkle';
import { mediaSparkleStateFor } from '@/lib/media-loading-sparkle';
import { SecondaryButton } from '@/components/ui';
import { useNativePreviewPlayback } from '@/lib/use-native-preview-playback';
import { cachedVideoSource } from '@/lib/media-source';
import { leaveTouchToNativeView } from '@/lib/native-touch-owner';
import { useMediaSource } from '@/lib/use-media-source';
import { useVideoLoadDeadline } from '@/lib/use-video-load-deadline';
import { useVideoHasBeenReady } from '@/lib/use-video-has-been-ready';
import { useVideoSourceAfterSurface } from '@/lib/use-video-source-after-surface';
import { videoAttemptSource, type VideoLoadFailureCause } from '@/lib/video-load-recovery';
import { playbackPositionOf } from '@/lib/video-playback-continuity';
import { watchVideoLoadFailure } from '@/lib/video-load-failure-watch';
import { useVideoLoadRecovery } from '@/lib/use-video-load-recovery';
import { appTheme, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

type VideoPreviewProps = {
  url: string;
  style: StyleProp<ViewStyle>;
  nativeControls?: boolean;
  autoPlay?: boolean;
  contentFit?: 'contain' | 'cover' | 'fill';
  resolveRetryUrl?: () => Promise<string>;
};

// These players hold one clip, so there is no previous or next to go to.
// expo-video documents both buttons as hidden by default, but on Android it
// only applies its defaults once this prop is set; until then Media3's own
// defaults show them.
const SINGLE_CLIP_BUTTONS = { showPrevious: false, showNext: false };

/**
 * What a load tried again by itself takes over from the attempt that failed:
 * whether that one meant to play, its sound, and where the clip had got to.
 */
type PreviewCarry = { requested: boolean; muted: boolean; volume: number; currentTime: number };

type PreviewFailure = {
  cause: VideoLoadFailureCause;
  /** The attempt that failed: one that is over is not told. */
  attempt: number;
  carry: PreviewCarry;
};

function carryFrom(player: VideoPlayer, requested: boolean): PreviewCarry {
  try {
    return { requested, muted: player.muted, volume: player.volume, currentTime: playbackPositionOf(player) };
  } catch {
    // Released already: the next attempt starts as a first one would.
    return { requested, muted: false, volume: 1, currentTime: 0 };
  }
}

/**
 * iOS: a view torn down while its clip is in fullscreen leaves the fullscreen
 * presentation up, black, over a player its release has emptied (expo-video
 * 55's VideoView.swift exits nothing as it goes), and every attempt after a
 * failure is a new player in a new view. So a failed one goes back to the
 * page first, where the next attempt, or the card, is. On Android the app's
 * timers stand still while expo-video's fullscreen activity is in front, so
 * the next attempt waits for the reader to come back from it.
 */
function leaveFullscreen(view: VideoView | null) {
  try {
    void view?.exitFullscreen()?.catch(() => {});
  } catch {
    // The view is gone already, and its fullscreen with it.
  }
}

/**
 * iOS: a failed attempt in fullscreen asks the fullscreen to close this often,
 * this many times, and the next attempt then goes ahead whether it closed or
 * not. One ask can do nothing: expo-video 55's `exitFullscreen` returns early
 * until the enter animation has completed (OrientationAVPlayerViewController's
 * `isFullscreen`), while the app hears of the enter as it begins.
 */
export const FULLSCREEN_EXIT_ASK_MS = 700;
export const FULLSCREEN_EXIT_ASKS = 3;

/** Whether a player had loaded its clip: only such a one, stopped, was paused. */
function isReady(player: VideoPlayer) {
  try {
    return player.status === 'readyToPlay';
  } catch {
    return false;
  }
}

/** Shared by result previews and lightboxes; retry never starts a generation. */
export function RecoverableVideoPreview(props: VideoPreviewProps) {
  return <VideoPreviewSession key={props.url} {...props} />;
}

function VideoPreviewSession(props: VideoPreviewProps) {
  // A failed attempt is followed by another by itself, a moment later, before
  // "Video couldn’t load" shows, and on iOS every attempt after a failure goes
  // around expo-video's cache loader, whose 5-second limit on each request
  // failed it (lib/video-load-recovery.ts). Those keep the link: Retry pressed
  // renews it.
  const loads = useVideoLoadRecovery();
  const { fail } = loads;
  const [url, setUrl] = useState(props.url);
  // Retry pressed means play.
  const [play, setPlay] = useState(false);
  // What the next attempt takes over from the one that failed, when it starts
  // by itself: playing or paused as that one was, muted or not, from where it
  // had got to. None after Retry.
  const [carry, setCarry] = useState<PreviewCarry | null>(null);
  const handleFailure = useCallback(({ cause, attempt, carry: next }: PreviewFailure) => {
    if (fail(cause, attempt)) setCarry(next);
  }, [fail]);
  const [renewing, setRenewing] = useState(false);
  const [renewalFailed, setRenewalFailed] = useState(false);
  // The next attempt's sparkles carry on from the failed one's, with no wait of their own.
  const sparkleHandoff = useId();
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const retryVideo = async () => {
    if (pending.current) return;
    if (!props.resolveRetryUrl) {
      setPlay(true);
      setCarry(null);
      loads.retry();
      return;
    }
    pending.current = true;
    setRenewing(true);
    setRenewalFailed(false);
    try {
      const renewed = await props.resolveRetryUrl();
      if (!renewed.trim()) throw new Error('Missing renewed URL');
      if (mounted.current) {
        setUrl(renewed);
        setPlay(true);
        setCarry(null);
        loads.retry();
      }
    } catch {
      if (mounted.current) setRenewalFailed(true);
    } finally {
      pending.current = false;
      if (mounted.current) setRenewing(false);
    }
  };
  return (
    <VideoPreviewAttempt
      {...props}
      url={url}
      key={`${url}:${loads.attempt}`}
      autoPlay={props.autoPlay || play}
      attempt={loads.attempt}
      uncached={loads.uncached}
      retrying={loads.retrying}
      carry={carry}
      onFailure={handleFailure}
      sparkleHandoff={sparkleHandoff}
      renewing={renewing}
      renewalFailed={renewalFailed}
      onRetry={() => void retryVideo()}
    />
  );
}

type VideoPreviewAttemptProps = VideoPreviewProps & {
  /** Which attempt this is (lib/use-video-load-recovery.ts). */
  attempt: number;
  /** Whether this attempt goes around expo-video's cache (lib/video-load-recovery.ts), read when it starts. */
  uncached: boolean;
  /** Whether the next attempt starts by itself: the failed one keeps its sparkles meanwhile, not the card. */
  retrying: boolean;
  /** What this attempt takes over from the one that failed before it; null for the first and after Retry. */
  carry: PreviewCarry | null;
  /** The attempt failed: once per player, from the player's error or the load deadline. */
  onFailure: (failure: PreviewFailure) => void;
  /** Shared by the session's attempts (`MediaLoadingSparkle`'s `handoff`). */
  sparkleHandoff: string;
  onRetry: () => void;
  renewing: boolean;
  renewalFailed: boolean;
};

function VideoPreviewAttempt({
  url, style, nativeControls = true, autoPlay = false, contentFit, attempt, uncached, retrying, carry, onFailure, sparkleHandoff, onRetry,
  renewing, renewalFailed,
}: VideoPreviewAttemptProps) {
  const theme = useAppTheme();
  const isFocused = useIsFocused();
  const { source } = useMediaSource(url);
  // Decided when the attempt starts: the failure that turns the cache off for
  // the next attempt must not rebuild this one's player under it.
  const [cacheOff] = useState(uncached);
  // Read once, as the attempt starts: what it takes over from the one that failed.
  const [carried] = useState(carry);
  // Whether this attempt means to play, for the one that takes over if it fails:
  // its first request, then the reader's own play and pause.
  const requestedRef = useRef(false);
  const previousPlayer = useRef<VideoPlayer | null>(null);
  // Cached, because this player loops: uncached, every repeat downloads the
  // clip again (see cachedVideoSource), so only an iPhone's attempt after a
  // failed load goes around the cache (videoAttemptSource). Without the feed's forward-buffer cap,
  // on purpose. A capped player stops partway through the file and holds its
  // cache entry open, so a second player on the same clip (the details sheet
  // over a tile, the lightbox over a result) has to download it again.
  //
  // On Android the player is made empty and given its clip once its view has a
  // surface to draw on (see useVideoSourceAfterSurface).
  const afterSurface = Platform.OS === 'android';
  const player = useVideoPlayer(afterSurface ? null : videoAttemptSource(cachedVideoSource(source), cacheOff), instance => {
    const previous = previousPlayer.current;
    instance.loop = true;
    instance.muted = previous?.muted ?? carried?.muted ?? false;
    instance.audioMixingMode = 'auto';
    // The hook recreates its native player when credentials or the effective
    // URL change. The old player is still alive during setup, so preserve the
    // viewer's state before the hook releases it. A new item/explicit Retry
    // remounts this attempt and starts with no previous player. (On Android
    // the one player is handed the renewed link instead, and keeps its state.)
    if (previous) {
      instance.currentTime = previous.currentTime;
      instance.volume = previous.volume;
      instance.playbackRate = previous.playbackRate;
    } else if (carried) {
      // The attempt before failed at this place: this one carries on from it.
      if (carried.currentTime > 0) instance.currentTime = carried.currentTime;
      instance.volume = carried.volume;
    }
    // A player replaced before it reached readiness still carries this
    // component's own autoplay request: `playing` only turns true once the
    // native player renders. Only a ready, paused player was actually stopped.
    // A load tried again by itself plays if the one that failed meant to,
    // started from the native controls or not.
    const requested = previous
      ? previous.playing || (previous.status !== 'readyToPlay' && autoPlay)
      : carried ? carried.requested : autoPlay;
    requestedRef.current = requested;
    if (requested && isFocused) instance.play();
    else if (previous) instance.pause();
  });
  previousPlayer.current = player;
  const surface = useVideoSourceAfterSurface(afterSurface ? videoAttemptSource(cachedVideoSource(source), cacheOff) : null, player);
  const playback = useNativePreviewPlayback(player, isFocused);
  // Stack navigation keeps earlier screens mounted. Their players must stop
  // even though useVideoPlayer's unmount cleanup has not run yet.
  useEffect(() => {
    if (!isFocused) player.pause();
  }, [isFocused, player]);
  const [status, setStatus] = useState<VideoPlayerStatus>(player.status);
  const timedOut = useVideoLoadDeadline(player, status);
  const hasBeenReady = useVideoHasBeenReady(player);
  // Each player's failure is told once, by its cause, whichever way it came.
  const failedPlayerRef = useRef<VideoPlayer | null>(null);
  // The player whose failure has been told. A player found failed can take a
  // moment to say why (watchVideoLoadFailure), and only the telling decides
  // whether the next attempt starts by itself, so the card waits for it.
  const [reportedPlayer, setReportedPlayer] = useState<VideoPlayer | null>(null);
  // Failed stays failed once told: a failed player's status does not stay
  // `error` (lib/video-player-failures.ts), and the card went back to sparkles
  // until the load deadline brought it back, thirty seconds on.
  const failed = timedOut || status === 'error' || reportedPlayer === player;
  const videoViewRef = useRef<VideoView>(null);
  // Whether this attempt's clip is in the platform's fullscreen player.
  const fullscreenRef = useRef(false);
  // iOS: a failure that came while the clip was in fullscreen, told once the
  // fullscreen has closed, and the asks to close it meanwhile.
  const heldFailureRef = useRef<{ player: VideoPlayer; cause: VideoLoadFailureCause } | null>(null);
  const exitAsksRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tellFailure = useCallback((failedPlayer: VideoPlayer, cause: VideoLoadFailureCause) => {
    setReportedPlayer(failedPlayer);
    onFailure({ cause, attempt, carry: carryFrom(failedPlayer, requestedRef.current) });
  }, [attempt, onFailure]);
  const stopExitAsks = useCallback(() => {
    if (exitAsksRef.current) clearInterval(exitAsksRef.current);
    exitAsksRef.current = null;
  }, []);
  useEffect(() => stopExitAsks, [stopExitAsks]);
  const tellHeldFailure = useCallback(() => {
    stopExitAsks();
    const held = heldFailureRef.current;
    if (!held) return;
    heldFailureRef.current = null;
    tellFailure(held.player, held.cause);
  }, [stopExitAsks, tellFailure]);
  // Asks the fullscreen to close, again until it has (`FULLSCREEN_EXIT_ASKS`),
  // and then goes on all the same.
  const leaveFullscreenSoon = useCallback((then: () => void) => {
    stopExitAsks();
    leaveFullscreen(videoViewRef.current);
    let asks = 1;
    exitAsksRef.current = setInterval(() => {
      if (asks < FULLSCREEN_EXIT_ASKS) {
        asks += 1;
        leaveFullscreen(videoViewRef.current);
        return;
      }
      stopExitAsks();
      then();
    }, FULLSCREEN_EXIT_ASK_MS);
  }, [stopExitAsks]);
  const reportFailure = useCallback((failedPlayer: VideoPlayer, cause: VideoLoadFailureCause) => {
    if (failedPlayerRef.current === failedPlayer) return;
    failedPlayerRef.current = failedPlayer;
    // iOS: told once the fullscreen has closed, since the telling starts the
    // next attempt, a new view, and this view torn down in fullscreen would
    // leave it up, black, over the page (`leaveFullscreen`).
    if (Platform.OS === 'ios' && fullscreenRef.current) {
      heldFailureRef.current = { player: failedPlayer, cause };
      leaveFullscreenSoon(tellHeldFailure);
      return;
    }
    tellFailure(failedPlayer, cause);
  }, [leaveFullscreenSoon, tellFailure, tellHeldFailure]);
  // The card waits while the next attempt is on its way by itself.
  const failureShown = failed && reportedPlayer === player && !retrying;
  const awaitingAttempt = retrying || (failed && reportedPlayer !== player);
  useEffect(() => {
    if (timedOut) reportFailure(player, 'deadline');
  }, [player, reportFailure, timedOut]);
  useEffect(() => watchVideoLoadFailure(player, (cause) => reportFailure(player, cause)), [player, reportFailure]);
  // Android's controller shows itself on any paused player, loaded or not: a
  // play button exactly over the spinner, "00:00 · 00:00" under it, and its bar
  // still up beneath the retry card. iOS draws its controls only once there is
  // something to play. So on Android the player is covered until its clip can
  // play, and again once the attempt has failed.
  //
  // Covered, and otherwise left exactly as it is. Mounting the player late, or
  // mounting it without its controls and turning them on at ready (a different
  // native view on Android), gives the decoder a new surface just as its first
  // frames arrive, and a paused clip that loses its first frame that way never
  // draws another.
  const covered = Platform.OS === 'android' && nativeControls && (failed || !hasBeenReady);

  useEffect(() => {
    // A failure's cause is told by watchVideoLoadFailure above.
    const subscription = player.addListener('statusChange', event => setStatus(event.status));
    setStatus(player.status);
    return () => subscription.remove();
  }, [player]);

  // The reader's play and pause, from the native controls or the app's own
  // pauses. A clip that stops because it failed, or is waiting for data, has
  // not been paused: only a ready one has.
  useEffect(() => {
    const subscription = player.addListener('playingChange', (event) => {
      if (event.isPlaying) requestedRef.current = true;
      else if (isReady(player)) requestedRef.current = false;
    });
    return () => subscription.remove();
  }, [player]);

  return (
    <View
      ref={playback.viewRef}
      collapsable={false}
      onLayout={() => { playback.onLayout(); surface.onLayout(); }}
      style={[style, { overflow: 'hidden' }]}
    >
      {/* A player without controls has nothing of its own to touch, so touches
          pass it by and reach whatever holds it: a reference tile, an upload
          slot. Left to take them, expo-video's Android view keeps each touch
          and forwards it to JS with the finger's place inside the clip standing
          in for its place on the page. The press target around it then sees
          the finger jump out of its bounds on the first movement and drops the
          press, so a finger never opens it, and only a tap with no movement at
          all (`adb shell input tap`) does.

          A player with controls answers for the touches that begin on it,
          natively. On Android its view tells JS of each one as well, so it
          says there that the touch is its own and has nothing above it asked:
          not a sheet's drag, which would take any touch-down, nor a Modal's
          host, which would be left holding a touch on the seek bar (see
          leaveTouchToNativeView). */}
      <View collapsable={false} pointerEvents={nativeControls ? 'auto' : 'none'} style={{ width: '100%', height: '100%' }}>
        <VideoView
          ref={videoViewRef}
          player={player}
          onFullscreenEnter={() => {
            fullscreenRef.current = true;
            playback.onFullscreenEnter();
            // iOS: a failed attempt goes back to the page, where the next one, or the card, is.
            if (Platform.OS === 'ios' && failedPlayerRef.current === player && !heldFailureRef.current) leaveFullscreenSoon(() => {});
          }}
          onFullscreenExit={() => {
            fullscreenRef.current = false;
            playback.onFullscreenExit();
            tellHeldFailure();
          }}
          nativeControls={nativeControls}
          buttonOptions={SINGLE_CLIP_BUTTONS}
          contentFit={contentFit}
          style={{ width: '100%', height: '100%' }}
          importantForAccessibility={covered ? 'no-hide-descendants' : undefined}
          onStartShouldSetResponder={Platform.OS === 'android' && nativeControls ? leaveTouchToNativeView : undefined}
        />
      </View>
      {covered ? (
        // The frame's own ground over the player. Being painted is also what
        // makes it take the touches, so the controls under it cannot be pressed.
        <View style={{ position: 'absolute', inset: 0, backgroundColor: StyleSheet.flatten(style)?.backgroundColor ?? mediaColors.mediaGround }} />
      ) : null}
      {Platform.OS === 'ios' && nativeControls && awaitingAttempt ? (
        // iOS: the failed attempt's controls are out of reach while the next
        // is on its way, its fullscreen button above all: the next attempt is
        // a new view, and this one's fullscreen would stay up over it. Unpainted
        // (the sparkles show through), and kept as a view of its own, so it
        // takes the touches.
        <View collapsable={false} style={{ position: 'absolute', inset: 0 }} />
      ) : null}
      {/* The logo's three sparkles on the player's black screen until the clip can play (owner, 2026-11-23). */}
      {/* Still waiting while the failure is told, and while the next attempt is on its way by itself. */}
      <MediaLoadingSparkle
        state={mediaSparkleStateFor(awaitingAttempt ? 'loading' : status, { shown: !timedOut, failed: failureShown })}
        label="Loading video"
        handoff={sparkleHandoff}
      />
      {failureShown ? (
        <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <View style={{ backgroundColor: theme.colors.panel, borderRadius: appTheme.radii.xl, borderCurve: 'continuous', padding: 20, gap: 12 }}>
            <Text accessibilityRole="alert" style={{ color: theme.colors.text, fontSize: 16, textAlign: 'center' }}>
              {renewalFailed ? 'Couldn’t refresh video. Try again.' : 'Video couldn’t load'}
            </Text>
            <SecondaryButton label={renewing ? 'Refreshing video…' : 'Retry video'} disabled={renewing} onPress={onRetry} />
          </View>
        </View>
      ) : null}
    </View>
  );
}
