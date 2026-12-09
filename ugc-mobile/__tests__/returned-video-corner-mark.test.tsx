// @vitest-environment node
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, describe, expect, it } from 'vitest';

import { ReturnedVideoCornerMark } from '../components/returned-video-corner-mark';
import { MediaZoomTileKeyContext } from '../lib/media-zoom-video-offer';
import { setReturnedVideoPlaying } from '../lib/returned-video-rest';

const read = (...path: string[]) => readFileSync(join(__dirname, '..', ...path), 'utf8');

const TILE = 'profile:saved-1';
const OTHER_TILE = 'profile:saved-2';

function mount(tileKey: string | null) {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <MediaZoomTileKeyContext.Provider value={tileKey}>
        <ReturnedVideoCornerMark>
          {React.createElement('play-mark')}
        </ReturnedVideoCornerMark>
      </MediaZoomTileKeyContext.Provider>,
    );
  });
  return tree;
}

/** The mark's opacity as drawn now: the animated style resolved at render. */
function markOpacity(tree: renderer.ReactTestRenderer) {
  const frame = tree.root.find((node) => String(node.type) === 'animated-view');
  const style = [frame.props.style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part ?? {}) }), {});
  return style.opacity;
}

afterEach(() => {
  setReturnedVideoPlaying(TILE, false);
  setReturnedVideoPlaying(OTHER_TILE, false);
});

// Max review of PR 1057, finding 3: a ▶ over a clip already playing said the
// clip had yet to be played.
describe('a poster tile\'s ▶ over the clip a closing reel handed it', () => {
  it('shows while the tile holds no moving clip', () => {
    const tree = mount(TILE);
    expect(markOpacity(tree)).toBe(1);
    act(() => tree.unmount());
  });

  it('stands aside while the tile\'s clip moves and comes back as it rests', () => {
    const tree = mount(TILE);
    act(() => setReturnedVideoPlaying(TILE, true));
    expect(markOpacity(tree)).toBe(0);

    act(() => setReturnedVideoPlaying(TILE, false));
    expect(markOpacity(tree)).toBe(1);
    act(() => tree.unmount());
  });

  it('answers only to its own tile\'s clip, and shows outside a zoom tile', () => {
    const tree = mount(OTHER_TILE);
    const loose = mount(null);
    act(() => setReturnedVideoPlaying(TILE, true));
    expect(markOpacity(tree)).toBe(1);
    expect(markOpacity(loose)).toBe(1);
    act(() => {
      tree.unmount();
      loose.unmount();
    });
  });

  it('takes no touches: a press reaches the tile under it', () => {
    const tree = mount(TILE);
    expect(tree.root.find((node) => String(node.type) === 'animated-view').props.pointerEvents).toBe('none');
    act(() => tree.unmount());
  });
});

describe('the grids a reel closes into', () => {
  const search = read('components', 'search-post-masonry.tsx');
  const creator = read('components', 'creator-profile-screen.tsx');
  const profile = read('components', 'profile-dashboard.tsx');
  const explore = read('app', '(tabs)', 'showcase.tsx');

  it('fade the ▶ of every tile that takes a clip back', () => {
    expect(search).toContain('<ReturnedVideoCornerMark><VideoCornerPlay /></ReturnedVideoCornerMark>');
    expect(creator).toMatch(/\{hasVideo \? \(\n\s+<ReturnedVideoCornerMark>\n\s+<View [^\n]*\n\s+<Play /);
    expect(profile).toMatch(/\{item\.mediaKind === 'video' \? \(\n\s+<ReturnedVideoCornerMark>\n\s+<View [^\n]*\n\s+<Play /);
  });

  // Max review of PR 1057, finding 2: on iOS the search pin's ground stood as
  // an empty box the picture arrived in; Explore's pin already drops it.
  it('drop a pin\'s ground while a reel\'s close is to land its picture in it, search as Explore', () => {
    const rule = 'backgroundColor: zoomSource.returnPicture?.covers ? undefined : theme.colors.mediaPlaceholder,';
    expect(explore).toContain(rule);
    expect(search).toContain(rule);
  });

  // Max review of PR 1057, finding 11: a creator's poster-less tile started its
  // own clip beside a returned one.
  it('a creator\'s grid starts no clip of its own while a returned one moves', () => {
    expect(creator).toContain('const returnedClipPlaying = useSyncExternalStore(subscribeToReturnedVideoPlaying, isAnyReturnedVideoPlaying);');
    expect(creator).toContain('const gridClipItemId = isFocused && !returnedClipPlaying ? activeVideoItemId : null;');
    expect(creator).toContain('activeVideoPreview={gridClipItemId === item.item.id}');
    expect(creator).toContain('extraData={`${activeTab}:${gridClipItemId ?? \'\'}`}');
  });
});
