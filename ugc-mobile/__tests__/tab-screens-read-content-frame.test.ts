import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

import { TAB_ROUTES_COVERING_NAVIGATION } from '../lib/app-shell-layout';

/**
 * Tab screens are laid out in the content frame, never in the window
 * (foldables and tablets plan, W0). From W1 a rail or a sidebar takes width
 * from the side of every tab screen, so a tab screen that sizes itself from
 * the window would draw under the rail. Each one asks `useContentFrame()`
 * (`lib/use-content-frame.tsx`) instead, which inside the tabs is the room the
 * navigation leaves and outside them is the window.
 *
 * What is checked is derived, not listed: every module a tab route imports,
 * and every module those import, down the whole graph of the app's own files.
 * Each one either reads no window size, or is named below as drawn over the
 * whole window (`WINDOW_SURFACES`: a sheet, the side menu, the zoom, Create,
 * which cover the navigation as they cover the dock), whose own imports are
 * then the window's too. Reading the text size (`fontScale`) or the pixel
 * density (`scale`) from the window is fine: neither is a size.
 */

const ROOT = join(__dirname, '..');
const TAB_DIR = 'app/(tabs)';

/** The tab routes, except the layout that turns the window into the frame. */
const TAB_ROUTES = readdirSync(join(ROOT, TAB_DIR))
  .filter((file) => file.endsWith('.tsx') && file !== '_layout.tsx')
  .map((file) => `${TAB_DIR}/${file}`);

/**
 * The tab routes that cover the navigation: the list the tabs layout reads to
 * keep their scene the window and hide the navigation over them
 * (`TAB_ROUTES_COVERING_NAVIGATION`, `lib/app-shell-layout.ts`).
 */
const COVERING_ROUTES = TAB_ROUTES_COVERING_NAVIGATION.map((route) => `${TAB_DIR}/${route}.tsx`);

/**
 * Modules a tab screen reaches that are drawn over the whole window, or that
 * ask a question about the window and not about the room a tab screen has.
 * Their reads of the window are theirs by meaning, and what they import is
 * not walked: it is drawn where they are.
 */
const WINDOW_SURFACES: {
  file: string;
  why: string;
  /** The route draws `CoversNavigation` around what it draws. */
  coversNavigation?: true;
  /** Drawn on a tab only by this covering route: no other module of a tab screen may draw it. */
  drawnOnlyUnder?: string;
}[] = [
  {
    file: 'lib/use-content-frame.tsx',
    why: 'The source of the frame: it reads the window and takes the navigation from it (`appShellFor`), and is the window outside the tabs.',
  },
  ...COVERING_ROUTES.map((file) => ({
    file,
    why: 'Covers the navigation (decision D3, `TAB_ROUTES_COVERING_NAVIGATION`): the route draws `CoversNavigation`, under which every frame read is the window, and the tabs layout keeps its scene the window.',
    coversNavigation: true as const,
  })),
  {
    file: 'components/media-creation-screen.tsx',
    why: 'Create covers the navigation: drawn only under `CoversNavigation` on the Create tab and on pushed creator routes.',
    drawnOnlyUnder: 'app/(tabs)/creator.tsx',
  },
  {
    file: 'components/comments-sheet.tsx',
    why: 'A sheet drawn through the overlay host at the root, over the whole window with its scrim.',
  },
  {
    file: 'components/sheet-chrome.tsx',
    why: 'The chrome every sheet is drawn in, over the whole window (`sheetMaxWidth` centres it in the window).',
  },
  {
    file: 'components/anchored-menu.tsx',
    why: "A menu drawn through the overlay host at the root, placed from its control's `measureInWindow` rectangle inside the window.",
  },
  {
    file: 'components/home-side-menu.tsx',
    why: 'The side menu, drawn at the root beside the navigator since #977, over the whole window.',
  },
  {
    file: 'components/media-zoom.tsx',
    why: "The reel's zoom flight, drawn over the whole window: its rectangles are in the window's coordinates.",
  },
  {
    file: 'components/workspace-side-menu-gesture-layer.tsx',
    why: "Reads the window's height to tell a touch above the dock's band in page coordinates; its edge is measured from the frame's left side.",
  },
  {
    file: 'components/media-viewport-scroll-view.tsx',
    why: "Clips a `measureInWindow` rectangle to the window to say what is on screen: a question in the window's coordinates.",
  },
  {
    file: 'lib/use-native-preview-playback.ts',
    why: "Whether a preview is on screen, measured in the window's coordinates, and asked again when the window changes.",
  },
  {
    file: 'lib/playback-device.ts',
    why: 'Describes the device to the playback metrics (its window width among them), not a layout.',
  },
];

