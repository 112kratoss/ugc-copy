(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { readFileSync } from 'node:fs';
import path from 'node:path';

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The reel's Back and sound controls (components/viewer-top-control.tsx), and
 * whether they show (lib/viewer-top-controls.ts). Under UIKit's zoom into the
 * reel they wait for the push to crossfade and go as a close begins
 * (`AppleZoomTopControlsCue`), and only they draw that answer.
 */

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

const glass = vi.hoisted(() => ({ available: true }));
// What the platform answers when asked about Reduce Motion: nothing, unless a case says.
const reduceMotion = vi.hoisted(() => ({ answer: new Promise<boolean>(() => {}) }));
// And about Reduce Transparency: off, unless a case says.
const reduceTransparency = vi.hoisted(() => ({ answer: Promise.resolve(false) }));

vi.mock('expo-glass-effect', () => ({
  GlassView: ({ children, ...props }: MockProps) => React.createElement('glass-view', props, children),
  isGlassEffectAPIAvailable: () => glass.available,
  isLiquidGlassAvailable: () => glass.available,
}));

// An Animated value that lands on wherever a timing sends it, so a test reads
// what the control is fading to.
const animated = vi.hoisted(() => {
  class Value {
    value: number;
    constructor(value: number) {
      this.value = value;
    }
    setValue(value: number) {
      this.value = value;
    }
    stopAnimation() {}
    interpolate() {
      return this;
    }
  }
  const timing = vi.fn((value: Value, config: { toValue: number; duration?: number }) => ({
    start: () => value.setValue(config.toValue),
    stop: () => {},
  }));
  return { Value, timing };
});

vi.mock('react-native', () => ({
  AccessibilityInfo: {
    addEventListener: () => ({ remove: () => {} }),
    isReduceMotionEnabled: () => reduceMotion.answer,
    isReduceTransparencyEnabled: () => reduceTransparency.answer,
  },
  Animated: {
    View: ({ children, ...props }: MockProps) => React.createElement('animated-view', props, children),
    Value: animated.Value,
    spring: () => ({ start: () => {}, stop: () => {} }),
    timing: animated.timing,
  },
  Easing: { bezier: () => (t: number) => t, cubic: (t: number) => t, in: (f: unknown) => f, out: (f: unknown) => f, quad: (t: number) => t },
  Platform: { OS: 'ios' },
  Pressable: ({ children, style, ...props }: MockProps) => React.createElement('pressable', {
    ...props,
    style: typeof style === 'function' ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false }) : style,
  }, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));

vi.mock('@/lib/theme-context', () => ({ useAppTheme: () => ({ scheme: 'dark' }) }));

import { ViewerTopControl } from '../components/viewer-top-control';
import { NO_SIDE_INSETS, type SideInsets } from '../lib/app-shell-layout';
import { ReelStageSidesContext } from '../lib/reel-stage-sides';
import { SideInsetsContext } from '../lib/side-insets-context';
import { appTheme } from '../lib/theme';
import { createViewerTopControls, ViewerTopControlsContext, type ViewerTopControls } from '../lib/viewer-top-controls';

const mounted: renderer.ReactTestRenderer[] = [];

afterEach(() => {
  mounted.splice(0).forEach((tree) => renderer.act(() => tree.unmount()));
  glass.available = true;
  reduceTransparency.answer = Promise.resolve(false);
  animated.timing.mockClear();
});

function BackControl() {
  return (
    <ViewerTopControl label="Go back" onPress={() => {}} topInset={59} side="left">
      {React.createElement('back-glyph')}
    </ViewerTopControl>
  );
}

/** The reel, as far as its controls go: it counts its own renders. */
function Reel({ renders }: { renders: { count: number } }) {
  renders.count += 1;
  return <BackControl />;
}

function mount(controls: ViewerTopControls | null, renders = { count: 0 }) {
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(controls
      ? <ViewerTopControlsContext.Provider value={controls}><Reel renders={renders} /></ViewerTopControlsContext.Provider>
      : <Reel renders={renders} />);
  });
  mounted.push(tree);
  return { tree, renders };
}

const host = (tree: renderer.ReactTestRenderer, type: string) => tree.root.find((node) => (node.type as unknown) === type);

