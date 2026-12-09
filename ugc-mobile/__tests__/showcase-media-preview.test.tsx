import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

vi.mock('react-native', () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: vi.fn(async () => false),
    addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  },
  FlatList: ({ data, renderItem, ...props }: MockProps & {
    data?: unknown[];
    renderItem?: (info: { item: unknown; index: number }) => React.ReactNode;
  }) => React.createElement(
    'flat-list',
    props,
    data?.map((entry, index) => renderItem?.({ item: entry, index }))
  ),
  Platform: { OS: 'ios' },
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));

vi.mock('lucide-react-native', () => ({
  Images: (props: MockProps) => React.createElement('images-icon', props),
}));

vi.mock('expo-image', () => ({
  Image: (props: MockProps) => React.createElement('expo-image', props),
}));

vi.mock('@/components/feed-media-frame', () => ({
  FeedMediaFrame: (props: MockProps) => React.createElement('feed-media-frame', props),
}));

vi.mock('@/components/feed-video-preview', () => ({
  FeedVideoPreview: (props: MockProps) => React.createElement('feed-video-preview', props),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined) },
}));

import {
  ShowcaseMediaPreview,
} from '../components/showcase-media-preview';
import { resetAutoplayPreferenceForTests, writeAutoplayPreference, type AutoplayPreference } from '../lib/autoplay-preference';
import { MediaZoomTileShapedContext } from '../lib/media-zoom-tile-shape';
import { getShowcasePreviewMediaItems } from '../lib/showcase-media';
import type { ShowcaseFeedItem, ShowcaseMediaItem } from '../lib/types';

function media(overrides: Partial<ShowcaseMediaItem> = {}): ShowcaseMediaItem {
  return {
    id: 'media-1',
    url: 'https://cdn.example.com/original.jpg',
    previewUrl: null,
    previewThumbhash: null,
    previewCacheKey: 'preview-key',
    gridReady: true,
    mediaKind: 'image',
    contentType: 'image/jpeg',
    originalName: 'original.jpg',
    width: 1024,
    height: 1024,
    durationSeconds: null,
    sortOrder: 0,
    ...overrides,
  };
}

function item(overrides: Partial<ShowcaseFeedItem> = {}): ShowcaseFeedItem {
  return {
    id: 'post-1',
    mediaUrl: 'https://cdn.example.com/original.jpg',
    mediaKind: 'image',
    mediaItems: [media()],
    model: 'manual',
    title: 'Creator post',
    prompt: '',
    body: '',
    category: 'image',
    postFormat: 'media',
    saveCount: 0,
    remixCount: 0,
    commentCount: 0,
    createdAt: '2026-06-01T00:00:00.000Z',
    creator: { id: 'creator-1', username: 'luna', name: 'Luna', avatar: null },
    generationId: null,
    asset: null,
    canRemix: false,
    ...overrides,
  };
}

function renderPreview(element: React.ReactElement) {
  let tree: renderer.ReactTestRenderer | undefined;

  renderer.act(() => {
    tree = renderer.create(element);
  });

  return tree!;
}

function findAllByNodeType(tree: renderer.ReactTestRenderer, type: string) {
  return tree.root.findAll((node) => String(node.type) === type);
}

