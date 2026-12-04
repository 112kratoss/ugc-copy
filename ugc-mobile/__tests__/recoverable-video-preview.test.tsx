import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  initialStatus: 'loading',
  focused: true,
  os: 'ios',
  sourceVersion: 0,
  /** The player view's `exitFullscreen`. */
  exitFullscreen: vi.fn(async () => {}),
  players: [] as Array<{
    source: unknown;
    status: string;
    currentTime: number;
    playing: boolean;
    muted: boolean;
    volume: number;
    playbackRate: number;
    play: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
    replaceAsync: ReturnType<typeof vi.fn>;
    listener?: (event: { status: string }) => void;
    emit: (name: string, event: unknown) => void;
  }>,
}));
vi.mock('@/lib/use-native-preview-playback', () => ({ useNativePreviewPlayback: () => ({ viewRef: { current: null }, onLayout: () => {}, onFullscreenEnter: () => {}, onFullscreenExit: () => {} }) }));
vi.mock('@react-navigation/native', () => ({ useIsFocused: () => state.focused }));
vi.mock('@/lib/use-media-source', () => ({ useMediaSource: (url: string) => ({ source: { uri: state.sourceVersion ? `${url}?version=${state.sourceVersion}` : url } }) }));
vi.mock('@/components/ui', () => ({ SecondaryButton: (props: object) => React.createElement('retry-button', props) }));
// The loading sparkle as a plain element: `loading` while the clip is awaited,
// read as its label, and `sparkle-end` once the wait is over, saying how.
vi.mock('@/components/media-loading-sparkle', () => ({
  MediaLoadingSparkle: ({ state, label }: { state: string; label: string }) => (state === 'loading'
    ? React.createElement('loading', { accessibilityLabel: label })
    : React.createElement('sparkle-end', { state })),
}));
vi.mock('react-native', () => ({
  StyleSheet: { flatten: (style: unknown) => Object.assign({}, ...[style].flat()) },
  View: (props: object) => React.createElement('view', props),
  Text: (props: object) => React.createElement('text', props),
  ActivityIndicator: (props: object) => React.createElement('loading', props),
  Platform: { get OS() { return state.os; } },
}));
vi.mock('expo-video', () => ({
  VideoView: ({ ref, ...props }: { ref?: React.Ref<unknown> }) => {
    React.useImperativeHandle(ref, () => ({ exitFullscreen: state.exitFullscreen }));
    return React.createElement('video', props);
  },
  useVideoPlayer: (source: unknown, setup: (player: unknown) => void) => {
    const player = React.useMemo(() => {
      const listeners = new Set<{ name: string; listener: (event: never) => void }>();
      const instance = {
        source,
        currentTime: 0, playing: false, muted: false, volume: 1, playbackRate: 1,
        status: state.initialStatus, play: vi.fn(), pause: vi.fn(), release: vi.fn(), replaceAsync: vi.fn(async () => { instance.currentTime = 0; }),
        listener: undefined as ((event: { status: string }) => void) | undefined,
        /** Sends `event` to every listener of `name`, as the real player does. */
        emit: (name: string, event: unknown) => {
          [...listeners].filter(each => each.name === name).forEach(each => (each.listener as (event: unknown) => void)(event));
        },
        addListener: (name: string, listener: (event: never) => void) => {
          // The preview listens for its status twice (its own, and whether its
          // clip has been able to play), and for play and pause.
          const entry = { name, listener };
          listeners.add(entry);
          instance.listener = event => instance.emit('statusChange', event);
          return { remove: () => { listeners.delete(entry); } };
        },
      };
      state.players.push(instance);
      setup(instance);
      return instance;
    }, [JSON.stringify(source)]);
    React.useEffect(() => () => player.release(), [player]);
    return player;
  },
}));
import { FULLSCREEN_EXIT_ASK_MS, FULLSCREEN_EXIT_ASKS, RecoverableVideoPreview } from '../components/recoverable-video-preview';
import { touchBelongsToNativeView } from '../lib/native-touch-owner';
import { AUTOMATIC_VIDEO_RETRY_DELAYS_MS } from '../lib/video-load-recovery';
import { VIDEO_FAILURE_EVENT_WAIT_MS } from '../lib/video-load-failure-watch';
let tree: renderer.ReactTestRenderer | undefined;
beforeEach(() => { state.initialStatus = 'loading'; state.focused = true; state.os = 'ios'; state.sourceVersion = 0; state.players = []; state.exitFullscreen = vi.fn(async () => {}); });
afterEach(() => { renderer.act(() => tree?.unmount()); tree = undefined; });
function mount(autoPlay = false) {
  renderer.act(() => { tree = renderer.create(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} autoPlay={autoPlay} />); });
  return tree!;
}
type Drawn = { type: string; props: { style?: { backgroundColor?: string; position?: string; inset?: number }; pointerEvents?: string; importantForAccessibility?: string }; children: Drawn[] | null };
/** What the preview draws in its frame, bottom to top. */
function layers(view: renderer.ReactTestRenderer) {
  return (view.toJSON() as unknown as Drawn).children ?? [];
}
/** Whether a layer is the native player, or holds it. */
function holdsPlayer(layer: Drawn): boolean {
  return layer.type === 'video' || (layer.children ?? []).some(holdsPlayer);
}
/** The painted, childless view over the whole frame, if one is drawn: it hides what is under it and takes its touches. */
function playerCover(view: renderer.ReactTestRenderer) {
  return layers(view).find(layer => layer.type === 'view' && !layer.children && layer.props.style?.backgroundColor
    && layer.props.style.position === 'absolute' && layer.props.style.inset === 0 && layer.props.pointerEvents !== 'none');
}
/** Whether a person can see and touch the native player, and a screen reader reach it. */
function playerShown(view: renderer.ReactTestRenderer) {
  const reachable = (view.root.findByType('video' as never).props.importantForAccessibility ?? 'auto') === 'auto';
  const covered = playerCover(view) !== undefined;
  if (covered === reachable) throw new Error(`The player is half hidden: ${JSON.stringify({ covered, reachable })}`);
  return !covered;
}
/** Runs a test on fake timers: a failed load is tried again on a timer. */
function withFakeTimers(run: () => void | Promise<void>) {
  return async () => {
    vi.useFakeTimers();
    try {
      await run();
    } finally {
      renderer.act(() => tree?.unmount());
      tree = undefined;
      vi.useRealTimers();
    }
  };
}
/**
 * Fails the attempt on show and each attempt the preview then makes by itself
 * (lib/video-load-recovery.ts), until it shows the card. A player made while
 * `state.initialStatus` is 'error' has failed already, and its failure is told
 * once the wait for an event that never comes here is over.
 */
