import React from 'react';
import renderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

vi.mock('react-native', () => ({
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));

vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children, ...props }: MockProps) => React.createElement('linear-gradient', props, children),
}));

import { TopScrim } from '../components/top-scrim';
import { themes } from '../lib/theme';
import { ThemeScope } from '../lib/theme-context';
import { tabRootTopScrim } from '../lib/top-scrim';
import { viewerTopScrim } from '../lib/viewer-chrome';

describe('the reel\'s top shade', () => {
  // React Native's gradient takes its stops as a CSS string, with positions in
  // percent of the shade's height; viewerTopScrim places them in points.
  it.each([47, 59, 62])('draws viewerTopScrim\'s stops where it places them, at inset %i', (inset) => {
    let tree!: renderer.ReactTestRenderer;
    // The reel draws in its dark scope whatever the phone's scheme.
    renderer.act(() => {
      tree = renderer.create(
        <ThemeScope scheme="dark">
          <TopScrim topInset={inset} over="media" />
        </ThemeScope>,
      );
    });
    const { style } = tree.root.findByType('view' as never).props;
    const { height, stops } = viewerTopScrim(inset);
    expect(style.height).toBe(height);
    const gradient = /^linear-gradient\(to bottom, (.*)\)$/.exec(style.experimental_backgroundImage);
    expect(gradient).not.toBeNull();
    const drawn = gradient![1].split(', ').map((stop) => {
      const [color, position] = stop.split(' ');
      return { color, offset: (Number.parseFloat(position) / 100) * height };
    });
    expect(drawn).toHaveLength(stops.length);
    drawn.forEach((stop, index) => {
      expect(stop.color.slice(0, 7)).toBe(themes.dark.colors.background);
      expect(Number.parseInt(stop.color.slice(7), 16) / 255).toBeCloseTo(stops[index].alpha, 2);
      expect(stop.offset).toBeCloseTo(stops[index].offset, 2);
    });
  });
});

// The tab roots' shade (Home, Explore, Alerts, Profile), whose lists scroll
// under the status bar. One straight fade over the inset: the screen's ground
// at the very top, clear at the inset's foot, so content scrolling up stays in
// view behind the clock. PR 947 (feel audit 2026-11-27) held the whole inset
// solid with a 10pt tail below it; the owner saw a black bar in its place
// ("previously we could have seen contents at the top . right now its black",
// 2026-12-05), and the fade came back.
describe('the tab roots\' top shade', () => {
  type Gradient = { colors: string[]; locations?: number[]; style: { height: number } };
  const alphaOf = (color: string) => (color.length === 9 ? Number.parseInt(color.slice(7), 16) / 255 : 1);
  /** The shade's opacity `y` points down, as the gradient draws it between its stops. */
  function alphaAt({ colors, locations, style }: Gradient, y: number) {
    const at = locations ?? colors.map((_, index) => index / (colors.length - 1));
    const position = y / style.height;
    if (position <= at[0]) return alphaOf(colors[0]);
    for (let index = 1; index < at.length; index += 1) {
      if (position > at[index]) continue;
      const span = at[index] - at[index - 1];
      const share = span > 0 ? (position - at[index - 1]) / span : 1;
      return alphaOf(colors[index - 1]) + (alphaOf(colors[index]) - alphaOf(colors[index - 1])) * share;
    }
    return alphaOf(colors[colors.length - 1]);
  }
  function drawn(inset: number, scheme: 'dark' | 'light' = 'dark'): Gradient {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(
        <ThemeScope scheme={scheme}>
          <TopScrim topInset={inset} />
        </ThemeScope>,
      );
    });
    const gradient = tree.root.findByType('linear-gradient' as never).props as Gradient;
    renderer.act(() => tree.unmount());
    return gradient;
  }
  // Android's 24pt bar, iPhones from the 16e (47) to the 17 Pro (62), and 64,
  // the most `resolvedTopInset` hands any of the four screens; both schemes.
  const cases = [24, 47, 59, 62, 64].flatMap((inset) => (['dark', 'light'] as const).map((scheme) => [inset, scheme] as const));

  // A window with no top inset, such as the iPhone Duo's, whose status bar sits
  // beside the content: there is no strip to shade, and a gradient of no height
  // would be handed its stops at 0/0.
  it.each(['dark', 'light'] as const)('draws nothing where there is no top inset (%s)', (scheme) => {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(
        <ThemeScope scheme={scheme}>
          <TopScrim topInset={0} />
        </ThemeScope>,
      );
    });
    expect(tree.toJSON()).toBeNull();
    renderer.act(() => tree.unmount());
  });

  it.each(cases)('is the inset\'s height and no taller, with no tail below it, at inset %i (%s)', (inset, scheme) => {
    expect(drawn(inset, scheme).style.height).toBe(inset);
  });

  it.each(cases)('is the ground at the very top and clear at the inset\'s foot, at inset %i (%s)', (inset, scheme) => {
    const gradient = drawn(inset, scheme);
    expect(alphaAt(gradient, 0)).toBe(1);
    expect(alphaAt(gradient, inset)).toBe(0);
  });

  it.each(cases)('holds nothing solid across the inset: it falls in a straight line, at inset %i (%s)', (inset, scheme) => {
    const gradient = drawn(inset, scheme);
    // Content behind the clock, in the middle of the inset, shows at about half strength.
    for (let y = 0; y <= inset; y += 1) expect(alphaAt(gradient, y), `${y}pt down`).toBeCloseTo(1 - y / inset, 2);
  });

  it.each([24, 62])('is one rule: the ground at the top of the inset, nothing at its foot, at inset %i', (inset) => {
    expect(tabRootTopScrim(inset)).toEqual({ height: inset, stops: [{ offset: 0, alpha: 1 }, { offset: inset, alpha: 0 }] });
  });

  it.each(['dark', 'light'] as const)('is drawn in the screen\'s own ground, in the %s scheme', (scheme) => {
    const { colors } = drawn(47, scheme);
    for (const color of colors) expect(color.slice(0, 7)).toBe(themes[scheme].colors.background);
  });
});
