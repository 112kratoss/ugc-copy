import { StackRouter, type ParamListBase, type StackNavigationState } from 'expo-router/build/react-navigation/routers/index.js';
import { describe, expect, it } from 'vitest';

import { popToRemixCreator, remixCreatorBelowReel, removeRemixCreator } from '../lib/remix-creator-under-reel';

const tabs = { key: 'tabs-1', name: '(tabs)' };
const creator = (params: Record<string, string | string[]>, key = 'create-1') => ({ key, name: 'create/[tool]', params: { tool: 'video', ...params } });
const reel = (key = 'viewer-1') => ({ key, name: 'viewer', params: { initialId: 'post-9' } });
const profile = { key: 'creator-page-1', name: 'creators/[username]', params: { username: 'fluffy' } };
const stack = (routes: { key: string; name: string; params?: object }[]) => ({ key: 'root', routes });
const kungFuCats = { postId: 'post-9', generationId: 'gen-9' };

describe('remixCreatorBelowReel', () => {
  it('finds the creator the remix row opened this post from', () => {
    const state = stack([tabs, creator({ remix: 'gen-9', remixPost: 'post-9' }), reel()]);
    expect(remixCreatorBelowReel(state, 'viewer-1', kungFuCats)).toEqual({ key: 'create-1', depth: 1 });
  });

  it('finds it under other screens on the way back to the same post', () => {
    const state = stack([tabs, creator({ remix: 'gen-9', remixPost: 'post-9' }), reel('viewer-0'), profile, reel()]);
    expect(remixCreatorBelowReel(state, 'viewer-1', kungFuCats)).toEqual({ key: 'create-1', depth: 3 });
  });

  it('takes the nearest when there are two', () => {
    const state = stack([creator({ remixPost: 'post-9' }, 'create-0'), creator({ remix: 'gen-9', remixPost: 'post-9' }), reel()]);
    expect(remixCreatorBelowReel(state, 'viewer-1', kungFuCats)).toEqual({ key: 'create-1', depth: 1 });
  });

  it('takes a creator a link opened on the post alone', () => {
    const state = stack([tabs, creator({ remixPost: ['post-9'] }), reel()]);
    expect(remixCreatorBelowReel(state, 'viewer-1', kungFuCats)).toEqual({ key: 'create-1', depth: 1 });
  });

  it('leaves a creator for another post, another creation of this one, or none', () => {
    expect(remixCreatorBelowReel(stack([tabs, creator({ remix: 'gen-1', remixPost: 'post-1' }), reel()]), 'viewer-1', kungFuCats)).toBeNull();
    expect(remixCreatorBelowReel(stack([tabs, creator({ remix: 'gen-2', remixPost: 'post-9' }), reel()]), 'viewer-1', kungFuCats)).toBeNull();
    expect(remixCreatorBelowReel(stack([tabs, creator({ prompt: 'cats' }), reel()]), 'viewer-1', kungFuCats)).toBeNull();
  });

  it('never looks above the reel', () => {
    const state = stack([tabs, reel(), creator({ remix: 'gen-9', remixPost: 'post-9' })]);
    expect(remixCreatorBelowReel(state, 'viewer-1', kungFuCats)).toBeNull();
  });

  it('finds nothing without a post, a state or the reel in it', () => {
    const state = stack([tabs, creator({ remix: 'gen-9', remixPost: 'post-9' }), reel()]);
    expect(remixCreatorBelowReel(state, 'viewer-1', { postId: null, generationId: 'gen-9' })).toBeNull();
    expect(remixCreatorBelowReel(undefined, 'viewer-1', kungFuCats)).toBeNull();
    expect(remixCreatorBelowReel(state, 'viewer-2', kungFuCats)).toBeNull();
  });
});

// The actions run through React Navigation's own stack router, as the app's root stack runs them.
describe('the stack actions, through StackRouter', () => {
  const router = StackRouter({});
  const options = { routeNames: ['(tabs)', 'create/[tool]', 'viewer', 'creators/[username]'], routeParamList: {}, routeGetIdList: {} };
  const asNavigationState = (routes: { key: string; name: string; params?: object }[]) => ({
    stale: false as const,
    type: 'stack' as const,
    key: 'root',
    index: routes.length - 1,
    routeNames: options.routeNames,
    preloadedRoutes: [],
    routes,
  }) as unknown as StackNavigationState<ParamListBase>;
  const keysAfter = (state: StackNavigationState<ParamListBase>, action: ReturnType<typeof popToRemixCreator>) => {
    const next = router.getStateForAction(state, action as unknown as Parameters<typeof router.getStateForAction>[1], options);
    return next && 'routes' in next ? next.routes.map((route) => route.key) : null;
  };

  it('pops back to the creator, every screen on it going', () => {
    const routes = [tabs, creator({ remix: 'gen-9', remixPost: 'post-9' }), reel('viewer-0'), profile, reel()];
    const state = asNavigationState(routes);
    const found = remixCreatorBelowReel(state, 'viewer-1', kungFuCats)!;
    expect(keysAfter(state, popToRemixCreator(state, 'viewer-1', found))).toEqual(['tabs-1', 'create-1']);
  });

  it('takes the creator out and keeps the screens above it', () => {
    const routes = [tabs, creator({ remix: 'gen-9', remixPost: 'post-9' }), reel()];
    const state = asNavigationState(routes);
    const found = remixCreatorBelowReel(state, 'viewer-1', kungFuCats)!;
    expect(keysAfter(state, removeRemixCreator(state, found))).toEqual(['tabs-1', 'viewer-1']);
  });
});