function failUntilTheCardShows() {
  const failLatest = () => {
    const player = state.players.at(-1)!;
    if (player.status === 'error') renderer.act(() => { vi.advanceTimersByTime(VIDEO_FAILURE_EVENT_WAIT_MS); });
    else renderer.act(() => player.listener?.({ status: 'error' }));
  };
  failLatest();
  for (const delay of AUTOMATIC_VIDEO_RETRY_DELAYS_MS) {
    renderer.act(() => { vi.advanceTimersByTime(delay); });
    failLatest();
  }
}
it('shows loading feedback without starting a result preview automatically', () => {
  const view = mount();
  expect(view.root.findByType('loading' as never).props.accessibilityLabel).toBe('Loading video');
  expect(state.players[0].play).not.toHaveBeenCalled();
  renderer.act(() => state.players[0].listener?.({ status: 'readyToPlay' }));
  expect(view.root.findAllByType('loading' as never)).toHaveLength(0);
  // A clip that can play ends the wait as ready: the sparkles fade as it comes in.
  expect(view.root.findByType('sparkle-end' as never).props.state).toBe('ready');
});
it('keeps its sparkles while it tries again by itself, and ends them at once, with no fade, at the card', withFakeTimers(() => {
  const view = mount();
  renderer.act(() => state.players[0].listener?.({ status: 'error' }));
  expect(view.root.findByType('loading' as never).props.accessibilityLabel).toBe('Loading video');
  expect(view.root.findAllByType('retry-button' as never)).toHaveLength(0);
  failUntilTheCardShows();
  expect(view.root.findAllByType('loading' as never)).toHaveLength(0);
  expect(view.root.findByType('sparkle-end' as never).props.state).toBe('gone');
}));
it('shows an error that occurred before the status listener attached, once the retries fail the same way', withFakeTimers(() => {
  state.initialStatus = 'error';
  const view = mount();
  // Its sparkles stay while the player is given a moment to say why it failed.
  expect(view.root.findByType('loading' as never).props.accessibilityLabel).toBe('Loading video');
  expect(view.root.findAllByType('retry-button' as never)).toHaveLength(0);
  failUntilTheCardShows();
  expect(view.root.findByType('retry-button' as never).props.label).toBe('Retry video');
}));
it('releases a failed player and starts a fresh attempt on explicit retry', withFakeTimers(() => {
  const view = mount();
  failUntilTheCardShows();
  const failed = state.players.at(-1)!;
  const made = state.players.length;
  renderer.act(() => view.root.findByType('retry-button' as never).props.onPress());
  expect(failed.release).toHaveBeenCalledOnce();
  expect(state.players).toHaveLength(made + 1);
  expect(state.players.at(-1)!.play).toHaveBeenCalledOnce();
  expect(view.root.findAllByType('retry-button' as never)).toHaveLength(0);
}));
// expo-video's iOS cache loader gives each request 5 s and fails the whole clip
// at the first answer slower than that: the same clip played on Retry, and
// played uncached (2026-12-04, iPhone simulator, a proxy holding answers 6 s).
it('tries a failed load again by itself, a moment and then longer apart, before it shows the card', withFakeTimers(() => {
  const view = mount();
  renderer.act(() => state.players[0].listener?.({ status: 'error' }));
  renderer.act(() => { vi.advanceTimersByTime(499); });
  expect(state.players).toHaveLength(1);
  renderer.act(() => { vi.advanceTimersByTime(1); });
  expect(state.players).toHaveLength(2);
  expect(state.players[0].release).toHaveBeenCalledOnce();
  expect(view.root.findAllByType('retry-button' as never)).toHaveLength(0);

  renderer.act(() => state.players[1].listener?.({ status: 'error' }));
  renderer.act(() => { vi.advanceTimersByTime(1_999); });
  expect(state.players).toHaveLength(2);
  renderer.act(() => { vi.advanceTimersByTime(1); });
  expect(state.players).toHaveLength(3);

  renderer.act(() => state.players[2].listener?.({ status: 'error' }));
  expect(view.root.findByType('retry-button' as never).props.label).toBe('Retry video');
  // Then nothing more by itself: the card is the reader's.
  renderer.act(() => { vi.advanceTimersByTime(60_000); });
  expect(state.players).toHaveLength(3);
}));
it('plays the clip a retry of its own brought in, with no card', withFakeTimers(() => {
  const view = mount(true);
  renderer.act(() => state.players[0].listener?.({ status: 'error' }));
  renderer.act(() => { vi.advanceTimersByTime(500); });
  renderer.act(() => state.players[1].listener?.({ status: 'readyToPlay' }));
  expect(state.players[1].play).toHaveBeenCalledOnce();
  expect(view.root.findAllByType('retry-button' as never)).toHaveLength(0);
  expect(view.root.findByType('sparkle-end' as never).props.state).toBe('ready');
}));
it('leaves a retry of its own paused where nothing asked for playback', withFakeTimers(() => {
  mount();
  renderer.act(() => state.players[0].listener?.({ status: 'error' }));
  renderer.act(() => { vi.advanceTimersByTime(500); });
  expect(state.players[1].play).not.toHaveBeenCalled();
}));
it('goes around the iPhone\'s video cache once a load has failed, Retry included', withFakeTimers(() => {
  const view = mount();
  expect(state.players[0].source).toEqual({ uri: 'https://media.test/video.mp4', useCaching: true });
  failUntilTheCardShows();
  expect(state.players.slice(1).map(player => player.source)).toEqual([
    { uri: 'https://media.test/video.mp4', useCaching: false },
    { uri: 'https://media.test/video.mp4', useCaching: false },
  ]);
  renderer.act(() => view.root.findByType('retry-button' as never).props.onPress());
  expect(state.players.at(-1)!.source).toEqual({ uri: 'https://media.test/video.mp4', useCaching: false });
}));
it('tries again by itself after Retry is pressed, as after the first failure', withFakeTimers(() => {
  const view = mount();
  failUntilTheCardShows();
  renderer.act(() => view.root.findByType('retry-button' as never).props.onPress());
  const made = state.players.length;
  renderer.act(() => state.players.at(-1)!.listener?.({ status: 'error' }));
  expect(view.root.findAllByType('retry-button' as never)).toHaveLength(0);
  renderer.act(() => { vi.advanceTimersByTime(500); });
  expect(state.players).toHaveLength(made + 1);
}));
it('renews no link for a retry of its own: Retry pressed does that', withFakeTimers(() => {
  const resolveRetryUrl = vi.fn(async () => 'https://media.test/renewed.mp4');
  renderer.act(() => { tree = renderer.create(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} resolveRetryUrl={resolveRetryUrl} />); });
  failUntilTheCardShows();
  expect(resolveRetryUrl).not.toHaveBeenCalled();
  expect(state.players.map(player => (player.source as { uri: string }).uri)).toEqual(Array(3).fill('https://media.test/video.mp4'));
}));
it('preserves lightbox autoplay', () => {
  mount(true);
  expect(state.players[0].play).toHaveBeenCalledOnce();
});
// Android showed previous and next on the reference details player, one of them
// dead, because expo-video applies its documented defaults only once the prop
// is set (2026-10-04).
it('asks for no previous or next button, as each of these players holds one clip', () => {
  expect(mount().root.findByType('video' as never).props.buttonOptions).toEqual({ showPrevious: false, showNext: false });
});
// On Android the Media3 controller shows itself on any paused player, loaded or
// not: a play button exactly over the spinner, "00:00 · 00:00" below it, and its
// bar still up under the retry card (Pixel 9a emulator, 2026-10-04). The player
// is covered until its clip can play.
it('keeps the Android player and its controls out of sight and reach until the clip can play', () => {
  state.os = 'android';
  const view = mount();
  expect(playerShown(view)).toBe(false);
  expect(view.root.findByType('loading' as never).props.accessibilityLabel).toBe('Loading video');
  renderer.act(() => state.players[0].listener?.({ status: 'readyToPlay' }));
  expect(playerShown(view)).toBe(true);
  expect(view.root.findAllByType('loading' as never)).toHaveLength(0);
});
it('covers the Android player with the frame\'s own ground, under the spinner', () => {
  state.os = 'android';
  renderer.act(() => { tree = renderer.create(<RecoverableVideoPreview url="https://media.test/video.mp4" style={[{ height: 300 }, { backgroundColor: '#050506' }]} />); });
  expect(layers(tree!)).toHaveLength(3);
  const [player, cover, spinner] = layers(tree!);
  expect(holdsPlayer(player)).toBe(true);
  expect(cover).toEqual(playerCover(tree!));
  expect(cover.props.style).toEqual({ position: 'absolute', inset: 0, backgroundColor: '#050506' });
  expect(spinner.type).toBe('loading');
});
it('covers an Android player whose frame names no ground with the black a clip sits on', () => {
  state.os = 'android';
  expect(playerCover(mount())?.props.style?.backgroundColor).toBe('#000000');
});
// Covered, not left out or changed: a player mounted late, or mounted without
// its controls and given them at ready (a different native view on Android),
// takes a new surface just as its first frames arrive, which is how a paused
// clip loses its first frame for good.
it('has the Android player mounted with its controls from the first render, and never remounts it', () => {
  state.os = 'android';
  const view = mount();
  const video = view.root.findByType('video' as never);
  expect(holdsPlayer(layers(view)[0])).toBe(true);
  expect(video.props.nativeControls).toBe(true);
  renderer.act(() => state.players[0].listener?.({ status: 'readyToPlay' }));
  expect(view.root.findByType('video' as never)).toBe(video);
  // The player alone, with the sparkle on its way out over it.
  expect(layers(view).filter(layer => layer.type !== 'sparkle-end').map(holdsPlayer)).toEqual([true]);
  expect(video.props.nativeControls).toBe(true);
});
it('shows the Android player when its clip was ready before the status listener attached', () => {
  state.os = 'android';
  state.initialStatus = 'readyToPlay';
  expect(playerShown(mount())).toBe(true);
});
it('covers the Android player under the retry card when its clip fails, before or after it could play', withFakeTimers(() => {
  state.os = 'android';
  state.initialStatus = 'error';
  const failedAtOnce = mount();
  // Covered while it tries again by itself, too.
  expect(playerShown(failedAtOnce)).toBe(false);
  failUntilTheCardShows();
  expect(playerShown(failedAtOnce)).toBe(false);
  expect(failedAtOnce.root.findByType('retry-button' as never).props.label).toBe('Retry video');
  renderer.act(() => failedAtOnce.unmount());

  state.initialStatus = 'loading';
  const failedLater = mount();
  const player = state.players.at(-1)!;
  renderer.act(() => player.listener?.({ status: 'readyToPlay' }));
  expect(playerShown(failedLater)).toBe(true);
  renderer.act(() => player.listener?.({ status: 'error' }));
  expect(playerShown(failedLater)).toBe(false);
}));
it('covers the Android player when its load times out', () => {
  state.os = 'android';
  vi.useFakeTimers();
  try {
    const view = mount();
    renderer.act(() => { vi.advanceTimersByTime(30_000); });
    expect(view.root.findByType('retry-button' as never).props.label).toBe('Retry video');
    expect(playerShown(view)).toBe(false);
  } finally { vi.useRealTimers(); }
});
// Covering it again would blank a clip the viewer is watching each time it stalls.
it('keeps an Android clip that has played in view while it buffers again', () => {
  state.os = 'android';
  const view = mount();
  renderer.act(() => state.players[0].listener?.({ status: 'readyToPlay' }));
  renderer.act(() => state.players[0].listener?.({ status: 'loading' }));
  expect(playerShown(view)).toBe(true);
  expect(view.root.findAllByType('loading' as never)).toHaveLength(1);
});
// On Android a renewed link goes to the player already there, which is given
// each clip once its view has a surface (the tests at the end of this file).
// That player has played, so it stays in view while the renewed clip loads,
// like a clip that buffers.
it('keeps the Android player in view while a renewed link loads on it', withFrames(() => {
  const view = mount();
  renderer.act(() => frameOf(view).props.onLayout());
  nextFrame();
  nextFrame();
  renderer.act(() => state.players[0].listener?.({ status: 'readyToPlay' }));
  state.sourceVersion = 1;
  renderer.act(() => view.update(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} />));
  expect(state.players).toHaveLength(1);
  expect(state.players[0].replaceAsync).toHaveBeenLastCalledWith({ uri: 'https://media.test/video.mp4?version=1', useCaching: true });
  renderer.act(() => state.players[0].listener?.({ status: 'loading' }));
  expect(playerShown(view)).toBe(true);
}));
it('never covers an Android player that draws no controls of its own', () => {
  state.os = 'android';
  renderer.act(() => { tree = renderer.create(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} nativeControls={false} />); });
  expect(playerShown(tree!)).toBe(true);
  renderer.act(() => state.players[0].listener?.({ status: 'error' }));
  expect(playerShown(tree!)).toBe(true);
});
// iOS draws its controls only once there is something to play.
it('never covers the iPhone player, loading or failed', () => {
  const view = mount();
  expect(playerShown(view)).toBe(true);
  renderer.act(() => state.players[0].listener?.({ status: 'error' }));
  expect(playerShown(view)).toBe(true);
});
// On Android an uncached looping player downloads its clip again for every
// repeat it buffers: five times for a paused 12s reference clip (2026-10-02).
it('reads a network clip through the video cache so its loops are not downloaded again', () => {
  mount();
  expect(state.players[0].source).toEqual({ uri: 'https://media.test/video.mp4', useCaching: true });
});
it('keeps reading through the cache when the effective URL renews', () => {
  const view = mount();
  state.sourceVersion = 1;
  renderer.act(() => view.update(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} />));
  expect(state.players[1].source).toEqual({ uri: 'https://media.test/video.mp4?version=1', useCaching: true });
});
it('plays a clip already on the device without copying it into the cache', () => {
  renderer.act(() => { tree = renderer.create(<RecoverableVideoPreview url="file:///data/user/0/app/cache/picked.mp4" style={{ height: 300 }} />); });
  expect(state.players[0].source).toEqual({ uri: 'file:///data/user/0/app/cache/picked.mp4', useCaching: false });
});
// A capped player stops partway through the file and keeps its cache entry
// open, so a second player on the same clip (the details sheet over a tile, the
// lightbox over a result) downloads it again instead of reading the cache.
it('leaves the forward buffer uncapped so the download finishes and other players can read it', () => {
  mount();
  expect(state.players[0]).not.toHaveProperty('bufferOptions');
});
// On the S24 a finger on the clip of a video reference tile opened nothing,
// while its label and a picture tile did (2026-10-05). Without controls,
// expo-video's Android view keeps the touch and forwards it to JS with the
// finger's place inside the clip as its place on the page, so the tile's press
// target saw the finger leave on the first movement. Only a tap with no movement
// (`adb shell input tap`) got through, which is why device checks had missed it.
// The layout of touches does not run here: this holds the prop that keeps the
// player out of their way, and the press itself is checked on a device.
// The view the player sits in: the nearest host `view` above it.
function playerWrapper(view: renderer.ReactTestRenderer) {
  let node = view.root.findByType('video' as never).parent;
  while (node && String(node.type) !== 'view') node = node.parent;
  if (!node) throw new Error('the player has no view around it');
  return node;
}
it('lets touches pass a player that has no controls, so a press reaches what holds it', () => {
  renderer.act(() => { tree = renderer.create(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 72 }} nativeControls={false} />); });
  expect(tree!.root.findByType('video' as never).props.nativeControls).toBe(false);
  const wrapper = playerWrapper(tree!);
  expect(wrapper.props.pointerEvents).toBe('none');
  // A real view, or the flattened hierarchy would hand the player its touches back.
  expect(wrapper.props.collapsable).toBe(false);
});
it('leaves a player with controls its own touches, and a failed one its retry', withFakeTimers(() => {
  const view = mount();
  expect(view.root.findByType('video' as never).props.nativeControls).toBe(true);
  expect(playerWrapper(view).props.pointerEvents).toBe('auto');

  state.initialStatus = 'error';
  renderer.act(() => tree?.unmount());
  renderer.act(() => { tree = renderer.create(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 72 }} nativeControls={false} />); });
  failUntilTheCardShows();
  // The retry card is beside the touch-transparent wrapper, not inside it.
  const wrapper = playerWrapper(tree!);
  expect(wrapper.props.pointerEvents).toBe('none');
  expect(wrapper.findAllByType('retry-button' as never)).toHaveLength(0);
  expect(tree!.root.findByType('retry-button' as never).props.label).toBe('Retry video');
}));
// On the S24 a finger on play did nothing in the Reference details sheet, and a
// tap with no movement played (2026-10-05). The sheet's drag takes a touch-down
// that nothing below it claims, and Android then cancels the touch of a native
// view under the view that claimed it, at the finger's first movement. So the
// player's view says the touch is its own, and the sheet leaves it. Claiming it
// instead left the player holding a touch whose end JS is never told of (a drag
// on the seek bar), and the next press on any button was ignored once. So did
// letting the question go on up: inside a Modal it ends at the Modal's own
// host, which takes it. The view stops the question at itself.
it('has an Android player with controls say its touches are its own, without claiming them or letting anything above be asked', () => {
  state.os = 'android';
  const video = mount().root.findByType('video' as never);
  const touch = { nativeEvent: { target: 41, pageX: 10, pageY: 20 }, stopPropagation: vi.fn() };
  expect(touchBelongsToNativeView(touch as never)).toBe(false);
  expect(video.props.onStartShouldSetResponder(touch)).toBe(false);
  expect(touchBelongsToNativeView(touch as never)).toBe(true);
  expect(touch.stopPropagation).toHaveBeenCalledOnce();
  expect(video.props.onResponderTerminationRequest).toBeUndefined();
});
it('leaves the touches of a player without controls, and of an iPhone’s player, unmarked', () => {
  state.os = 'android';
  renderer.act(() => { tree = renderer.create(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} nativeControls={false} />); });
  expect(tree!.root.findByType('video' as never).props.onStartShouldSetResponder).toBeUndefined();
  renderer.act(() => tree?.unmount());

  state.os = 'ios';
  expect(mount().root.findByType('video' as never).props.onStartShouldSetResponder).toBeUndefined();
});
it('pauses a retained screen on blur and does not resume it automatically on return', () => {
  const view = mount(true);
  const player = state.players[0];
  state.focused = false;
  renderer.act(() => view.update(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} autoPlay />));
  expect(player.pause).toHaveBeenCalledOnce();
  state.focused = true;
  renderer.act(() => view.update(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} autoPlay />));
  expect(state.players).toHaveLength(1);
  expect(player.play).toHaveBeenCalledOnce();
});
it('does not autoplay a replacement source on a hidden screen', () => {
  state.focused = false;
  mount(true);
  expect(state.players[0].play).not.toHaveBeenCalled();
  expect(state.players[0].pause).toHaveBeenCalledOnce();
});
it('does not carry a previous retry autoplay decision, or its way around the cache, into a different result', withFakeTimers(() => {
  state.initialStatus = 'error';
  const view = mount();
  failUntilTheCardShows();
  renderer.act(() => view.root.findByType('retry-button' as never).props.onPress());
  state.initialStatus = 'loading';
  renderer.act(() => view.update(<RecoverableVideoPreview url="https://media.test/another.mp4" style={{ height: 300 }} />));
  const another = state.players.at(-1)!;
  expect(another.source).toEqual({ uri: 'https://media.test/another.mp4', useCaching: true });
  expect(another.play).not.toHaveBeenCalled();
  expect(view.root.findAllByType('retry-button' as never)).toHaveLength(0);
}));

