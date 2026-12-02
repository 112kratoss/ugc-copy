import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

const mobileRoot = path.resolve(__dirname, '..');
const requireFromMobile = createRequire(path.join(mobileRoot, 'package.json'));
const readInstalled = (relativePath: string) =>
  readFileSync(path.join(mobileRoot, 'node_modules', relativePath), 'utf8');

/**
 * The SDK 58 build keeps React Native's own fetch as the global `fetch` (owner,
 * 2026-12-02), and every Supabase and API call goes through it
 * (lib/supabase-fetch.ts). Expo installs expo/fetch in its place unless
 * EXPO_PUBLIC_USE_RN_FETCH says otherwise when the bundle is built, so the choice
 * lives in metro.config.js, which every bundle Metro makes loads first. The pins
 * on Expo's files fail when an SDK upgrade moves where that variable is read, so
 * the choice is looked at again then rather than lost.
 */
describe("React Native's fetch stays the global fetch", () => {
  const before = process.env.EXPO_PUBLIC_USE_RN_FETCH;
  afterEach(() => {
    if (before === undefined) delete process.env.EXPO_PUBLIC_USE_RN_FETCH;
    else process.env.EXPO_PUBLIC_USE_RN_FETCH = before;
  });

  it('is chosen by the Metro config whatever the shell says, and keys its transform cache', () => {
    process.env.EXPO_PUBLIC_USE_RN_FETCH = '0';
    const configPath = requireFromMobile.resolve('./metro.config.js');
    delete requireFromMobile.cache[configPath];
    const config = requireFromMobile(configPath) as { cacheVersion?: string };

    expect(process.env.EXPO_PUBLIC_USE_RN_FETCH).toBe('1');
    expect(config.cacheVersion).toMatch(/\+rn-fetch-1$/);
  });

  it('is what Expo reads before it installs its own fetch', () => {
    const runtime = readInstalled('expo/build/winter/runtime.native.js');

    expect(runtime).toContain(
      "const useRnFetch = process.env.EXPO_PUBLIC_USE_RN_FETCH === '1' || process.env.EXPO_PUBLIC_USE_RN_FETCH === 'true';",
    );
    expect(runtime).toMatch(
      /if \(!useRnFetch\) \{[\s\S]*?install\('fetch', \(\)=>require\('\.\/fetch'\)\.fetch\);\s*\}/,
    );
  });

  it('is inlined into node_modules from the environment of the process transforming them', () => {
    const preset = readInstalled('babel-preset-expo/build/configs/expo.js');

    expect(preset).toMatch(
      /if \(options\.isNodeModule\) \{\s*inlines\['process\.env\.EXPO_PUBLIC_USE_RN_FETCH'\] = process\.env\.EXPO_PUBLIC_USE_RN_FETCH;\s*\}/,
    );
  });
});
