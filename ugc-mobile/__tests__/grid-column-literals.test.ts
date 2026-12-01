import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * A grid's columns follow the window, never a number written into a screen
 * (foldables and tablets plan, 2026-12-01). Two columns that suit a phone
 * stretch across an unfolded foldable or a tablet: Explore cut tall pictures
 * into strips there until its columns followed the width (#1001). Each grid
 * asks `lib/window-class.ts` (`adaptiveGridColumns`, through its own
 * `AdaptiveGrid`), whose compact answer is the phone's count.
 *
 * This fails a column count written as a number in `app/` or `components/`: a
 * FlashList's `numColumns`, a `columns` prop, or a constant named for columns.
 */
const mobileRoot = path.resolve(__dirname, '..');

function sourceFiles(root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(root)) {
    const absolutePath = path.join(root, entry);
    if (statSync(absolutePath).isDirectory()) files.push(...sourceFiles(absolutePath));
    else if (/\.tsx?$/.test(entry)) files.push(absolutePath);
  }
  return files;
}

/** Comments may name a count; only code counts. A `//` after a colon is a URL, not a comment. */
function stripComments(source: string) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

const COLUMN_LITERALS = [
  // numColumns={2}, numColumns: 2, numColumns={wide ? 3 : 2}, a number in either branch;
  // columns={3} and columns: 3 the same
  /\b(?:numColumns|columns)\s*(?:=\s*\{|:)\s*(?:\d|[^}\n]*\?\s*\d|[^}\n]*\?[^:}\n]*:\s*\d)/g,
  // const PROFILE_GALLERY_COLUMNS = 3, const COLUMNS: number = 5, const columns = 2, let numColumns = 3
  /\b(?:const|let|var)\s+(?:[A-Za-z_$][\w$]*_)?(?:COLUMNS|[Cc]olumns|numColumns)\s*(?::\s*[\w$]+\s*)?=\s*\d/g,
];

export function columnLiterals(source: string): string[] {
  const code = stripComments(source);
  return COLUMN_LITERALS.flatMap((pattern) => code.match(pattern) ?? []);
}

/** Files whose fixed columns are not a grid of content. Each says why. */
const EXEMPT: Record<string, string> = {
  'components/media-wall.tsx': "the sign-in screen's backdrop: five tilted columns of the same twelve pictures, drifting; wider pictures on a tablet are still a backdrop",
};

describe('grid column counts', () => {
  const files = ['app', 'components'].flatMap((root) => sourceFiles(path.join(mobileRoot, root)));

  it('finds the sources it reads', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('writes no column count into a screen: grids ask the window (lib/window-class.ts)', () => {
    const offenders = files.flatMap((file) => {
      const relative = path.relative(mobileRoot, file).split(path.sep).join('/');
      if (EXEMPT[relative]) return [];
      return columnLiterals(readFileSync(file, 'utf8')).map((literal) => `${relative}: ${literal}`);
    });
    expect(offenders).toEqual([]);
  });

  it('still finds the exempt files and their columns, so a stale entry is noticed', () => {
    for (const relative of Object.keys(EXEMPT)) {
      expect(columnLiterals(readFileSync(path.join(mobileRoot, relative), 'utf8')), relative).not.toEqual([]);
    }
  });

  it('catches each way a count is written, and not one read from the window', () => {
    expect(columnLiterals('<FlashList numColumns={2} />')).toHaveLength(1);
    expect(columnLiterals('<FlashList numColumns={ 3 } />')).toHaveLength(1);
    expect(columnLiterals('const props = { numColumns: 2 };')).toHaveLength(1);
    expect(columnLiterals('<ProfileGridSkeleton columns={3} />')).toHaveLength(1);
    expect(columnLiterals('const PROFILE_GALLERY_COLUMNS = 3;')).toHaveLength(1);
    expect(columnLiterals('const COLUMNS = 5;')).toHaveLength(1);
    expect(columnLiterals('const GRID_COLUMNS: number = 3;')).toHaveLength(1);
    expect(columnLiterals('const columns = 2;')).toHaveLength(1);
    expect(columnLiterals('let numColumns = 3;')).toHaveLength(1);
    expect(columnLiterals('<FlashList numColumns={wide ? 3 : 2} />')).toHaveLength(1);
    expect(columnLiterals('<FlashList numColumns={isTablet ? GRID.wide : 2} />')).toHaveLength(1);
    expect(columnLiterals('<FlashList numColumns={large ? 1 : columns} />')).toHaveLength(1);
    expect(columnLiterals('const columns = adaptiveGridColumns(width, GRID);')).toEqual([]);
    expect(columnLiterals('<FlashList numColumns={gridLayout.columns} />')).toEqual([]);
    expect(columnLiterals('<ProfileGridSkeleton columns={columns} />')).toEqual([]);
    expect(columnLiterals('// numColumns={2} was the phone\'s')).toEqual([]);
  });
});
