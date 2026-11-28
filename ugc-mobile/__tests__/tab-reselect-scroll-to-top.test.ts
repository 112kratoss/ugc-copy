import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function readSource(path: string) {
  return readFileSync(join(__dirname, '..', path), 'utf8');
}

/**
 * The list takes the ref itself, or a callback ref that fills it first thing
 * (the pull to refresh reads the same list's scroll view,
 * components/refresh-book.tsx) and is given to the list.
 */
function expectListFillsRef(source: string, refName: string, param: string) {
  if (source.includes(`ref={${refName}}`)) return;
  const callback = new RegExp(
    `const (\\w+) = useCallback\\(\\(${param}: [^)]*\\) => \\{\\s*${refName}\\.current = ${param};`,
  ).exec(source);
  expect(callback, `a callback ref that sets ${refName}.current`).not.toBeNull();
  expect(source).toContain(`ref={${callback![1]}}`);
}

describe('bottom-tab reselect scroll-to-top wiring', () => {
  it.each([
    ['Home', 'components/home-dashboard.tsx', 'feedRef'],
    ['Showcase', 'app/(tabs)/showcase.tsx', 'feedRef'],
    ['Profile', 'components/profile-dashboard.tsx', 'listRef'],
  ])('registers the %s FlashList with the tab reselect hook', (_, path, refName) => {
    const source = readSource(path);

    expect(source).toContain(`useScrollToTop(${refName})`);
    expectListFillsRef(source, refName, 'list');
  });

  it('registers the Alerts ScrollView with the tab reselect hook', () => {
    const source = readSource('app/(tabs)/studio.tsx');

    expect(source).toContain('useScrollToTop(scrollRef)');
    expectListFillsRef(source, 'scrollRef', 'scrollView');
  });

  it('keeps one Home feed list across a lane swap, and places it itself', () => {
    const source = readSource('components/home-dashboard.tsx');

    // Keying the list by the lane remounted it, which threw away the header
    // with it: the shelf above the filters was rebuilt on every press, and the
    // new list painted at the top with an empty feed before the reader could
    // be put back. The list now stays, and `selectChip` places it.
    expect(source).not.toContain('key={`home-feed-${activeChipId}`}');
    expect(source).toContain('feedRef.current?.scrollToOffset({ offset: target, animated: false })');
    // Ranked lanes start at the top; Recent keeps its place as new posts land
    // (since 2026-09-21). Until the shelf replaced the header rail, the rail's
    // own list carried the `disabled: true` this line used to look for.
    // Keeping the list across a swap does not disturb this: filmed at 60 fps,
    // the header holds still through a swap into Recent as through any other.
    expect(source).toContain("maintainVisibleContentPosition={{ disabled: activeChip.filters.sort !== 'recent' }}");
  });

  it('gives a lane still loading the room to hold the offset it was placed at', () => {
    const source = readSource('components/home-dashboard.tsx');

    // Without this the skeleton collapses the content, the list clamps to the
    // top, and the filter row slides away from the finger that pressed it.
    expect(source).toContain('minHeight: windowHeight');
  });

  it('drops a pending lane placement the moment the reader takes the list', () => {
    const source = readSource('components/home-dashboard.tsx');

    // A swap into an uncached lane leaves the placement armed until the first
    // page lands. Without this, a reader who flicks away in that gap is pulled
    // back to the filter row when the content finally grows under them.
    const drag = /onScrollBeginDrag=\{\(\) => \{[\s\S]*?laneRestoreRef\.current = null;/;
    expect(source).toMatch(drag);
  });
});