it('preserves pause, position and audio settings when the effective URL renews', () => {
  const view = mount(true);
  const original = state.players[0];
  Object.assign(original, { status: 'readyToPlay', currentTime: 12.5, playing: false, muted: true, volume: 0.4, playbackRate: 1.5 });
  state.sourceVersion = 1;
  renderer.act(() => view.update(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} autoPlay />));
  expect(original.release).toHaveBeenCalledOnce();
  expect(state.players[1]).toMatchObject({ currentTime: 12.5, muted: true, volume: 0.4, playbackRate: 1.5 });
  expect(state.players[1].play).not.toHaveBeenCalled();
  expect(state.players[1].pause).toHaveBeenCalledOnce();
});

it('continues a manually started preview from its position after source renewal', () => {
  const view = mount();
  Object.assign(state.players[0], { currentTime: 9, playing: true });
  state.sourceVersion = 1;
  renderer.act(() => view.update(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} />));
  expect(state.players[1].currentTime).toBe(9);
  expect(state.players[1].play).toHaveBeenCalledOnce();
});

it('keeps an autoplay request when the source renews before the first frame', () => {
  const view = mount(true);
  expect(state.players[0].status).toBe('loading');
  expect(state.players[0].playing).toBe(false);
  state.sourceVersion = 1;
  renderer.act(() => view.update(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} autoPlay />));
  expect(state.players[1].play).toHaveBeenCalledOnce();
  expect(state.players[1].pause).not.toHaveBeenCalled();
});

