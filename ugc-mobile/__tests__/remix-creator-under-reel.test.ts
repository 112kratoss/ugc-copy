import { describe, expect, it } from 'vitest';

import { remixCreatorUnderReel } from '../lib/remix-creator-under-reel';

const tabs = { key: 'tabs-1', name: '(tabs)' };
const creator = (params: Record<string, string | string[]>) => ({ key: 'create-1', name: 'create/[tool]', params: { tool: 'video', ...params } });
const reel = { key: 'viewer-1', name: 'viewer', params: { initialId: 'post-9' } };
const kungFuCats = { postId: 'post-9', generationId: 'gen-9' };

describe('remixCreatorUnderReel', () => {
  it('finds the creator the remix row opened this post from', () => {
    const state = { routes: [tabs, creator({ remix: 'gen-9', remixPost: 'post-9' }), reel] };
    expect(remixCreatorUnderReel(state, 'viewer-1', kungFuCats)).toBe(true);
  });

  it('passes over a post route left between them', () => {
    const state = { routes: [tabs, creator({ remix: 'gen-9', remixPost: 'post-9' }), { key: 'post-1', name: 'post/[id]', params: { id: 'post-9' } }, reel] };
    expect(remixCreatorUnderReel(state, 'viewer-1', kungFuCats)).toBe(true);
  });

  it('takes a creator a link opened on the post alone', () => {
    const state = { routes: [tabs, creator({ remixPost: ['post-9'] }), reel] };
    expect(remixCreatorUnderReel(state, 'viewer-1', kungFuCats)).toBe(true);
  });

  it('leaves a creator for another post, or another creation of this one', () => {
    expect(remixCreatorUnderReel({ routes: [tabs, creator({ remix: 'gen-1', remixPost: 'post-1' }), reel] }, 'viewer-1', kungFuCats)).toBe(false);
    expect(remixCreatorUnderReel({ routes: [tabs, creator({ remix: 'gen-2', remixPost: 'post-9' }), reel] }, 'viewer-1', kungFuCats)).toBe(false);
    expect(remixCreatorUnderReel({ routes: [tabs, creator({ prompt: 'cats' }), reel] }, 'viewer-1', kungFuCats)).toBe(false);
  });

  it('looks only at the screen directly under the reel', () => {
    const state = { routes: [creator({ remix: 'gen-9', remixPost: 'post-9' }), tabs, reel] };
    expect(remixCreatorUnderReel(state, 'viewer-1', kungFuCats)).toBe(false);
  });

  it('finds nothing without a post, a state or the reel in it', () => {
    const state = { routes: [tabs, creator({ remix: 'gen-9', remixPost: 'post-9' }), reel] };
    expect(remixCreatorUnderReel(state, 'viewer-1', { postId: null, generationId: 'gen-9' })).toBe(false);
    expect(remixCreatorUnderReel(undefined, 'viewer-1', kungFuCats)).toBe(false);
    expect(remixCreatorUnderReel(state, 'viewer-2', kungFuCats)).toBe(false);
  });
});
