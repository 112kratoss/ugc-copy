import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const projectRoot = process.cwd();
const packageJson = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')) as {
  overrides?: Record<string, string>;
};
type LockEntry = {
  version?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};
const packageLock = JSON.parse(readFileSync(join(projectRoot, 'package-lock.json'), 'utf8')) as {
  packages?: Record<string, LockEntry>;
};

/**
 * The first version clear of the advisories, for each major line a copy may be
 * installed at. A copy on a line with no floor fails until its floor is looked
 * up: `npm audit --package-lock-only` over a lockfile that pins the version
 * names what still covers it.
 */
const FLOORS: Record<string, Record<string, string>> = {
  // GHSA-6j4f-fj2g-mc7p (below 5.0.10), GHSA-qhr7-859c-m2p7 (below 5.0.11) and
  // GHSA-q2hr-2g5m-vwhr (below 5.0.12).
  'brace-expansion': { 5: '5.0.12' },
  nanoid: { 3: '3.3.18' },
  postcss: { 8: '8.5.23' },
  // GHSA-2883-xcg3-v3hh covers 3.0.0 to 3.15.1 and 4.0.0 to 4.3.1. Expo SDK
  // 55's tooling held a 3.15.1 at the top level; SDK 58 installs none of line 3.
  'js-yaml': { 3: '3.15.2', 4: '4.3.2' },
  // GHSA-qr28-fpjm-wq7f covers 0.5.0 and below. No 0.2 release is fixed, and
  // 0.5.1 is ESM-only, which query-string 7's require cannot load, so an
  // override is no remedy. It came in under React Navigation's query-string;
  // SDK 58 installs none (navigation-imports.test.ts).
  'decode-uri-component': { 0: '0.5.1' },
};

/** Every copy of a package the lockfile installs, nested ones included. */
function installedCopies(packageName: string) {
  return Object.entries(packageLock.packages ?? {})
    .filter(([location]) => location === `node_modules/${packageName}` || location.endsWith(`/node_modules/${packageName}`))
    .map(([location, entry]) => ({ location, version: entry.version ?? '' }));
}

function versionAtLeast(version: string, minimum: string) {
  const current = version.split('.').map(Number);
  const floor = minimum.split('.').map(Number);
  for (let index = 0; index < Math.max(current.length, floor.length); index += 1) {
    if ((current[index] ?? 0) > (floor[index] ?? 0)) return true;
    if ((current[index] ?? 0) < (floor[index] ?? 0)) return false;
  }
  return true;
}

describe('mobile dependency security baseline', () => {
  it('pins brace-expansion with an override', () => {
    expect(packageJson.overrides?.['brace-expansion']).toBe('5.0.13');
  });

  // The override hands every caller line 5, whose CommonJS build exports
  // `{ expand }` where lines 1 to 4 exported the function itself. Main keeps a
  // patch that makes the export callable for minimatch 3; SDK 58's only caller
  // is minimatch 10, which reads `expand`, so the patch is not carried. A caller
  // of an older line fails here until that patch comes back.
  it('gives the pinned brace-expansion only to callers of its line-5 API', () => {
    const callers = Object.entries(packageLock.packages ?? {}).flatMap(([location, entry]) => {
      const range = { ...entry.peerDependencies, ...entry.optionalDependencies, ...entry.dependencies }['brace-expansion'];
      return range ? [{ location, range }] : [];
    });
    expect(callers.length).toBeGreaterThan(0);
    expect(callers.filter(({ range }) => !/^[\^~]?5\./.test(range))).toEqual([]);
  });

  // A package no longer installed has nothing left to remediate; a nested copy
  // counts as much as the top-level one.
  it.each(Object.keys(FLOORS))('keeps every installed copy of %s above its advisory ranges', (packageName) => {
    for (const { location, version } of installedCopies(packageName)) {
      const floor = FLOORS[packageName][version.split('.')[0]];
      expect(floor, `${location}@${version}: no floor for its major line`).toBeDefined();
      expect(versionAtLeast(version, floor), `${location}@${version} is below ${floor}`).toBe(true);
    }
  });
});
