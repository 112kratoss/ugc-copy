import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ OS: 'android' as 'android' | 'ios' }));

vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('react-native-reanimated', () => ({
  makeMutable: <T,>(initial: T) => {
    let value = initial;
    return {
      get value() {
        return value;
      },
      set value(next: T) {
        value = next;
      },
      get: () => value,
      set: (next: T) => {
        value = next;
      },
    };
  },
}));

const source = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');

describe('the screen under an open reel', () => {
  beforeEach(() => {
    vi.resetModules();
    platform.OS = 'android';
  });

  it('is hidden on Android and shown again', async () => {
    const underlay = await import('@/lib/zoom-underlay');
    expect(underlay.zoomUnderlayHidden.get()).toBe(0);
    underlay.setZoomUnderlayHidden(true);
    expect(underlay.zoomUnderlayHidden.get()).toBe(1);
    underlay.setZoomUnderlayHidden(false);
    expect(underlay.zoomUnderlayHidden.get()).toBe(0);
  });

  // Out of layout under a resting reel (`display: 'none'`), the grid came back
  // from a second post's reel at the offset of the first: the store build's
  // scroll view clamps to its content as it turns visible, and the content's
  // native frame was still an earlier hide's (owner's S24, 2026-11-28).
  it('never leaves layout: hiding sets no timer and nothing but the opacity', async () => {
    vi.useFakeTimers();
    try {
      const underlay = await import('@/lib/zoom-underlay');
      underlay.setZoomUnderlayHidden(true);
      expect(vi.getTimerCount()).toBe(0);
      // The reel's close flag beside it is for the rail over the root navigator (W7).
      expect(Object.keys(underlay).sort()).toEqual([
        'ZOOM_UNDERLAY_HIDES',
        'setZoomReelClosing',
        'setZoomUnderlayHidden',
        'useZoomReelClosing',
        'useZoomReelRoute',
        'zoomUnderlayHidden',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is left alone on iOS, where the stack has its own pop gesture', async () => {
    platform.OS = 'ios';
    const underlay = await import('@/lib/zoom-underlay');
    underlay.setZoomUnderlayHidden(true);
    expect(underlay.zoomUnderlayHidden.get()).toBe(0);
  });

  it('is hidden once the reel is uncovered, and back for a close, an exit and an unmount', () => {
    const zoom = source('components/media-zoom.tsx');
    const finishOpen = zoom.slice(zoom.indexOf('const finishOpen = useCallback'), zoom.indexOf('const handoff = useCallback'));
    expect(finishOpen).toContain('setZoomUnderlayHidden(true)');
    const dismiss = zoom.slice(zoom.indexOf('const dismiss = useCallback'), zoom.indexOf('handle.measure((rect) =>'));
    expect(dismiss).toContain('setZoomUnderlayHidden(false)');
    const leave = zoom.slice(zoom.indexOf('const leave = useCallback'), zoom.indexOf('const returnableVideo = useCallback'));
    expect(leave).toContain('setZoomUnderlayHidden(false)');
    expect(leave).toContain('useEffect(() => () => setZoomUnderlayHidden(false), [])');
    // A reel replaced or popped by any other navigation brings the screen back,
    // through its route's events (rendered below). Since Expo Router 58 that is
    // heard once the removal is committed (`lib/route-removal.ts`), not before it.
    expect(leave).toContain('useZoomReelRoute(navigation);');
    expect(source('lib/zoom-underlay.ts').replace(/\s+/g, ' ')).toContain(
      'listenForRouteRemoval(navigation, () => { setZoomUnderlayHidden(false); setZoomReelClosing(true); });',
    );
    // With the flight's own values, so the screen beneath is drawn in the close's first moving frame.
    const flight = zoom.slice(zoom.indexOf('function startZoomFlight('), zoom.indexOf('function takeOffZoomFlight('));
    expect(flight).toContain("if (spec.direction === 'close') setZoomUnderlayHidden(false);");
  });

  it("says a reel's close has begun wherever the screen beneath comes back, and not before (W7)", () => {
    const zoom = source('components/media-zoom.tsx');
    const dismiss = zoom.slice(zoom.indexOf('const dismiss = useCallback'), zoom.indexOf('handle.measure((rect) =>'));
    expect(dismiss).toContain('setZoomReelClosing(true)');
    const leave = zoom.slice(zoom.indexOf('const leave = useCallback'), zoom.indexOf('const returnableVideo = useCallback'));
    expect(leave).toContain('setZoomReelClosing(true)');
    // Cleared as a reel opens: by its flight, before the reel is pushed, or by
    // its stage for one opened without a flight. Never as a stage goes: the pop
    // reaches the navigator's state later, and the rail would leave before it.
    const flight = zoom.slice(zoom.indexOf('function startZoomFlight('), zoom.indexOf('function takeOffZoomFlight('));
    expect(flight).toContain("setZoomReelClosing(spec.direction === 'close');");
    expect(leave).toContain('useEffect(() => setZoomReelClosing(false), []);');
    expect(zoom).not.toMatch(/return \(\) => setZoomReelClosing/);
    const finishOpen = zoom.slice(zoom.indexOf('const finishOpen = useCallback'), zoom.indexOf('const handoff = useCallback'));
    expect(finishOpen).not.toContain('setZoomReelClosing');
    // The rail over the root navigator reads it in its render, under a reel only, and nothing else does.
    const rail = source('components/pushed-screen-shell.tsx');
    expect(rail).toContain('const closing = useZoomReelClosing();');
    expect(rail).toContain("const seen = state !== 'under-reel' || closing;");
    expect(rail).not.toContain('useAnimatedStyle');
    expect(source('app/(tabs)/_layout.tsx')).not.toContain('ZoomReelClosing');
  });

  it("tells its readers when a reel's close begins, once", async () => {
    const underlay = await import('@/lib/zoom-underlay');
    const React = await import('react');
    const renderer = (await import('react-test-renderer')).default;
    const seen: boolean[] = [];
    function Reader() {
      seen.push(underlay.useZoomReelClosing());
      return null;
    }
    let tree!: ReturnType<typeof renderer.create>;
    renderer.act(() => {
      tree = renderer.create(React.createElement(Reader));
    });
    renderer.act(() => underlay.setZoomReelClosing(true));
    renderer.act(() => underlay.setZoomReelClosing(true));
    renderer.act(() => underlay.setZoomReelClosing(false));
    expect(seen).toEqual([false, true, false]);
    renderer.act(() => tree.unmount());
  });

  // Review of #1035, finding 2: the flag was cleared only by an open, so a reel
  // back in front after a later reel's close read as closing, and the rail
  // beside its creator's page (`seen = state !== 'under-reel' || closing`)
  // stood over it.
  it('is not left closing for a reel back in front after a later reel closed: reel A, its creator, reel B, close B, Back', async () => {
    const underlay = await import('@/lib/zoom-underlay');
    const React = await import('react');
    const renderer = (await import('react-test-renderer')).default;
    /** A reel route's events, as React Navigation sends them to its screen. */
    function reelRoute() {
      const listeners = new Map<string, Set<() => void>>();
      return {
        addListener(event: string, listener: () => void) {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event)!.add(listener);
          return () => {
            listeners.get(event)!.delete(listener);
          };
        },
        emit(event: 'focus' | 'blur' | 'removed') {
          renderer.act(() => listeners.get(event)?.forEach((listener) => listener()));
        },
      };
    }
    /** The reel's stage as far as the flag goes: `useMediaZoomStage` follows its route. */
    function Stage({ route }: { route: ReturnType<typeof reelRoute> }) {
      underlay.useZoomReelRoute(route);
      return null;
    }
    let closing = false;
    function Rail() {
      closing = underlay.useZoomReelClosing();
      return null;
    }
    const mount = (node: React.ReactElement) => {
      let tree!: ReturnType<typeof renderer.create>;
      renderer.act(() => {
        tree = renderer.create(node);
      });
      return tree;
    };
    const rail = mount(React.createElement(Rail));
    const reelA = reelRoute();
    const reelB = reelRoute();

    // A creator's page → a post: reel A's flight clears the flag before the push.
    renderer.act(() => underlay.setZoomReelClosing(false));
    const stageA = mount(React.createElement(Stage, { route: reelA }));
    reelA.emit('focus');
    // Covered and back before it was uncovered: its flight still needs the tabs.
    reelA.emit('blur');
    reelA.emit('focus');
    expect(underlay.zoomUnderlayHidden.get()).toBe(0);
    // Uncovered and settled (`media-zoom.tsx`): the tab screen beneath is hidden.
    underlay.setZoomUnderlayHidden(true);
    // Its creator's page pushed over it, then one of their posts: reel B. The
    // route goes by what was last written, never a JS read of the mutable: that
    // syncs with the UI thread and can miss a write posted in the same moment.
    const uiRead = vi.spyOn(underlay.zoomUnderlayHidden, 'get').mockReturnValue(0);
    reelA.emit('blur');
    expect(uiRead).not.toHaveBeenCalled();
    uiRead.mockRestore();
    renderer.act(() => underlay.setZoomReelClosing(false));
    const stageB = mount(React.createElement(Stage, { route: reelB }));
    reelB.emit('focus');
    expect(closing).toBe(false);
    // Close B: from the close's first frame (`dismiss`), and as its route goes.
    renderer.act(() => underlay.setZoomReelClosing(true));
    reelB.emit('removed');
    renderer.act(() => stageB.unmount());
    // B's close showed the tab screen again, the one flag being every reel's.
    expect(underlay.zoomUnderlayHidden.get()).toBe(0);
    // The creator's page is back beside the rail, the flag still set for the pop.
    expect(closing).toBe(true);
    // Back: reel A in front again, its rail hidden under it.
    reelA.emit('focus');
    expect(closing).toBe(false);
    // And the tab screen under it hidden again: left shown, Explore was drawn
    // under reel A's video and read by TalkBack (the emulator at 701×841, W6).
    expect(underlay.zoomUnderlayHidden.get()).toBe(1);
    // Reel A closes as any reel does.
    reelA.emit('removed');
    expect(closing).toBe(true);
    expect(underlay.zoomUnderlayHidden.get()).toBe(0);
    renderer.act(() => stageA.unmount());
    // Unmounted, a stage hears nothing more, once the microtask that ends its
    // removal listener has run (`lib/route-removal.ts`).
    await Promise.resolve();
    renderer.act(() => underlay.setZoomReelClosing(false));
    reelA.emit('removed');
    expect(closing).toBe(false);
    renderer.act(() => rail.unmount());
  });

  it('is the tab screens, wrapped as one animated view', () => {
    const tabs = source('app/(tabs)/_layout.tsx');
    expect(tabs).toContain("import { zoomUnderlayHidden } from '@/lib/zoom-underlay'");
    // Only the tabs a reel covers: tabs pushed above a reel are focused and stay drawn.
    expect(tabs).toContain('opacity: 1 - zoomUnderlayHidden.value * covered.value');
    // And nothing else: no `display`, on this view or one of its own around the tabs.
    const underlayStyle = tabs.slice(tabs.indexOf('const underlayStyle = useAnimatedStyle('), tabs.indexOf('<Animated.View style={[styles.fill, underlayStyle]}>'));
    expect(underlayStyle.replace(/\s+/g, ' ')).toContain('useAnimatedStyle(() => ({ opacity: 1 - zoomUnderlayHidden.value * covered.value, }));');
    expect(tabs).not.toMatch(/display\s*:/);
    expect(tabs).toContain('useSharedValue(navigation.isFocused() ? 0 : 1)');
    expect(tabs).toContain("navigation.addListener('focus', () => covered.set(0))");
    expect(tabs).toContain("navigation.addListener('blur', () => covered.set(1))");
    // The navigator, with the dock, the rail or the sidebar its bar draws, is
    // inside that view: the view holds `ShellTabs` once, and only `ShellTabs`
    // renders `<Tabs>`.
    const underlay = tabs.slice(
      tabs.indexOf('<Animated.View style={[styles.fill, underlayStyle]}>'),
      tabs.indexOf('</Animated.View>'),
    );
    expect(underlay).toContain('<ShellTabs />');
    expect(tabs.split('<ShellTabs').length - 1).toBe(1);
    expect(tabs.indexOf('<Tabs')).toBeGreaterThan(tabs.indexOf('function ShellTabs()'));
    expect(tabs.slice(tabs.indexOf('function ShellTabs()'))).toContain('</Tabs>');
  });

  // The rule the tabs broke holds for any view over a list (`.claude/rules/mobile-runtime.md`): a new
  // `display: 'none'` in the app's own code fails here, so its author reads the rule first. One a list
  // can never sit under is added to the list below, with the reason.
  it('is not joined by another view that leaves layout', () => {
    const known = [
      // Help & Support's three panes, each a FlatList, there before the rule. Checked on the Pixel 9a
      // emulator 2026-11-28: Updates grown by Show more between two pane switches kept its place, so
      // the fault, seen with Explore's FlashList, did not show here.
      'app/support.tsx',
    ];
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(__dirname, '..', dir), { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(path);
        else if (/\.tsx?$/.test(entry.name)) {
          const code = source(path).split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
          if (/display\s*:[^,;\n]*['"]none['"]/.test(code)) found.push(path);
        }
      }
    };
    ['app', 'components', 'lib'].forEach(walk);
    expect(found.sort()).toEqual(known);
  });
});
