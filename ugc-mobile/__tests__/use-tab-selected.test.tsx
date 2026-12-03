(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

// The tabs' navigator state as a tab screen reads it: its own route, and the
// route its navigator has chosen. A screen pushed over the tabs is in the root
// stack, so the tabs' choice does not change under it.
const navigation = vi.hoisted(() => ({
  routeKey: 'index-key',
  state: { index: 0, routes: [{ key: 'index-key' }, { key: 'showcase-key' }] },
}));

vi.mock('@react-navigation/native', () => ({
  useRoute: () => ({ key: navigation.routeKey }),
  useNavigationState: <T,>(selector: (state: typeof navigation.state) => T) => selector(navigation.state),
}));

import { useTabSelected } from '../lib/use-tab-selected';

function readSelected() {
  let selected: boolean | undefined;
  function Probe() {
    selected = useTabSelected();
    return null;
  }
  renderer.act(() => {
    renderer.create(<Probe />);
  });
  return selected;
}

describe('useTabSelected', () => {
  it("answers whether this screen is its navigator's chosen tab", () => {
    navigation.state.index = 0;
    expect(readSelected()).toBe(true);
    navigation.state.index = 1;
    expect(readSelected()).toBe(false);
  });
});