it('leaves a still-loading result preview paused on renewal when nothing requested playback', () => {
  const view = mount();
  state.sourceVersion = 1;
  renderer.act(() => view.update(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} />));
  expect(state.players[1].play).not.toHaveBeenCalled();
  expect(state.players[1].pause).toHaveBeenCalledOnce();
});

it('does not resume a playing source renewed while its screen is hidden', () => {
  const view = mount();
  Object.assign(state.players[0], { currentTime: 9, playing: true });
  state.focused = false;
  state.sourceVersion = 1;
  renderer.act(() => view.update(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} />));
  expect(state.players[1].currentTime).toBe(9);
  expect(state.players[1].play).not.toHaveBeenCalled();
});

it('renews once before replacing a failed player and ignores repeated presses while pending', withFakeTimers(async () => {
  state.initialStatus = 'error';
  let finish: (url: string) => void = () => undefined;
  const resolveRetryUrl = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
  renderer.act(() => { tree = renderer.create(<RecoverableVideoPreview url="https://media.test/expired.mp4" style={{ height: 300 }} resolveRetryUrl={resolveRetryUrl} />); });
  failUntilTheCardShows();
  const made = state.players.length;
  const press = tree!.root.findByType('retry-button' as never).props.onPress;
  renderer.act(() => { press(); press(); });
  expect(resolveRetryUrl).toHaveBeenCalledOnce();
  expect(state.players).toHaveLength(made);
  expect(tree!.root.findByType('retry-button' as never).props.disabled).toBe(true);
  expect(tree!.root.findByType('retry-button' as never).props.label).toBe('Refreshing video…');
  state.initialStatus = 'readyToPlay';
  await renderer.act(async () => { finish('https://media.test/renewed.mp4'); });
  expect(state.players[made - 1].release).toHaveBeenCalledOnce();
  // Still around the iPhone's cache: the cache's loader is what failed.
  expect(state.players[made].source).toEqual({ uri: 'https://media.test/renewed.mp4', useCaching: false });
  expect(state.players[made].play).toHaveBeenCalledOnce();
}));

