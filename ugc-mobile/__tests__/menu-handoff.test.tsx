// Define React Native development globals for react-test-renderer.
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The navigation container as the hand-off reads it: the focused route, and
 * the `state` event the real container emits once a navigation has been
 * committed. `land` is that event.
 */
const container = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const fake = {
    routeKey: 'home-key',
    listeners,
    ref: {
      isReady: () => true,
      getCurrentRoute: () => ({ key: fake.routeKey, name: fake.routeKey.replace(/-key$/, '') }),
      addListener: (_type: string, callback: () => void) => {
        listeners.add(callback);
        return () => {
          listeners.delete(callback);
        };
      },
    },
    land(routeKey: string) {
      fake.routeKey = routeKey;
      for (const listener of [...listeners]) listener();
    },
  };
  return fake;
});

vi.mock('expo-router', () => ({ useNavigationContainerRef: () => container.ref }));

import { useMenuHandoff, type MenuHandoff } from '../lib/menu-handoff';
import { noteRootScreenArrived, resetRootScreenArrivals } from '../lib/root-screen-arrivals';

type Options = { visible: boolean; onClose: () => void; closeOnNavigationAway?: boolean };

function Harness({ options, onRender }: { options: Options; onRender: (handoff: MenuHandoff<string>) => void }) {
  onRender(useMenuHandoff<string>(options));
  return null;
}

function renderHandoff(options: Options) {
  const renders: MenuHandoff<string>[] = [];
  const element = (next: Options) => <Harness options={next} onRender={(handoff) => renders.push(handoff)} />;
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(element(options));
  });
  return {
    latest: () => renders[renders.length - 1],
    update: (next: Options) => renderer.act(() => tree.update(element(next))),
    unmount: () => renderer.act(() => tree.unmount()),
  };
}

/** A push: expo-router builds the screen a render later, so the route has not moved yet. */
const pushSettings = () => undefined;

beforeEach(() => {
  container.routeKey = 'home-key';
  container.listeners.clear();
});

/**
 * Review of #679, B6: a menu taken off screen while its hand-off waits never
 * leaves, so its owner was never told to close. The reel keys its comments
 * sheet by post: one unmounted there kept the reel's video blocked, and the
 * sheet came back when the post did.
 */