describe('ShowcaseMediaPreview', () => {
  it.each(['image', 'video'] as const)('reports only the %s cover dimensions, not later carousel slides', (kind) => {
    const onCoverLoad = vi.fn();
    const cover = media({ id: 'cover', mediaKind: kind, previewUrl: 'https://cdn.example.com/cover.webp' });
    const tree = renderPreview(<ShowcaseMediaPreview
      accent="#60a5fa" height={180} width={160} radius={12} recyclingKey="measured-card"
      mediaItems={[cover, media({ id: 'second', previewUrl: 'https://cdn.example.com/second.webp' })]} onCoverLoad={onCoverLoad}
    />);
    const covers = findAllByNodeType(tree, kind === 'video' ? 'feed-video-preview' : 'feed-media-frame');
    const load = kind === 'video' ? covers[0].props.onPosterLoad : covers[0].props.onImageLoad;
    const event = { source: { width: 405, height: 720 } };
    renderer.act(() => load(event));
    expect(onCoverLoad).toHaveBeenCalledWith(event);
    expect(findAllByNodeType(tree, 'feed-media-frame').at(-1)!.props.onImageLoad).toBeUndefined();
    renderer.act(() => tree.unmount());
  });

  describe('inside a tile its zoom source shapes', () => {
    // The source rounds and clips the tile (`MediaZoomSourceView` under UIKit's
    // zoom). Media that rounded itself as well, or drew its outline, showed as
    // a box inside the picture a closing reel shrinks into the tile.
    function frames(shaped: boolean, mediaItems: ShowcaseMediaItem[]) {
      const tree = renderPreview(
        <MediaZoomTileShapedContext.Provider value={shaped}>
          <ShowcaseMediaPreview accent="#60a5fa" height={180} width={160} radius={16} recyclingKey="shaped" mediaItems={mediaItems} />
        </MediaZoomTileShapedContext.Provider>
      );
      const found = [
        ...findAllByNodeType(tree, 'feed-video-preview'),
        ...findAllByNodeType(tree, 'feed-media-frame'),
      ].map((node) => ({ radius: node.props.radius, outlined: node.props.outlined }));
      renderer.act(() => tree.unmount());
      return found;
    }

    const video = media({ id: 'clip', mediaKind: 'video', previewUrl: 'https://cdn.example.com/poster.webp' });
    const picture = media({ id: 'picture', previewUrl: 'https://cdn.example.com/picture.webp' });

    it('draws a video as a plain rectangle with no outline', () => {
      expect(frames(true, [video])).toEqual([{ radius: 0, outlined: false }]);
      expect(frames(false, [video])).toEqual([{ radius: 16, outlined: true }]);
    });

    it('draws a picture as a plain rectangle', () => {
      expect(frames(true, [picture])).toEqual([{ radius: 0, outlined: undefined }]);
      expect(frames(false, [picture])).toEqual([{ radius: 16, outlined: undefined }]);
    });

    it('draws every page of a carousel the same way', () => {
      expect(frames(true, [video, picture])).toEqual([{ radius: 0, outlined: false }, { radius: 0, outlined: undefined }]);
      expect(frames(false, [video, picture])).toEqual([{ radius: 16, outlined: true }, { radius: 16, outlined: undefined }]);
    });

    it('draws a picture that is still being prepared with no corners or outline of its own', () => {
      const plate = (shaped: boolean) => {
        const tree = renderPreview(
          <MediaZoomTileShapedContext.Provider value={shaped}>
            <ShowcaseMediaPreview
              accent="#60a5fa" height={180} width={160} radius={16} recyclingKey="pending"
              mediaItems={[media({ previewUrl: null, previewStatus: 'processing' })]}
            />
          </MediaZoomTileShapedContext.Provider>
        );
        const [view] = findAllByNodeType(tree, 'view');
        const style = view.props.style as { borderRadius: number; borderWidth: number };
        renderer.act(() => tree.unmount());
        return { radius: style.borderRadius, outline: style.borderWidth };
      };

      expect(plate(true)).toEqual({ radius: 0, outline: 0 });
      expect(plate(false)).toEqual({ radius: 16, outline: 1 });
    });
  });

  it('renders a pending plate without fetching the original image when a preview is unavailable', () => {
    const tree = renderPreview(
      <ShowcaseMediaPreview
        accent="#60a5fa"
        height={180}
        mediaItems={[media({ previewUrl: null, previewStatus: 'processing' })]}
        radius={12}
        recyclingKey="creator-profile:post-1"
        width={160}
      />
    );

    expect(findAllByNodeType(tree, 'feed-media-frame')).toHaveLength(0);
    expect(findAllByNodeType(tree, 'images-icon')).toHaveLength(1);
  });

  it('uses a thumbhash for a pending image when one is available', () => {
    const tree = renderPreview(
      <ShowcaseMediaPreview
        accent="#60a5fa"
        height={180}
        mediaItems={[media({
          previewUrl: null,
          previewStatus: 'processing',
          previewThumbhash: 'thumbhash-value',
        })]}
        radius={12}
        recyclingKey="creator-profile:post-1"
        width={160}
      />
    );

    const [placeholder] = findAllByNodeType(tree, 'expo-image');
    expect(placeholder.props.placeholder).toEqual({ thumbhash: 'thumbhash-value' });
    expect(findAllByNodeType(tree, 'feed-media-frame')).toHaveLength(0);
    expect(findAllByNodeType(tree, 'images-icon')).toHaveLength(0);
  });

  it('does not fetch the original when preview generation has failed', () => {
    const tree = renderPreview(
      <ShowcaseMediaPreview
        accent="#60a5fa"
        height={180}
        mediaItems={[media({ previewUrl: null, previewStatus: 'failed' })]}
        radius={12}
        recyclingKey="creator-profile:post-1"
        width={160}
      />
    );

    expect(findAllByNodeType(tree, 'feed-media-frame')).toHaveLength(0);
    expect(findAllByNodeType(tree, 'images-icon')).toHaveLength(1);
  });

  it('falls back to the original image when a generated preview fails', () => {
    const tree = renderPreview(
      <ShowcaseMediaPreview
        accent="#60a5fa"
        height={180}
        mediaItems={[media({ previewUrl: 'https://cdn.example.com/preview.webp' })]}
        radius={12}
        recyclingKey="creator-profile:post-1"
        width={160}
      />
    );

    expect(findAllByNodeType(tree, 'feed-media-frame')[0].props.url).toBe('https://cdn.example.com/preview.webp');
    renderer.act(() => {
      findAllByNodeType(tree, 'feed-media-frame')[0].props.onImageError();
    });
    expect(findAllByNodeType(tree, 'feed-media-frame')[0].props.url).toBe('https://cdn.example.com/original.jpg');
  });

  // Home asks whether the media is gone (lib/gone-feed-media.ts): at the
  // preview's failure, while the original is still tried, and at the original's.
  it('reports each failed picture of a slide with the slide’s media', () => {
    const onMediaUnavailable = vi.fn();
    const slide = media({ previewUrl: 'https://cdn.example.com/preview.webp' });
    const tree = renderPreview(
      <ShowcaseMediaPreview
        accent="#60a5fa"
        height={180}
        mediaItems={[slide]}
        onMediaUnavailable={onMediaUnavailable}
        radius={12}
        recyclingKey="home-feed:post-1"
        width={160}
      />
    );

    renderer.act(() => findAllByNodeType(tree, 'feed-media-frame')[0].props.onImageError());
    expect(onMediaUnavailable).toHaveBeenCalledWith(slide);
    expect(findAllByNodeType(tree, 'feed-media-frame')[0].props.url).toBe('https://cdn.example.com/original.jpg');

    renderer.act(() => findAllByNodeType(tree, 'feed-media-frame')[0].props.onImageError());
    expect(onMediaUnavailable).toHaveBeenCalledTimes(2);
    renderer.act(() => tree.unmount());
  });

  it('reports a failed picture from the carousel slide it is on', () => {
    const onMediaUnavailable = vi.fn();
    const second = media({ id: 'second', url: 'https://cdn.example.com/second.jpg', previewUrl: 'https://cdn.example.com/second.webp' });
    const tree = renderPreview(
      <ShowcaseMediaPreview
        accent="#60a5fa"
        height={180}
        mediaItems={[media({ previewUrl: 'https://cdn.example.com/preview.webp' }), second]}
        onMediaUnavailable={onMediaUnavailable}
        radius={12}
        recyclingKey="home-feed:post-1"
        width={160}
      />
    );

    renderer.act(() => findAllByNodeType(tree, 'feed-media-frame')[1].props.onImageError());
    expect(onMediaUnavailable).toHaveBeenCalledWith(second);
    renderer.act(() => tree.unmount());
  });

  it('uses the feed video preview with the supplied poster', () => {
    const tree = renderPreview(
      <ShowcaseMediaPreview
        accent="#fb7185"
        height={180}
        mediaItems={[media({
          id: 'video-1',
          url: 'https://cdn.example.com/original.mp4',
          previewUrl: 'https://cdn.example.com/poster.webp',
          mediaKind: 'video',
          contentType: 'video/mp4',
        })]}
        radius={12}
        recyclingKey="creator-profile:video-1"
        videoActivation="never"
        videoBackdrop="none"
        videoContentFit="cover"
        width={160}
      />
    );

    const [video] = findAllByNodeType(tree, 'feed-video-preview');
    expect(video.props.url).toBe('https://cdn.example.com/original.mp4');
    expect(video.props.previewUrl).toBe('https://cdn.example.com/poster.webp');
    expect(video.props.active).toBe(false);
    expect(video.props.videoBackdrop).toBe('none');
    expect(video.props.videoContentFit).toBe('cover');
  });

  it('requests a first frame for a video when no poster exists', () => {
    const tree = renderPreview(
      <ShowcaseMediaPreview
        accent="#fb7185"
        height={180}
        mediaItems={[media({
          id: 'video-without-poster',
          url: 'https://cdn.example.com/original.mp4',
          mediaKind: 'video',
          contentType: 'video/mp4',
        })]}
        radius={12}
        recyclingKey="creator-profile:video-without-poster"
        videoActivation="when-poster-missing"
        width={160}
      />
    );

    const [video] = findAllByNodeType(tree, 'feed-video-preview');
    expect(video.props.active).toBe(true);
  });

  it('hands a prepared video a paused player without playing it', () => {
    const tree = renderPreview(
      <ShowcaseMediaPreview
        accent="#fb7185"
        height={180}
        mediaItems={[media({
          id: 'video-next',
          url: 'https://cdn.example.com/original.mp4',
          previewUrl: 'https://cdn.example.com/poster.webp',
          mediaKind: 'video',
          contentType: 'video/mp4',
        })]}
        radius={12}
        recyclingKey="home-feed:video-next"
        videoActivation="prepared"
        width={160}
      />
    );

    const [video] = findAllByNodeType(tree, 'feed-video-preview');
    expect(video.props.active).toBe(false);
    expect(video.props.prepared).toBe(true);
  });

  it('keeps every media item available in a swipeable preview', () => {
    const tree = renderPreview(
      <ShowcaseMediaPreview
        accent="#60a5fa"
        height={180}
        mediaItems={[
          media({ id: 'image-1', previewUrl: 'https://cdn.example.com/image-1.preview.webp' }),
          media({ id: 'video-1', mediaKind: 'video', url: 'https://cdn.example.com/original.mp4' }),
        ]}
        radius={12}
        recyclingKey="creator-profile:post-1"
        width={160}
      />
    );

    expect(findAllByNodeType(tree, 'feed-media-frame')).toHaveLength(1);
    expect(findAllByNodeType(tree, 'feed-video-preview')).toHaveLength(1);
    expect(findAllByNodeType(tree, 'flat-list')).toHaveLength(1);
    const [list] = findAllByNodeType(tree, 'flat-list');
    expect(list.props.initialNumToRender).toBe(1);
    expect(list.props.maxToRenderPerBatch).toBe(2);
    expect(list.props.windowSize).toBe(3);
  });

  /**
   * The feed suspends its own vertical scrolling while a card's media is swiped
   * sideways, so these reports are a lock on the whole list. Gestures: "if you
   * don't clearly communicate why a gesture doesn't work, people might think
   * your app has frozen" — and a lock that is taken and never given back is
   * exactly that, with the feed unable to scroll at all.
   */
  describe('reporting a sideways drag to the feed', () => {
    function renderCarousel(onScrollToggle: (scrolling: boolean) => void) {
      const tree = renderPreview(
        <ShowcaseMediaPreview
          accent="#60a5fa"
          height={180}
          mediaItems={[
            media({ id: 'image-1', previewUrl: 'https://cdn.example.com/image-1.preview.webp' }),
            media({ id: 'image-2', previewUrl: 'https://cdn.example.com/image-2.preview.webp' }),
          ]}
          onScrollToggle={onScrollToggle}
          radius={12}
          recyclingKey="showcase:post-1"
          width={160}
        />
      );
      const [list] = findAllByNodeType(tree, 'flat-list');
      return { tree, list };
    }

    it('reports one release for a drag that ends and then runs out of momentum', () => {
      const onScrollToggle = vi.fn();
      const { list } = renderCarousel(onScrollToggle);

      renderer.act(() => {
        list.props.onScrollBeginDrag();
        list.props.onScrollEndDrag();
        list.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 160 } } });
      });

      // Two `false`s from one drag would take the feed's counter below zero.
      expect(onScrollToggle.mock.calls.map(([scrolling]) => scrolling)).toEqual([true, false]);
    });

    it('releases the lock when the cell is torn down mid-drag', () => {
      const onScrollToggle = vi.fn();
      const { tree, list } = renderCarousel(onScrollToggle);

      renderer.act(() => { list.props.onScrollBeginDrag(); });
      expect(onScrollToggle).toHaveBeenLastCalledWith(true);

      renderer.act(() => { tree.unmount(); });

      expect(onScrollToggle).toHaveBeenLastCalledWith(false);
    });
  });

  // Feed ranking v4, §4: Home reports how far a card's video played inline, as
  // a share of the post's video: a teaser is the head of a long clip.
  describe('inline progress', () => {
    function renderVideo(overrides: Partial<ShowcaseMediaItem>, onVideoProgress?: (progress: number, durationMs: number | null) => void) {
      const tree = renderPreview(
        <ShowcaseMediaPreview
          accent="#fb7185"
          height={180}
          mediaItems={[media({
            id: 'video-1',
            url: 'https://cdn.example.com/original.mp4',
            previewUrl: 'https://cdn.example.com/poster.webp',
            mediaKind: 'video',
            contentType: 'video/mp4',
            ...overrides,
          })]}
          radius={12}
          recyclingKey="home-feed:video-1"
          videoActivation="visible"
          onVideoProgress={onVideoProgress}
          width={160}
        />
      );
      return findAllByNodeType(tree, 'feed-video-preview')[0];
    }

    it("reports a clip streamed whole against its own length", () => {
      const onVideoProgress = vi.fn();
      const video = renderVideo({ feedStreamUrl: 'https://cdn.example.com/clip.feed.mp4', durationSeconds: 12 }, onVideoProgress);

      video.props.onPlaybackTime(3, 12);
      expect(onVideoProgress).toHaveBeenCalledWith(0.25, 12_000);
    });

    it("reports a teaser's play against the whole clip it opens", () => {
      const onVideoProgress = vi.fn();
      const teaser = 'https://cdn.example.com/clip.teaser.mp4';
      const video = renderVideo({ teaserUrl: teaser, feedStreamUrl: teaser, durationSeconds: 95.5 }, onVideoProgress);

      video.props.onPlaybackTime(7.9, 8);
      expect(onVideoProgress).toHaveBeenCalledWith(7.9 / 95.5, 95_500);
    });

    it('tells a teaser tile which file the reel will hand back, and a tile that streams the reel\'s own file none', () => {
      const teaser = 'https://cdn.example.com/clip.teaser.mp4';
      const rendition = 'https://cdn.example.com/clip.feed.mp4';
      const long = renderVideo({ teaserUrl: teaser, feedStreamUrl: teaser, renditionUrl: rendition, durationSeconds: 38 });
      expect(long.props.lendableStreamUrl).toBeNull();
      expect(long.props.returnStreamUrl).toBe(rendition);

      const short = renderVideo({ feedStreamUrl: rendition, renditionUrl: rendition, durationSeconds: 12 });
      expect(short.props.lendableStreamUrl).toBe(rendition);
      expect(short.props.returnStreamUrl).toBeNull();
    });

    it('reports nothing for a teaser of a clip whose length is unknown', () => {
      const onVideoProgress = vi.fn();
      const teaser = 'https://cdn.example.com/clip.teaser.mp4';
      const video = renderVideo({ teaserUrl: teaser, feedStreamUrl: teaser, durationSeconds: null }, onVideoProgress);

      video.props.onPlaybackTime(4, 8);
      expect(onVideoProgress).not.toHaveBeenCalled();
    });

    it('asks a tile for no time where no one listens', () => {
      expect(renderVideo({ feedStreamUrl: 'https://cdn.example.com/clip.feed.mp4' }).props.onPlaybackTime).toBeUndefined();
    });
  });

  describe('under Autoplay previews (Settings → Playback)', () => {
    afterEach(() => resetAutoplayPreferenceForTests());

    const clip = (overrides: Partial<ShowcaseMediaItem> = {}) => media({
      id: 'clip',
      url: 'https://cdn.example.com/clip.mp4',
      previewUrl: 'https://cdn.example.com/clip.webp',
      mediaKind: 'video',
      contentType: 'video/mp4',
      ...overrides,
    });

    function renderClip(videoActivation: 'visible' | 'prepared' | 'when-poster-missing', mediaItems = [clip()]) {
      return renderPreview(
        <ShowcaseMediaPreview
          accent="#fb7185" height={180} width={160} radius={12} recyclingKey="home-feed:clip"
          mediaItems={mediaItems} videoActivation={videoActivation}
        />
      );
    }

    function player(videoActivation: 'visible' | 'prepared' | 'when-poster-missing', mediaItems = [clip()]) {
      const tree = renderClip(videoActivation, mediaItems);
      const [video] = findAllByNodeType(tree, 'feed-video-preview');
      const state = { active: video.props.active, prepared: video.props.prepared };
      renderer.act(() => tree.unmount());
      return state;
    }

    it.each(['wifi', 'always'] as AutoplayPreference[])('plays and prepares as the feed asks under %s', (preference) => {
      resetAutoplayPreferenceForTests(preference);
      expect(player('visible')).toEqual({ active: true, prepared: false });
      expect(player('prepared')).toEqual({ active: false, prepared: true });
      expect(player('when-poster-missing', [clip({ previewUrl: null })])).toEqual({ active: true, prepared: false });
    });

    it('keeps every video on its poster under Never, as Reduce Motion does', () => {
      resetAutoplayPreferenceForTests('never');
      expect(player('visible')).toEqual({ active: false, prepared: false });
      expect(player('prepared')).toEqual({ active: false, prepared: false });
      expect(player('when-poster-missing', [clip({ previewUrl: null })])).toEqual({ active: false, prepared: false });
      // A carousel's current page as well.
      expect(player('visible', [clip(), media({ id: 'second' })])).toEqual({ active: false, prepared: false });
    });

    it('turns a playing preview back into its poster the moment Never is chosen', async () => {
      resetAutoplayPreferenceForTests('always');
      const tree = renderClip('visible');
      expect(findAllByNodeType(tree, 'feed-video-preview')[0].props.active).toBe(true);

      await renderer.act(() => writeAutoplayPreference('never'));
      expect(findAllByNodeType(tree, 'feed-video-preview')[0].props.active).toBe(false);

      await renderer.act(() => writeAutoplayPreference('wifi'));
      expect(findAllByNodeType(tree, 'feed-video-preview')[0].props.active).toBe(true);
      renderer.act(() => tree.unmount());
    });
  });

  it('does not disguise a legacy post-level source URL as an image preview', () => {
    const previews = getShowcasePreviewMediaItems(item({ mediaItems: undefined }));

    expect(previews).toHaveLength(1);
    expect(previews[0].mediaKind).toBe('image');
    expect(previews[0].url).toBe('https://cdn.example.com/original.jpg');
    expect(previews[0].previewUrl).toBeNull();
  });
});