it('shows renewal failure without replaying the stale source and permits another retry', withFakeTimers(async () => {
  state.initialStatus = 'error';
  const resolveRetryUrl = vi.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce('https://media.test/new.mp4');
  renderer.act(() => { tree = renderer.create(<RecoverableVideoPreview url="https://media.test/expired.mp4" style={{ height: 300 }} resolveRetryUrl={resolveRetryUrl} />); });
  failUntilTheCardShows();
  const made = state.players.length;
  await renderer.act(async () => { tree!.root.findByType('retry-button' as never).props.onPress(); });
  expect(state.players).toHaveLength(made);
  expect(tree!.root.findByProps({ accessibilityRole: 'alert' }).props.children).toBe('Couldn’t refresh video. Try again.');
  await renderer.act(async () => { tree!.root.findByType('retry-button' as never).props.onPress(); });
  expect(state.players).toHaveLength(made + 1);
}));

it('ignores renewal completing after the selected source changes', withFakeTimers(async () => {
  state.initialStatus = 'error';
  let finish: (url: string) => void = () => undefined;
  const resolveRetryUrl = () => new Promise<string>(resolve => { finish = resolve; });
  renderer.act(() => { tree = renderer.create(<RecoverableVideoPreview url="https://media.test/old.mp4" style={{ height: 300 }} resolveRetryUrl={resolveRetryUrl} />); });
  failUntilTheCardShows();
  const made = state.players.length;
  renderer.act(() => { tree!.root.findByType('retry-button' as never).props.onPress(); });
  state.initialStatus = 'loading';
  renderer.act(() => { tree!.update(<RecoverableVideoPreview url="https://media.test/other.mp4" style={{ height: 300 }} />); });
  await renderer.act(async () => { finish('https://media.test/late.mp4'); });
  expect(state.players).toHaveLength(made + 1);
  expect(state.players[made].source).toEqual({ uri: 'https://media.test/other.mp4', useCaching: true });
  expect(state.players[made].play).not.toHaveBeenCalled();
}));
it('turns a stalled native load into an actionable retry after 30 seconds, and tries nothing more by itself', () => {
  vi.useFakeTimers();
  try {
    const view = mount();
    renderer.act(() => { vi.advanceTimersByTime(30_000); });
    expect(view.root.findByType('retry-button' as never).props.label).toBe('Retry video');
    expect(view.root.findAllByType('loading' as never)).toHaveLength(0);
    // The reader has waited long enough: the card is theirs.
    renderer.act(() => { vi.advanceTimersByTime(60_000); });
    expect(state.players).toHaveLength(1);
  } finally { vi.useRealTimers(); }
});
it('clears the load deadline once native playback is ready', () => {
  vi.useFakeTimers();
  try {
    const view = mount();
    renderer.act(() => { vi.advanceTimersByTime(20_000); state.players[0].listener?.({ status: 'readyToPlay' }); });
    renderer.act(() => { vi.advanceTimersByTime(30_000); });
    expect(view.root.findAllByType('retry-button' as never)).toHaveLength(0);
  } finally { vi.useRealTimers(); }
});