describe('useMenuHandoff when the menu goes mid hand-off', () => {
  it('tells the owner, once, with its latest close', () => {
    const firstClose = vi.fn();
    const latestClose = vi.fn();
    const menu = renderHandoff({ visible: true, onClose: firstClose });

    renderer.act(() => menu.latest().handOff('/settings', pushSettings));
    // The owner re-rendered while the screen was being built.
    menu.update({ visible: true, onClose: latestClose });
    menu.unmount();

    expect(firstClose).not.toHaveBeenCalled();
    expect(latestClose).toHaveBeenCalledTimes(1);
  });

  it('tells the owner nothing more once the menu has left', () => {
    const onClose = vi.fn();
    const menu = renderHandoff({ visible: true, onClose });

    renderer.act(() => menu.latest().handOff('/settings', pushSettings));
    renderer.act(() => container.land('settings-key'));
    expect(onClose).toHaveBeenCalledTimes(1);

    // The owner's close is what takes some menus off screen (Home's sheet).
    menu.unmount();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('tells the owner nothing more after a navigation that went nowhere', () => {
    const onClose = vi.fn();
    const menu = renderHandoff({ visible: true, onClose });

    renderer.act(() => menu.latest().handOff('creator', () => false));
    expect(onClose).toHaveBeenCalledTimes(1);

    menu.unmount();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('tells the owner nothing when no screen was handed off', () => {
    const onClose = vi.fn();
    renderHandoff({ visible: true, onClose }).unmount();

    // Sign out takes the menu's one choice and closes the menu itself.
    const signingOut = renderHandoff({ visible: true, onClose });
    renderer.act(() => {
      expect(signingOut.latest().claim()).toBe(true);
    });
    signingOut.unmount();

    expect(onClose).not.toHaveBeenCalled();
  });
});

/**
 * Review of #679: `handOff` and `claim` were new functions on every render
 * wherever the compiler did not memoize this hook. The comments sheet, which
 * the compiler skips, lists `handOff` among its callbacks' dependencies, so
 * each render rebuilt the author and sign-in handlers of every comment row.
 */
describe('useMenuHandoff callbacks', () => {
  it('keeps handOff and claim through re-renders and a whole hand-off', () => {
    const menu = renderHandoff({ visible: true, onClose: vi.fn() });
    const { handOff, claim } = menu.latest();

    menu.update({ visible: true, onClose: vi.fn() });
    expect(menu.latest().handOff).toBe(handOff);
    expect(menu.latest().claim).toBe(claim);

    renderer.act(() => menu.latest().handOff('/settings', pushSettings));
    renderer.act(() => container.land('settings-key'));
    menu.update({ visible: false, onClose: vi.fn() });

    expect(menu.latest().leaving).toBe(true);
    expect(menu.latest().handOff).toBe(handOff);
    expect(menu.latest().claim).toBe(claim);
  });
});

/**
 * The owner's recording and the Pixel 9a emulator, 2026-11-29: a ☰ row's
 * screen pushed with no animation was drawn about 115 ms after its route had
 * moved, and a menu that left at the route change slid off over Home first. A
 * hand-off that awaits arrival leaves once the root Stack reports the screen
 * shown (`lib/root-screen-arrivals.ts`).
 */
describe('useMenuHandoff awaiting the screen on screen', () => {
  beforeEach(() => {
    resetRootScreenArrivals();
    vi.useRealTimers();
  });

  it('stays through the route change and leaves when the screen is shown', () => {
    const onClose = vi.fn();
    const menu = renderHandoff({ visible: true, onClose });

    renderer.act(() => menu.latest().handOff('/settings', pushSettings, { awaitArrival: true }));
    renderer.act(() => container.land('settings-key'));
    expect(menu.latest().leaving).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    // Nothing is listened to on the navigation container once the route has moved.
    expect(container.listeners.size).toBe(0);

    renderer.act(() => noteRootScreenArrived('settings-key'));
    expect(menu.latest().leaving).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ignores another screen shown meanwhile', () => {
    const menu = renderHandoff({ visible: true, onClose: vi.fn() });

    renderer.act(() => menu.latest().handOff('/settings', pushSettings, { awaitArrival: true }));
    renderer.act(() => container.land('settings-key'));
    renderer.act(() => noteRootScreenArrived('some-other-key'));

    expect(menu.latest().leaving).toBe(false);
  });

  it('leaves at once when the screen was reported before the route was read', () => {
    const menu = renderHandoff({ visible: true, onClose: vi.fn() });

    renderer.act(() => menu.latest().handOff('/settings', pushSettings, { awaitArrival: true }));
    renderer.act(() => {
      noteRootScreenArrived('settings-key');
      container.land('settings-key');
    });

    expect(menu.latest().leaving).toBe(true);
  });

  it('leaves after a while when no appearance is ever reported', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const menu = renderHandoff({ visible: true, onClose });

    renderer.act(() => menu.latest().handOff('/settings', pushSettings, { awaitArrival: true }));
    renderer.act(() => container.land('settings-key'));
    renderer.act(() => {
      vi.advanceTimersByTime(499);
    });
    expect(menu.latest().leaving).toBe(false);

    renderer.act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(menu.latest().leaving).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('still leaves at the route change without awaitArrival', () => {
    const menu = renderHandoff({ visible: true, onClose: vi.fn() });

    renderer.act(() => menu.latest().handOff('/profile', pushSettings));
    renderer.act(() => container.land('profile-key'));

    expect(menu.latest().leaving).toBe(true);
  });
});

/**
 * Review of #977: drawn at the root, the ☰ menu is no longer taken down with a
 * screen, so it closes itself when navigation it did not start moves the
 * focused route (an update-required redirect, a notification, a deep link).
 */
describe('useMenuHandoff closing on navigation it did not start', () => {
  beforeEach(() => {
    resetRootScreenArrivals();
  });

  it('closes when the route moves with no row chosen', () => {
    const onClose = vi.fn();
    renderHandoff({ visible: true, onClose, closeOnNavigationAway: true });

    renderer.act(() => container.land('update-required-key'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('leaves a row\'s own navigation to the hand-off', () => {
    const onClose = vi.fn();
    const menu = renderHandoff({ visible: true, onClose, closeOnNavigationAway: true });

    renderer.act(() => menu.latest().handOff('/settings', pushSettings, { awaitArrival: true }));
    renderer.act(() => container.land('settings-key'));
    expect(onClose).not.toHaveBeenCalled();

    renderer.act(() => noteRootScreenArrived('settings-key'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('listens only while open, and only when asked', () => {
    const onClose = vi.fn();
    const closed = renderHandoff({ visible: false, onClose, closeOnNavigationAway: true });
    renderer.act(() => container.land('other-key'));
    closed.unmount();

    renderHandoff({ visible: true, onClose });
    renderer.act(() => container.land('another-key'));

    expect(onClose).not.toHaveBeenCalled();
  });
});
