import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

const projectRoot = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/**
 * Expo Router 58 runs its own fork of React Navigation, and its navigators provide that fork's
 * contexts. A hook from `@react-navigation/*` reads the other package's context, finds no navigator
 * and throws at runtime, which no type check catches while the package is still installed. Screens
 * take their hooks from `lib/navigation-hooks.ts` and their navigator types from Expo Router.
 */
describe('navigation imports', () => {
  it('never reach React Navigation directly from app code', () => {
    const offenders = ['app', 'components', 'lib']
      .flatMap((dir) => sourceFiles(join(projectRoot, dir)))
      .filter((path) => /from ['"]@react-navigation\//.test(readFileSync(path, 'utf8')))
      .map((path) => relative(projectRoot, path));
    expect(offenders).toEqual([]);
  });

  it('keeps React Navigation out of the app dependencies', () => {
    const { dependencies } = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(dependencies).filter((name) => name.startsWith('@react-navigation/'))).toEqual([]);
  });

  // expo-observe requires `@react-navigation/native` inside a try (an optional peer), and Metro
  // bundles any such require it can resolve. npm keeps an optional peer the lockfile already
  // holds, so SDK 55's 7.3.14 stayed through the upgrade: a second React Navigation in every
  // bundle, with query-string and decode-uri-component 0.2.2 under it, that also let a stray
  // import typecheck.
  it('keeps React Navigation out of the lockfile', () => {
    const { packages } = JSON.parse(readFileSync(join(projectRoot, 'package-lock.json'), 'utf8')) as {
      packages: Record<string, unknown>;
    };
    expect(Object.keys(packages).filter((location) => /(^|\/)node_modules\/@react-navigation\//.test(location))).toEqual([]);
  });
});