// On Android a paused clip came up with its controls and duration and no
// picture, and stayed that way: 5 mounts in 102 on the Pixel_9a emulator
// (2026-10-05). The player was loading before its view existed, so the decoder
// started on a placeholder surface and was moved to the view's a few
// milliseconds later, and a frame in flight during the move was dropped with
// only a log line (`rendring output error -32`). The player reports that frame
// as rendered all the same. Nothing here can lose a frame, so these hold the
// order that keeps the move from happening: the view first, then the clip.
const CLIP = { uri: 'https://media.test/video.mp4', useCaching: true };
/** The view the preview is drawn in: its layout is what the clip waits for. */
function frameOf(view: renderer.ReactTestRenderer) {
  return view.root.findAllByType('view' as never)[0];
}
function nextFrame() {
  renderer.act(() => { vi.advanceTimersByTime(16); });
}
function withFrames(run: () => void | Promise<void>) {
  return async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 16));
    vi.stubGlobal('cancelAnimationFrame', (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle));
    try {
      state.os = 'android';
      await run();
    } finally {
      renderer.act(() => tree?.unmount());
      tree = undefined;
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  };
}
it('on Android makes the player empty and gives it its clip two frames after its view is laid out', withFrames(() => {
  const view = mount();
  const player = state.players[0];
  expect(player.source).toBeNull();
  // Not on a timer, and not before there is a view to make a surface in.
  renderer.act(() => { vi.advanceTimersByTime(1_000); });
  expect(player.replaceAsync).not.toHaveBeenCalled();
  renderer.act(() => frameOf(view).props.onLayout());
  nextFrame();
  expect(player.replaceAsync).not.toHaveBeenCalled();
  nextFrame();
  expect(player.replaceAsync.mock.calls).toEqual([[CLIP]]);
  expect(state.players).toHaveLength(1);
}));
it('gives the clip once, however often the view is laid out', withFrames(() => {
  const view = mount();
  renderer.act(() => frameOf(view).props.onLayout());
  nextFrame();
  renderer.act(() => frameOf(view).props.onLayout());
  nextFrame();
  nextFrame();
  renderer.act(() => frameOf(view).props.onLayout());
  nextFrame();
  nextFrame();
  expect(state.players[0].replaceAsync).toHaveBeenCalledOnce();
}));
it('gives nothing to a player whose preview is gone before the frames have passed', withFrames(() => {
  const view = mount();
  const player = state.players[0];
  renderer.act(() => frameOf(view).props.onLayout());
  nextFrame();
  renderer.act(() => tree?.unmount());
  tree = undefined;
  nextFrame();
  nextFrame();
  expect(player.replaceAsync).not.toHaveBeenCalled();
}));
it('keeps an autoplay request made before the clip arrives', withFrames(() => {
  const view = mount(true);
  expect(state.players[0].play).toHaveBeenCalledOnce();
  renderer.act(() => frameOf(view).props.onLayout());
  nextFrame();
  nextFrame();
  expect(state.players[0].replaceAsync.mock.calls).toEqual([[CLIP]]);
  expect(state.players[0].pause).not.toHaveBeenCalled();
}));
// A new player for a renewed link would start loading before the view has
// handed it the surface, which is the race over again.
it('on Android hands a renewed link to the same player, which keeps its place', withFrames(async () => {
  const view = mount();
  const player = state.players[0];
  renderer.act(() => frameOf(view).props.onLayout());
  nextFrame();
  nextFrame();
  Object.assign(player, { status: 'readyToPlay', currentTime: 12.5, muted: true, volume: 0.4 });
  state.sourceVersion = 1;
  await renderer.act(async () => { view.update(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} />); });
  expect(state.players).toHaveLength(1);
  expect(player.release).not.toHaveBeenCalled();
  expect(player.replaceAsync).toHaveBeenLastCalledWith({ uri: 'https://media.test/video.mp4?version=1', useCaching: true });
  expect(player).toMatchObject({ currentTime: 12.5, muted: true, volume: 0.4 });
  expect(player.play).not.toHaveBeenCalled();
}));
it('uses the newest link when it is renewed before the view is ready', withFrames(() => {
  const view = mount();
  state.sourceVersion = 1;
  renderer.act(() => view.update(<RecoverableVideoPreview url="https://media.test/video.mp4" style={{ height: 300 }} />));
  renderer.act(() => frameOf(view).props.onLayout());
  nextFrame();
  nextFrame();
  expect(state.players[0].replaceAsync.mock.calls).toEqual([[{ uri: 'https://media.test/video.mp4?version=1', useCaching: true }]]);
}));
it('leaves an iPhone’s player as it was: made with its clip, and not given it again', withFrames(() => {
  state.os = 'ios';
  const view = mount();
  expect(state.players[0].source).toEqual(CLIP);
  renderer.act(() => frameOf(view).props.onLayout());
  nextFrame();
  nextFrame();
  expect(state.players[0].replaceAsync).not.toHaveBeenCalled();
}));

