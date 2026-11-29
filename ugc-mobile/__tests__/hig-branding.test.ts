import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const mobileRoot = path.resolve(__dirname, '..');

function sourceFiles(root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(root)) {
    const absolutePath = path.join(root, entry);
    const stats = statSync(absolutePath);
    if (stats.isDirectory()) files.push(...sourceFiles(absolutePath));
    else if (/\.tsx?$/.test(entry)) files.push(absolutePath);
  }
  return files;
}

const files = ['app', 'components', 'lib'].flatMap((root) => sourceFiles(path.join(mobileRoot, root)));

/**
 * Apple's Branding chapter: "Use your brand's unique voice and tone in all the
 * written communication you display", and the Design principles' Familiarity
 * rule — "Once you establish a behavior or appearance for an element, apply it
 * throughout your design."
 *
 * The app's own name is the first thing that has to obey that. The owner named
 * the product "Magic Booklet" (2026-11-05, and on 2026-11-28 for every place it
 * appears): the store listings, the Home Screen label (`app.json`'s `name`), the
 * website and the wordmark on Home, onboarding and the side menu all read Magic
 * Booklet, so every sentence that names the product reads Magic Booklet too.
 * Until 2026-11-28 the app spelled it "Magicbooklet", and this test held that.
 */
const BRAND = 'Magic Booklet';

/**
 * Only the spellings that can only ever be prose. All-lowercase `magicbooklet`
 * is this codebase's slug, URL scheme and tool id — an address rather than the
 * brand — and a name that runs on into code (`MagicbookletApiClient`) is an
 * identifier, so neither is listed here.
 */
const OFF_BRAND = [/\bMagicbooklet\b/, /\bMagicBooklet\b/];

function offBrandSpellings(source: string) {
  return source
    .split('\n')
    .flatMap((line, index) => OFF_BRAND
      .filter((pattern) => pattern.test(line))
      .map((pattern) => `${index + 1}: ${(line.match(pattern) ?? [''])[0].trim()}`));
}

describe('HIG branding — the product has one name', () => {
  it('flags the one-word spelling', () => {
    expect(offBrandSpellings('body="Review how Magicbooklet collects data."')).toEqual(['1: Magicbooklet']);
  });

  it('accepts the two-word spelling', () => {
    expect(offBrandSpellings('body="Review how Magic Booklet collects data."')).toEqual([]);
  });

  it('flags the camel-cased spelling', () => {
    expect(offBrandSpellings('const app = "MagicBooklet";')).toEqual(['1: MagicBooklet']);
  });

  it('leaves the identifiers alone', () => {
    // Schemes, slugs, hosts and tool ids are addresses, not the brand, and a
    // type name is code.
    const identifiers = [
      "const scheme = 'exp+magicbooklet-mobile://';",
      "const site = 'https://magicbooklet.com/invite';",
      "sourceToolSlug: 'magicbooklet',",
      "import type { MagicbookletApiClient } from './api-client';",
    ].join('\n');

    expect(offBrandSpellings(identifiers)).toEqual([]);
  });

  it('spells the product one way everywhere it names itself', () => {
    const violations = files.flatMap((filePath) => offBrandSpellings(readFileSync(filePath, 'utf8'))
      .map((detail) => `${path.relative(mobileRoot, filePath).replaceAll(path.sep, '/')}:${detail}`));

    expect(violations).toEqual([]);
  });

  it('matches the wordmark the app actually renders', () => {
    const lockup = readFileSync(path.join(mobileRoot, 'components/ui.tsx'), 'utf8');
    const welcome = readFileSync(path.join(mobileRoot, 'components/onboarding-welcome.tsx'), 'utf8');

    expect(lockup).toContain(`accessibilityLabel="${BRAND}"`);
    expect(welcome).toContain(BRAND);
  });
});
