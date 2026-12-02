import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Tab screens are laid out in the content frame, never in the window
 * (foldables and tablets plan, W0). From W1 a rail or a sidebar takes width
 * from the side of every tab screen, so a tab screen that sizes itself from
 * `useWindowDimensions` would draw under the rail. Each one asks
 * `useContentFrame()` (`lib/use-content-frame.tsx`) instead, which inside the
 * tabs is the room the navigation leaves and outside them is the window.
 *
 * This fails a tab screen, or a component drawn only on one, that reads the
 * window's width or height. Reading the text size (`fontScale`) or the pixel
 * density (`scale`) from the window is fine: neither is a size.
 *
 * Not covered, on purpose: what a tab screen opens over the whole window (the
 * reel and its zoom, sheets, menus, the side menu, the dock itself) keeps the
 * window, since those cover the navigation as they cover the dock today.
 */

const ROOT = join(__dirname, '..');
const TAB_DIR = 'app/(tabs)';

/** The tab routes, except the layout that turns the window into the frame. */
const TAB_ROUTES = readdirSync(join(ROOT, TAB_DIR))
  .filter((file) => file.endsWith('.tsx') && file !== '_layout.tsx')
  .map((file) => `${TAB_DIR}/${file}`);

/**
 * Drawn on a tab screen and laid out from its width. `ui.tsx` holds `Screen`,
 * whose `insideTab` page is a tab screen's (Credits, the Create tab's gate);
 * `use-readable-column.ts` is the column every `Screen` and tab page centres in.
 */
const TAB_COMPONENTS = [
  'components/home-dashboard.tsx',
  'components/home-feed-card.tsx',
  'components/profile-dashboard.tsx',
  'components/ui.tsx',
  'lib/use-readable-column.ts',
];

/**
 * Window reads a tab screen may keep, each with why. Keep it short: an entry
 * here is a size that is the window's and not the frame's by meaning.
 */
const EXEMPT: { file: string; read: string; why: string }[] = [
  {
    file: 'components/home-dashboard.tsx',
    read: "Dimensions.get('window').height",
    why: "Home's shelf is measured with `measureInWindow`, whose answer is in the window's coordinates; whether it is on screen is a question about the window.",
  },
];

/** What a window's dimensions hold that is not a size. */
const NOT_A_SIZE = new Set(['fontScale', 'scale']);

function withoutComments(source: string) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

/** Each read of the window's size in `source`, as it is written. */
function windowSizeReads(source: string): string[] {
  const code = withoutComments(source);
  const reads: string[] = [];

  for (const match of code.matchAll(/useWindowDimensions\s*\(\s*\)/g)) {
    const before = code.slice(0, match.index);
    const after = code.slice((match.index ?? 0) + match[0].length);
    const member = /^\s*\.\s*(\w+)/.exec(after);
    if (member) {
      if (!NOT_A_SIZE.has(member[1])) reads.push(`useWindowDimensions().${member[1]}`);
      continue;
    }
    const destructured = /(?:const|let)\s*\{([^}]*)\}\s*=\s*$/.exec(before);
    if (destructured) {
      for (const field of destructured[1].split(',')) {
        const key = field.trim().split(/[\s:=]/)[0];
        if (key && !NOT_A_SIZE.has(key)) reads.push(`{ ${key} } = useWindowDimensions()`);
      }
      continue;
    }
    // Kept whole (`const window = useWindowDimensions()`) or passed on: the
    // size goes with it.
    reads.push('useWindowDimensions()');
  }

  for (const match of code.matchAll(/Dimensions\s*\.\s*get\s*\(\s*['"](window|screen)['"]\s*\)(?:\s*\.\s*(\w+))?/g)) {
    const [, which, member] = match;
    if (member && NOT_A_SIZE.has(member)) continue;
    reads.push(`Dimensions.get('${which}')${member ? `.${member}` : ''}`);
  }

  return reads;
}

function read(file: string) {
  return readFileSync(join(ROOT, file), 'utf8');
}

describe('windowSizeReads', () => {
  it('finds the window read for its width or height, however it is written', () => {
    expect(windowSizeReads('const { width } = useWindowDimensions();')).toEqual(['{ width } = useWindowDimensions()']);
    expect(windowSizeReads('const { width: w, height } = useWindowDimensions();'))
      .toEqual(['{ width } = useWindowDimensions()', '{ height } = useWindowDimensions()']);
    expect(windowSizeReads('const { width, scale } = useWindowDimensions();')).toEqual(['{ width } = useWindowDimensions()']);
    expect(windowSizeReads('const window = useWindowDimensions();')).toEqual(['useWindowDimensions()']);
    expect(windowSizeReads('layout(useWindowDimensions());')).toEqual(['useWindowDimensions()']);
    expect(windowSizeReads('const w = useWindowDimensions().width;')).toEqual(['useWindowDimensions().width']);
    expect(windowSizeReads("const h = Dimensions.get('window').height;")).toEqual(["Dimensions.get('window').height"]);
    expect(windowSizeReads('const s = Dimensions.get("screen");')).toEqual(["Dimensions.get('screen')"]);
  });

  it('lets the text size and the pixel density through, and reads nothing in a comment', () => {
    expect(windowSizeReads('const { fontScale } = useWindowDimensions();')).toEqual([]);
    expect(windowSizeReads('const { scale, fontScale } = useWindowDimensions();')).toEqual([]);
    expect(windowSizeReads('const stacks = stacksFor(useWindowDimensions().fontScale);')).toEqual([]);
    expect(windowSizeReads("const s = Dimensions.get('window').scale;")).toEqual([]);
    expect(windowSizeReads('// const { width } = useWindowDimensions();\n/* useWindowDimensions().width */')).toEqual([]);
    expect(windowSizeReads("import { useWindowDimensions } from 'react-native';")).toEqual([]);
    expect(windowSizeReads("const url = 'https://example.com'; const { fontScale } = useWindowDimensions();")).toEqual([]);
  });
});

describe('tab screens read the content frame', () => {
  it('covers every tab route and the components drawn on them', () => {
    expect(TAB_ROUTES).toEqual(expect.arrayContaining([
      'app/(tabs)/index.tsx',
      'app/(tabs)/showcase.tsx',
      'app/(tabs)/creator.tsx',
      'app/(tabs)/studio.tsx',
      'app/(tabs)/pricing.tsx',
      'app/(tabs)/profile.tsx',
    ]));
    expect(TAB_ROUTES).not.toContain('app/(tabs)/_layout.tsx');
  });

  for (const file of [...TAB_ROUTES, ...TAB_COMPONENTS]) {
    it(`${file} takes its size from the content frame, not the window`, () => {
      const exempt = new Set(EXEMPT.filter((entry) => entry.file === file).map((entry) => entry.read));
      expect(windowSizeReads(read(file)).filter((found) => !exempt.has(found))).toEqual([]);
    });
  }

  it('keeps no stale exemption: each is still read where it says', () => {
    for (const entry of EXEMPT) {
      expect(entry.why.length).toBeGreaterThan(40);
      expect(windowSizeReads(read(entry.file))).toContain(entry.read);
    }
  });

  it('has the tabs layout provide the frame its screens read', () => {
    const layout = read(`${TAB_DIR}/_layout.tsx`);
    expect(layout).toMatch(/<AppShellProvider>/);
    expect(layout).toMatch(/<\/AppShellProvider>/);
  });
});