// A load tried again by itself is not the reader asking to play (review,
// 2026-12-04): each automatic attempt started as a first one, so a paused,
// muted clip came back playing aloud, and one started from the native
// controls came back paused.
it('keeps a clip the reader paused and muted paused and muted, from where it was, when its load is tried again', withFakeTimers(() => {
  mount(true);
  const first = state.players[0];
  expect(first.play).toHaveBeenCalledOnce();
  first.status = 'readyToPlay';
  renderer.act(() => first.emit('playingChange', { isPlaying: true }));
  first.muted = true;
  first.currentTime = 4.2;
  renderer.act(() => first.emit('playingChange', { isPlaying: false }));

  renderer.act(() => first.listener?.({ status: 'error' }));
  renderer.act(() => { vi.advanceTimersByTime(AUTOMATIC_VIDEO_RETRY_DELAYS_MS[0]); });

  const next = state.players[1];
  expect(next.play).not.toHaveBeenCalled();
  expect(next).toMatchObject({ muted: true, currentTime: 4.2 });
}));

it('plays again a clip the reader started when its load is tried again, though it stopped as it failed', withFakeTimers(() => {
  mount(false);
  const first = state.players[0];
  expect(first.play).not.toHaveBeenCalled();
  first.status = 'readyToPlay';
  renderer.act(() => first.emit('playingChange', { isPlaying: true }));
  // The failing player stops: that is not a pause.
  first.status = 'error';
  renderer.act(() => first.emit('playingChange', { isPlaying: false }));
  renderer.act(() => first.listener?.({ status: 'error' }));
  renderer.act(() => { vi.advanceTimersByTime(AUTOMATIC_VIDEO_RETRY_DELAYS_MS[0]); });

  expect(state.players[1].play).toHaveBeenCalledOnce();
  expect(state.players[1].muted).toBe(false);
}));

it('plays on Retry, whatever the attempt that failed was doing', withFakeTimers(() => {
  mount(false);
  failUntilTheCardShows();
  const count = state.players.length;
  renderer.act(() => tree!.root.findByType('retry-button' as never).props.onPress());

  expect(state.players).toHaveLength(count + 1);
  expect(state.players.at(-1)!.play).toHaveBeenCalledOnce();
}));