/** The glass's material, which comes and goes through its own style. */
const material = (tree: renderer.ReactTestRenderer) => (host(tree, 'glass-view').props.glassEffectStyle as { style: string }).style;

describe('whether the reel\'s top controls show', () => {
  it('is told to its listeners when it changes, and only then', () => {
    const controls = createViewerTopControls(false);
    const listener = vi.fn();
    const unsubscribe = controls.subscribe(listener);
    controls.setShown(false);
    expect(listener).not.toHaveBeenCalled();
    controls.setShown(true);
    expect(controls.isShown()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    controls.setShown(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('is drawn by the controls alone: the reel holding them is not drawn again as they come in', () => {
    const controls = createViewerTopControls(false);
    const { tree, renders } = mount(controls);
    expect(material(tree)).toBe('none');
    renderer.act(() => controls.setShown(true));
    expect(material(tree)).toBe('regular');
    renderer.act(() => controls.setShown(false));
    expect(material(tree)).toBe('none');
    expect(renders.count).toBe(1);
  });

  it('starts shown on a reel that did not grow out of a tile, and outside any reel', () => {
    expect(material(mount(createViewerTopControls(true)).tree)).toBe('regular');
    expect(material(mount(null).tree)).toBe('regular');
  });
});

/** The control's own frame: the glass where there is glass, a plain view otherwise. */
const frameOf = (tree: renderer.ReactTestRenderer) => host(tree, glass.available ? 'glass-view' : 'animated-view');

/** The control's frame as one style, whether it is drawn as one or as a list. */
const flatFrame = (tree: renderer.ReactTestRenderer) => {
  const style = frameOf(tree).props.style as Record<string, unknown> | Record<string, unknown>[];
  return Array.isArray(style) ? Object.assign({}, ...style) : style;
};

// The owner, 2026-12-09: the dark shapes around the reel's icons took the eye
// off the post. Where the system has glass the controls keep it, as the
// navigation bar's own Back does there; everywhere else they are bare glyphs.
describe('the surface a control stands on', () => {
  const backing = (tree: renderer.ReactTestRenderer) => (host(tree, 'pressable').props.style as { backgroundColor?: string }).backgroundColor;

  it('is glass where the system has it', () => {
    const { tree } = mount(createViewerTopControls(true));
    expect(material(tree)).toBe('regular');
    expect(backing(tree)).toBeUndefined();
  });

  it('is nothing at all where it has none: the glyph stands on the reel\'s top shade', () => {
    glass.available = false;
    const { tree } = mount(createViewerTopControls(true));
    expect(tree.root.findAll((node) => (node.type as unknown) === 'glass-view')).toHaveLength(0);
    expect(backing(tree)).toBeUndefined();
    // Still the whole 48pt target, and still a button by name.
    expect(flatFrame(tree)).toMatchObject({ width: 48, height: 48 });
    expect(host(tree, 'pressable').props).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: 'Go back' });
  });

  it('is the same answer for the inert copies in the window a post grows in', () => {
    // One function, read by both, so the copies cannot stand on a disc the
    // reel's own controls do not have (or lose one they keep).
    const read = (name: string) => readFileSync(path.join(__dirname, '..', name), 'utf8');
    expect(read('components/viewer-top-control.tsx')).toContain('useState(viewerTopControlsHaveSurface)');
    expect(read('components/zoom-post-chrome.tsx')).toContain("...(viewerTopControlsHaveSurface() ? { backgroundColor: 'rgba(0,0,0,0.3)' } : null),");
    expect(read('lib/viewer-top-control-surface.ts')).toContain("return Platform.OS === 'ios' && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();");
  });

  it('is a dark disc under Reduce Transparency, where glass would have been', async () => {
    reduceTransparency.answer = Promise.resolve(true);
    const { tree } = mount(createViewerTopControls(true));
    await renderer.act(async () => {
      await reduceTransparency.answer;
    });
    expect(tree.root.findAll((node) => (node.type as unknown) === 'glass-view')).toHaveLength(0);
    expect(backing(tree)).toBe('rgba(0,0,0,0.3)');
  });
});

// Hidden for up to 700 ms of every zoom into the reel, and from the start of
// every close: a tap in that corner acted on a control nobody could see, and
// VoiceOver could land on an invisible "Go back".
describe('a hidden control', () => {
  it.each([
    ['glass', true],
    ['a plain backing', false],
  ])('on %s takes no touches and is not read out until it shows', (_surface, available) => {
    glass.available = available;
    const controls = createViewerTopControls(false);
    const { tree } = mount(controls);
    expect(frameOf(tree).props).toMatchObject({
      pointerEvents: 'none',
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
    });
    renderer.act(() => controls.setShown(true));
    expect(frameOf(tree).props).toMatchObject({
      pointerEvents: 'auto',
      accessibilityElementsHidden: false,
      importantForAccessibility: 'auto',
    });
    expect(host(tree, 'pressable').props).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: 'Go back' });
    renderer.act(() => controls.setShown(false));
    expect(frameOf(tree).props.pointerEvents).toBe('none');
  });
});