/**
 * Window reads a module checked here may keep, each with why and how many
 * times it is read: a second read of the same kind fails the guard.
 */
const EXEMPT: { file: string; read: string; count: number; why: string }[] = [
  {
    file: 'components/home-dashboard.tsx',
    read: "Dimensions.get('window').height",
    count: 1,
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

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The names a module calls a hook by: its own, and any it was imported as (`useWindowDimensions as useWindow`). */
function hookNames(code: string, hook: string) {
  const names = new Set([hook]);
  for (const match of code.matchAll(new RegExp(`\\b${hook}\\s+as\\s+(\\w+)`, 'g'))) names.add(match[1]);
  return [...names];
}

/** `source` without its import and re-export statements: what is left is what the module does. */
function withoutImports(code: string) {
  return code
    .replace(/\bimport\s+(?:type\s+)?[^'"`;]*?\bfrom\s*['"][^'"]+['"]\s*;?/g, '')
    .replace(/\bexport\s+(?:type\s+)?\{[^}]*\}\s*from\s*['"][^'"]+['"]\s*;?/g, '');
}

/** Each read of the window's size in `source`, as it is written. */
export function windowSizeReads(source: string): string[] {
  const code = withoutComments(source);
  const body = withoutImports(code);
  const reads: string[] = [];

  const hooks: { hook: string; notASize: Set<string> }[] = [
    { hook: 'useWindowDimensions', notASize: NOT_A_SIZE },
    // The frame of the nearest safe-area provider: the window's, at the root.
    { hook: 'useSafeAreaFrame', notASize: new Set() },
  ];
  for (const { hook, notASize } of hooks) {
    for (const name of hookNames(code, hook)) {
      for (const match of body.matchAll(new RegExp(`(?<![\\w$])${escapeRegExp(name)}\\s*\\(\\s*\\)`, 'g'))) {
        const before = body.slice(0, match.index);
        const after = body.slice((match.index ?? 0) + match[0].length);
        const member = /^\s*\.\s*(\w+)/.exec(after);
        if (member) {
          if (!notASize.has(member[1])) reads.push(`${hook}().${member[1]}`);
          continue;
        }
        // `const { width } = useWindowDimensions()`, or through a namespace (`ReactNative.useWindowDimensions()`).
        const destructured = /(?:const|let)\s*\{([^}]*)\}\s*=\s*(?:[\w$]+\s*\.\s*)?$/.exec(before);
        if (destructured) {
          for (const field of destructured[1].split(',')) {
            const key = field.trim().split(/[\s:=]/)[0];
            if (key && !notASize.has(key)) reads.push(`{ ${key} } = ${hook}()`);
          }
          continue;
        }
        // Kept whole (`const window = useWindowDimensions()`) or passed on: the
        // size goes with it.
        reads.push(`${hook}()`);
      }
      // The hook itself handed on uncalled (`optionalNativeExport(() =>
      // ReactNative.useWindowDimensions)`, `const use = useWindowDimensions`):
      // whatever calls it later reads the window under another name.
      for (const _ of body.matchAll(new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])(?!\\s*\\()`, 'g'))) {
        reads.push(`${hook} (passed on)`);
      }
    }
  }

  for (const match of body.matchAll(/Dimensions\s*\.\s*get\s*\(([^)]*)\)(?:\s*\.\s*(\w+))?/g)) {
    const [, argument, member] = match;
    if (member && NOT_A_SIZE.has(member)) continue;
    const which = /^\s*(['"`])(window|screen)\1\s*$/.exec(argument)?.[2];
    reads.push(`Dimensions.get(${which ? `'${which}'` : '…'})${member ? `.${member}` : ''}`);
  }
  for (const _ of body.matchAll(/Dimensions\s*\.\s*addEventListener\s*\(/g)) {
    reads.push('Dimensions.addEventListener');
  }

  return reads;
}

/**
 * The rules that lay a tab screen out in its frame, and how many arguments a
 * call gives when it passes the window's class, always the last (#1018's
 * review, finding 4). Given a width alone a rule reads it as a window's, which
 * beside the rail is wrong: a 600pt window leaves a frame of 520, a phone's
 * width, in a medium window.
 */
const FRAME_RULES: Record<string, number> = {
  adaptiveGridColumns: 3,
  readableColumnMaxWidth: 2,
  readableColumnWidth: 2,
  readableColumnInset: 2,
  homeFeedColumn: 2,
  feedMediaMaxHeight: 3,
  profileGridLayout: 2,
  getShowcaseGridLayout: 3,
};

/** How many arguments each call of `name` in `source` is given (its own definition left out). */
export function callArgumentCounts(source: string, name: string): number[] {
  const code = withoutImports(withoutComments(source));
  const counts: number[] = [];
  for (const match of code.matchAll(new RegExp(`(?<![\\w$.])${escapeRegExp(name)}\\s*\\(`, 'g'))) {
    if (/\bfunction\s*$/.test(code.slice(0, match.index))) continue;
    const parts: string[] = [];
    let current = '';
    let depth = 0;
    for (let index = (match.index ?? 0) + match[0].length; index < code.length; index += 1) {
      const character = code[index];
      if ('([{'.includes(character)) depth += 1;
      else if (')]}'.includes(character)) {
        if (depth === 0) break;
        depth -= 1;
      } else if (character === ',' && depth === 0) {
        parts.push(current);
        current = '';
        continue;
      }
      current += character;
    }
    parts.push(current);
    counts.push(parts.filter((part) => part.trim().length > 0).length);
  }
  return counts;
}

function read(file: string) {
  return readFileSync(join(ROOT, file), 'utf8');
}

const SOURCE_EXTENSIONS = ['.tsx', '.ts', '.ios.tsx', '.android.tsx', '.native.tsx', '.ios.ts', '.android.ts', '.native.ts'];

/** The app's own files an import names: every platform's, since each is drawn somewhere. */
function resolveImport(from: string, specifier: string): string[] {
  let base: string;
  if (specifier.startsWith('@/')) base = join(ROOT, specifier.slice(2));
  else if (specifier.startsWith('.')) base = join(ROOT, dirname(from), specifier);
  else return [];
  const candidates = [
    ...SOURCE_EXTENSIONS.map((extension) => `${base}${extension}`),
    ...SOURCE_EXTENSIONS.map((extension) => join(base, `index${extension}`)),
  ];
  if (/\.(tsx?|jsx?)$/.test(base)) candidates.unshift(base);
  return candidates.filter((candidate) => existsSync(candidate)).map((candidate) => normalize(relative(ROOT, candidate)));
}

/** What a module imports for its code (not a type alone), as files of the app. */
export function importsOf(file: string, source = read(file)): string[] {
  const code = withoutComments(source);
  const found = new Set<string>();
  const statements = [
    ...code.matchAll(/\bimport\s+(type\s+)?[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g),
    ...code.matchAll(/\bexport\s+(type\s+)?[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g),
  ];
  for (const match of statements) {
    if (match[1]) continue;
    for (const resolved of resolveImport(file, match[2])) found.add(resolved);
  }
  for (const match of code.matchAll(/\bimport\s*['"]([^'"]+)['"]|\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    for (const resolved of resolveImport(file, match[1] ?? match[2])) found.add(resolved);
  }
  return [...found];
}

/** Every module drawn on a tab screen: the tab routes and what they import, stopping at window surfaces. */
function tabScreenModules() {
  const surfaces = new Set(WINDOW_SURFACES.map((entry) => entry.file));
  const seen = new Set<string>(TAB_ROUTES);
  const queue = [...TAB_ROUTES];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (surfaces.has(file)) continue;
    for (const imported of importsOf(file)) {
      if (seen.has(imported)) continue;
      seen.add(imported);
      queue.push(imported);
    }
  }
  return [...seen].filter((file) => !surfaces.has(file)).sort();
}

/** What is left of `reads` once each exemption has taken exactly as many as it allows. */
function unexempted(file: string, reads: string[]) {
  const left = [...reads];
  for (const entry of EXEMPT.filter((candidate) => candidate.file === file)) {
    for (let taken = 0; taken < entry.count; taken += 1) {
      const index = left.indexOf(entry.read);
      if (index >= 0) left.splice(index, 1);
    }
  }
  return left;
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

  it('finds a renamed hook, the safe-area frame, a backticked Dimensions.get and a listener', () => {
    expect(windowSizeReads("import { useWindowDimensions as useWindow } from 'react-native';\nconst { width } = useWindow();"))
      .toEqual(['{ width } = useWindowDimensions()']);
    expect(windowSizeReads("import { useWindowDimensions as useWindow } from 'react-native';\nconst { fontScale } = useWindow();"))
      .toEqual([]);
    expect(windowSizeReads('const { width } = useSafeAreaFrame();')).toEqual(['{ width } = useSafeAreaFrame()']);
    expect(windowSizeReads('const frame = useSafeAreaFrame();')).toEqual(['useSafeAreaFrame()']);
    expect(windowSizeReads("import { useSafeAreaFrame as useFrame } from 'react-native-safe-area-context';\nconst h = useFrame().height;"))
      .toEqual(['useSafeAreaFrame().height']);
    expect(windowSizeReads('const w = Dimensions.get(`window`).width;')).toEqual(["Dimensions.get('window').width"]);
    expect(windowSizeReads('const size = Dimensions.get(which);')).toEqual(['Dimensions.get(…)']);
    expect(windowSizeReads("Dimensions.addEventListener('change', follow);")).toEqual(['Dimensions.addEventListener']);
  });

  it('finds the hook read through a namespace, and the hook handed on to be called under another name', () => {
    expect(windowSizeReads('const { width } = ReactNative.useWindowDimensions();')).toEqual(['{ width } = useWindowDimensions()']);
    expect(windowSizeReads('const { fontScale } = ReactNative.useWindowDimensions();')).toEqual([]);
    expect(windowSizeReads('const useWindowOrNone = optionalNativeExport(() => ReactNative.useWindowDimensions);'))
      .toEqual(['useWindowDimensions (passed on)']);
    expect(windowSizeReads('const use = useWindowDimensions;\nconst { width } = use();')).toEqual(['useWindowDimensions (passed on)']);
    // Importing or re-exporting the hook reads nothing; whoever calls it does.
    expect(windowSizeReads("import { useWindowDimensions, View } from 'react-native';")).toEqual([]);
    expect(windowSizeReads("export { useWindowDimensions } from 'react-native';")).toEqual([]);
    expect(windowSizeReads('function useWindowDimensionsOrNone() { return null; }')).toEqual([]);
  });

  it('lets the text size and the pixel density through, and reads nothing in a comment', () => {
    expect(windowSizeReads('const { fontScale } = useWindowDimensions();')).toEqual([]);
    expect(windowSizeReads('const { scale, fontScale } = useWindowDimensions();')).toEqual([]);
    expect(windowSizeReads('const stacks = stacksFor(useWindowDimensions().fontScale);')).toEqual([]);
    expect(windowSizeReads("const s = Dimensions.get('window').scale;")).toEqual([]);
    expect(windowSizeReads('// const { width } = useWindowDimensions();\n/* useWindowDimensions().width */')).toEqual([]);
    expect(windowSizeReads("import { useWindowDimensions } from 'react-native';")).toEqual([]);
    expect(windowSizeReads("const url = 'https://example.com'; const { fontScale } = useWindowDimensions();")).toEqual([]);
    expect(windowSizeReads('const { width } = useMyWindowDimensions();')).toEqual([]);
  });
});

describe('importsOf', () => {
  it("follows the app's own imports, every platform's file, and leaves types and packages out", () => {
    const source = [
      "import { View } from 'react-native';",
      "import { Screen } from '@/components/ui';",
      "import type { ContentFrame } from '@/lib/app-shell-layout';",
      "export { useContentFrame } from '../lib/use-content-frame';",
      "const lazy = require('@/lib/haptics');",
    ].join('\n');
    expect(importsOf('components/example.tsx', source).sort()).toEqual([
      'components/ui.tsx',
      'lib/haptics.ts',
      'lib/use-content-frame.tsx',
    ]);
  });
});

describe('callArgumentCounts', () => {
  it("counts a call's arguments, nested calls and lists as one each, and skips the definition", () => {
    expect(callArgumentCounts('const column = homeFeedColumn(width);', 'homeFeedColumn')).toEqual([1]);
    expect(callArgumentCounts('homeFeedColumn(frame.width, frame.windowClass)', 'homeFeedColumn')).toEqual([2]);
    expect(callArgumentCounts('useMemo(() => getShowcaseGridLayout(width, windowClass), [width, windowClass])', 'getShowcaseGridLayout'))
      .toEqual([2]);
    expect(callArgumentCounts('f(a, g(b, c), [d, e], { x: 1, y: 2 },)', 'f')).toEqual([4]);
    expect(callArgumentCounts('export function homeFeedColumn(frameWidth: number, windowClass = windowClassFor(frameWidth)) {}', 'homeFeedColumn'))
      .toEqual([]);
    expect(callArgumentCounts('layout.homeFeedColumn(width); myhomeFeedColumn(width);', 'homeFeedColumn')).toEqual([]);
  });
});

describe('tab screens read the content frame', () => {
  const modules = tabScreenModules();

  it('covers every tab route and what they draw, found from their imports', () => {
    expect(TAB_ROUTES).toEqual(expect.arrayContaining([
      'app/(tabs)/index.tsx',
      'app/(tabs)/showcase.tsx',
      'app/(tabs)/creator.tsx',
      'app/(tabs)/studio.tsx',
      'app/(tabs)/pricing.tsx',
      'app/(tabs)/profile.tsx',
    ]));
    expect(TAB_ROUTES).not.toContain('app/(tabs)/_layout.tsx');
    // The modules W0 listed by hand are among those found.
    expect(modules).toEqual(expect.arrayContaining([
      'components/home-dashboard.tsx',
      'components/home-feed-card.tsx',
      'components/profile-dashboard.tsx',
      'components/ui.tsx',
      'lib/use-readable-column.ts',
    ]));
    expect(modules.length).toBeGreaterThan(100);
  });

  it('finds no module drawn on a tab screen that takes its size from the window', () => {
    const offenders = modules
      .map((file) => ({ file, reads: unexempted(file, windowSizeReads(read(file))) }))
      .filter((entry) => entry.reads.length > 0)
      .map((entry) => `${entry.file}: ${entry.reads.join(', ')}`);
    expect(offenders).toEqual([]);
  });

  it("gives every frame rule on a tab screen the window's class, never the frame's width alone", () => {
    const offenders: string[] = [];
    let calls = 0;
    for (const file of modules) {
      const source = read(file);
      for (const [rule, full] of Object.entries(FRAME_RULES)) {
        for (const count of callArgumentCounts(source, rule)) {
          calls += 1;
          if (count < full) offenders.push(`${file}: ${rule} given ${count} of ${full} arguments`);
        }
      }
    }
    expect(offenders).toEqual([]);
    // Home, Explore, Profile, the readable column and the rules' own calls of each other.
    expect(calls).toBeGreaterThanOrEqual(10);
  });

  it('has Explore count its columns from the frame the open sidebar leaves (W6)', () => {
    const code = withoutComments(read('app/(tabs)/showcase.tsx'));
    expect(code).toContain('const countWidth = showcaseColumnCountWidth(shell);');
    expect(callArgumentCounts(code, 'getShowcaseGridLayout')).toEqual([3]);
    expect(code).toContain('getShowcaseGridLayout(width, windowClass, countWidth)');
  });

  it("has Explore's pins and search's posts hold their pictures to half the frame's height", () => {
    const explore = withoutComments(read('app/(tabs)/showcase.tsx'));
    expect(explore).toContain('showcaseMaxMediaHeight(columnWidth, layout.columns, frameHeight)');
    expect(explore).toContain('const { width, height: frameHeight } = useContentFrame();');
    const search = withoutComments(read('components/search-post-masonry.tsx'));
    expect(search).toContain('searchPostMaxMediaHeight(columnWidth, windowWidth, frameHeight)');
    expect(search).toContain('const { width: frameWidth, height: frameHeight } = useContentFrame();');
  });

  it('keeps no stale exemption: each is read exactly as often as it allows', () => {
    for (const entry of EXEMPT) {
      expect(entry.why.length).toBeGreaterThan(40);
      expect(modules).toContain(entry.file);
      expect(windowSizeReads(read(entry.file)).filter((found) => found === entry.read)).toHaveLength(entry.count);
    }
  });

  it('keeps no stale window surface: each is reached from a tab screen and reads the window', () => {
    const surfaces = new Set(WINDOW_SURFACES.map((entry) => entry.file));
    const reached = new Set<string>(TAB_ROUTES);
    const queue = [...TAB_ROUTES];
    while (queue.length > 0) {
      const file = queue.shift()!;
      for (const imported of importsOf(file)) {
        if (reached.has(imported)) continue;
        reached.add(imported);
        if (!surfaces.has(imported)) queue.push(imported);
      }
    }
    for (const entry of WINDOW_SURFACES) {
      expect(entry.why.length, entry.file).toBeGreaterThan(40);
      expect(reached.has(entry.file), `${entry.file} is reached from a tab screen`).toBe(true);
      if (entry.coversNavigation) {
        // A screen that covers the navigation says so where it is drawn.
        expect(withoutComments(read(entry.file)), `${entry.file} draws CoversNavigation`).toMatch(/<CoversNavigation>/);
      } else {
        expect(windowSizeReads(read(entry.file)).length, `${entry.file} reads the window`).toBeGreaterThan(0);
      }
    }
  });

  it('has the routes on the covering list, and only those, draw CoversNavigation', () => {
    // The tabs layout keeps a listed route's scene the window and hides the
    // navigation over it (`__tests__/tabs-layout-scenes.test.tsx`). A route
    // drawing `CoversNavigation` off the list would lay out for the window in
    // a scene beside the rail; one on the list without it, for a frame the
    // rail no longer takes from it.
    for (const file of COVERING_ROUTES) expect(TAB_ROUTES).toContain(file);
    const drawing = TAB_ROUTES.filter((file) => /<CoversNavigation>/.test(withoutComments(read(file))));
    expect(drawing.sort()).toEqual([...COVERING_ROUTES].sort());
  });

  it('draws a covering surface on a tab only under the route that covers the navigation', () => {
    for (const entry of WINDOW_SURFACES.filter((candidate) => candidate.drawnOnlyUnder)) {
      const cover = WINDOW_SURFACES.find((candidate) => candidate.file === entry.drawnOnlyUnder);
      expect(cover?.coversNavigation, `${entry.drawnOnlyUnder} covers the navigation`).toBe(true);
      expect(importsOf(entry.drawnOnlyUnder!), `${entry.drawnOnlyUnder} draws ${entry.file}`).toContain(entry.file);
      const elsewhere = modules.filter((file) => importsOf(file).includes(entry.file));
      expect(elsewhere, `drawn on a tab outside ${entry.drawnOnlyUnder}`).toEqual([]);
    }
  });

  it('has the tabs layout provide the frame its screens read', () => {
    const layout = read(`${TAB_DIR}/_layout.tsx`);
    expect(layout).toMatch(/<AppShellProvider>/);
    expect(layout).toMatch(/<\/AppShellProvider>/);
    expect(layout).toMatch(/import \{ AppShellProvider \} from '@\/lib\/app-shell-provider';/);
  });

  it('keeps what every tab screen imports to read its frame free of the stores the shell is built from', () => {
    // `useContentFrame` is imported by nearly every tab screen and what they
    // draw: it reads the shell, it does not build it. The safe-area insets and
    // the stored sidebar choice belong to the provider alone, so a screen (and
    // a suite that draws one) loads no more than it did before the rail.
    const hook = withoutComments(read('lib/use-content-frame.tsx'));
    const imported = [...hook.matchAll(/from '([^']+)'/g)].map((match) => match[1]).sort();
    expect(imported).toEqual(['./app-shell-context', './app-shell-context', './app-shell-layout', './side-insets-context', 'react', 'react-native']);
    // The side insets (W8) arrive through a context of their own, which needs no safe-area module either.
    const sides = withoutComments(read('lib/side-insets-context.ts'));
    expect([...sides.matchAll(/from '([^']+)'/g)].map((match) => match[1]).sort()).toEqual(['./app-shell-layout', 'react']);
  });
});