// On iOS a view torn down while its clip is in fullscreen leaves the fullscreen
// presentation up, black, over a player its release has emptied (expo-video 55's
// VideoView.swift), and each attempt after a failure is a new player in a new
// view (review sweep, 2026-12-04).
it('takes an iPhone clip that fails in fullscreen back to the page, and tries again only once it is there', withFakeTimers(() => {
  const view = mount(true);
  const video = view.root.findByType('video' as never);
  renderer.act(() => video.props.onFullscreenEnter());
  renderer.act(() => state.players[0].listener?.({ status: 'error' }));
  expect(state.exitFullscreen).toHaveBeenCalledOnce();
  // Not while the fullscreen is up: the next attempt is a new view, and this
  // one torn down mid-dismissal would leave the fullscreen up (re-review of PR 1038).
  renderer.act(() => { vi.advanceTimersByTime(AUTOMATIC_VIDEO_RETRY_DELAYS_MS[0]); });
  expect(state.players).toHaveLength(1);
  renderer.act(() => video.props.onFullscreenExit());
  renderer.act(() => { vi.advanceTimersByTime(AUTOMATIC_VIDEO_RETRY_DELAYS_MS[0]); });
  expect(state.players).toHaveLength(2);
  // Closed: nothing asks again.
  renderer.act(() => { vi.advanceTimersByTime(FULLSCREEN_EXIT_ASK_MS * FULLSCREEN_EXIT_ASKS); });
  expect(state.exitFullscreen).toHaveBeenCalledOnce();
}));

// expo-video 55's exitFullscreen does nothing until the enter animation has
// completed, and the app hears of the enter as it begins.
it('asks an iPhone fullscreen to close again while its enter animation may still run, and goes on after the last ask whether it closed or not', withFakeTimers(() => {
  const view = mount(true);
  renderer.act(() => view.root.findByType('video' as never).props.onFullscreenEnter());
  renderer.act(() => state.players[0].listener?.({ status: 'error' }));
  for (let ask = 1; ask <= FULLSCREEN_EXIT_ASKS; ask += 1) {
    expect(state.exitFullscreen).toHaveBeenCalledTimes(ask);
    expect(state.players).toHaveLength(1);
    renderer.act(() => { vi.advanceTimersByTime(FULLSCREEN_EXIT_ASK_MS); });
  }
  expect(state.exitFullscreen).toHaveBeenCalledTimes(FULLSCREEN_EXIT_ASKS);
  renderer.act(() => { vi.advanceTimersByTime(AUTOMATIC_VIDEO_RETRY_DELAYS_MS[0]); });
  expect(state.players).toHaveLength(2);
}));

it('takes an iPhone clip back out of a fullscreen entered once its load had failed', withFakeTimers(() => {
  const view = mount(true);
  failUntilTheCardShows();
  expect(state.exitFullscreen).not.toHaveBeenCalled();
  renderer.act(() => view.root.findByType('video' as never).props.onFullscreenEnter());
  for (let ask = 1; ask <= FULLSCREEN_EXIT_ASKS; ask += 1) {
    expect(state.exitFullscreen).toHaveBeenCalledTimes(ask);
    renderer.act(() => { vi.advanceTimersByTime(FULLSCREEN_EXIT_ASK_MS); });
  }
  renderer.act(() => { vi.advanceTimersByTime(FULLSCREEN_EXIT_ASK_MS * FULLSCREEN_EXIT_ASKS); });
  expect(state.exitFullscreen).toHaveBeenCalledTimes(FULLSCREEN_EXIT_ASKS);
}));

/** The unpainted view over the whole frame that takes a failed iPhone attempt's touches, if one is drawn. */
function touchBlocker(view: renderer.ReactTestRenderer) {
  return layers(view).find(layer => layer.type === 'view' && !layer.children && !layer.props.style?.backgroundColor
    && layer.props.style?.position === 'absolute' && layer.props.style.inset === 0
    && (layer.props as { collapsable?: boolean }).collapsable === false);
}

it('keeps a failed iPhone attempt’s controls out of reach while the next is on its way, and never an Android player’s', withFakeTimers(() => {
  const view = mount(true);
  expect(touchBlocker(view)).toBeUndefined();
  renderer.act(() => state.players[0].listener?.({ status: 'error' }));
  expect(touchBlocker(view)).toBeDefined();
  renderer.act(() => { vi.advanceTimersByTime(AUTOMATIC_VIDEO_RETRY_DELAYS_MS[0]); });
  expect(state.players).toHaveLength(2);
  expect(touchBlocker(view)).toBeUndefined();
  renderer.act(() => tree?.unmount());

  state.os = 'android';
  const android = mount(true);
  renderer.act(() => state.players.at(-1)!.listener?.({ status: 'error' }));
  expect(touchBlocker(android)).toBeUndefined();
}));

// On iOS a failed player's status does not stay `error`: the buffer observers
// report `loading` after it (expo-video 55.0.21's VideoPlayerObserver.swift).
it('keeps its card up when a failed player’s status moves on from the error', withFakeTimers(() => {
  const view = mount();
  failUntilTheCardShows();
  expect(view.root.findAllByType('retry-button' as never)).toHaveLength(1);
  renderer.act(() => state.players.at(-1)!.listener?.({ status: 'loading' }));
  expect(view.root.findAllByType('retry-button' as never)).toHaveLength(1);
  expect(view.root.findAllByType('loading' as never)).toHaveLength(0);
}));

it('leaves fullscreen alone for a clip that fails on the page, and on Android, whose next attempt waits for the reader to come back', withFakeTimers(() => {
  const onPage = mount(true);
  const video = onPage.root.findByType('video' as never);
  renderer.act(() => { video.props.onFullscreenEnter(); video.props.onFullscreenExit(); });
  renderer.act(() => state.players[0].listener?.({ status: 'error' }));
  expect(state.exitFullscreen).not.toHaveBeenCalled();
  renderer.act(() => tree?.unmount());

  state.os = 'android';
  const android = mount(true);
  renderer.act(() => android.root.findByType('video' as never).props.onFullscreenEnter());
  renderer.act(() => state.players.at(-1)!.listener?.({ status: 'error' }));
  expect(state.exitFullscreen).not.toHaveBeenCalled();
}));