/** What the glass holds, and fades: the icon. */
const iconOpacity = (tree: renderer.ReactTestRenderer) => (
  host(tree, 'pressable').find((node) => (node.type as unknown) === 'animated-view').props.style as { opacity: { value: number } }
).opacity.value;

describe('coming in and going', () => {
  it('fades the icon and materialises the glass over a state change, as the app\'s motion helpers time one', () => {
    const controls = createViewerTopControls(false);
    const { tree } = mount(controls);
    expect(iconOpacity(tree)).toBe(0);
    animated.timing.mockClear();
    renderer.act(() => controls.setShown(true));
    expect(animated.timing).toHaveBeenCalledTimes(1);
    expect(animated.timing.mock.calls[0]![1]).toMatchObject({
      toValue: 1,
      duration: appTheme.motion.duration.state,
      useNativeDriver: true,
    });
    expect(iconOpacity(tree)).toBe(1);
    expect(host(tree, 'glass-view').props.glassEffectStyle).toEqual({
      style: 'regular',
      animate: true,
      animationDuration: appTheme.motion.duration.state / 1000,
    });
  });

  // Last in the file: the motion helpers keep the platform's answer for the process.
  it('cuts both under Reduce Motion', async () => {
    reduceMotion.answer = Promise.resolve(true);
    const controls = createViewerTopControls(false);
    const { tree } = mount(controls);
    await renderer.act(async () => {
      await reduceMotion.answer;
    });
    animated.timing.mockClear();
    renderer.act(() => controls.setShown(true));
    expect(animated.timing).not.toHaveBeenCalled();
    expect(iconOpacity(tree)).toBe(1);
    expect(host(tree, 'glass-view').props.glassEffectStyle).toMatchObject({ style: 'regular', animate: false });
  });
});

function mountAt(side: 'left' | 'right', sides: SideInsets, stage: SideInsets | null = null) {
  const control = (
    <ViewerTopControl label="Go back" onPress={() => {}} topInset={59} side={side}>
      {React.createElement('back-glyph')}
    </ViewerTopControl>
  );
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(
      <SideInsetsContext.Provider value={sides}>
        {stage ? <ReelStageSidesContext.Provider value={stage}>{control}</ReelStageSidesContext.Provider> : control}
      </SideInsetsContext.Provider>,
    );
  });
  mounted.push(tree);
  return tree;
}

// W8, and the review of #1032 (finding 3): the frame was held by nothing.
describe("the window's side insets", () => {
  it.each([
    ['glass', true],
    ['a plain backing', false],
  ])('on %s keeps 16pt from the edge it stands at, and the inset at that side as well', (_surface, available) => {
    glass.available = available;
    // A phone held upright: 16pt from each edge.
    expect(flatFrame(mountAt('right', NO_SIDE_INSETS))).toMatchObject({ right: 16 });
    expect(flatFrame(mountAt('left', NO_SIDE_INSETS))).toMatchObject({ left: 16 });
    // An inset on the right moves the right control in, and not the left.
    expect(flatFrame(mountAt('right', { left: 0, right: 54 }))).toMatchObject({ right: 70 });
    expect(flatFrame(mountAt('left', { left: 0, right: 54 }))).toMatchObject({ left: 16 });
    expect(flatFrame(mountAt('left', { left: 48, right: 0 }))).toMatchObject({ left: 64 });
  });

  it("follows the reel's pane where the details panel beside it takes the right inset", () => {
    expect(flatFrame(mountAt('right', { left: 0, right: 54 }, { left: 0, right: 0 }))).toMatchObject({ right: 16 });
  });
});
