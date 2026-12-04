import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

const projectRoot = join(__dirname, '..');
const read = (file: string) => readFileSync(join(projectRoot, file), 'utf8');

/**
 * The iOS twin of the Android patches' "is compiled at all" cases (`android-video-view-touch-end`,
 * `android-fullscreen-waiting-clip`, `android-remote-video-still`). Since Expo SDK 58 the Podfile
 * prebuild writes links Expo's modules precompiled unless told otherwise, and a patch to a
 * module's Swift is then ignored without a word: the build is green with stock expo-video, and the
 * two-byte range request, the cache's counted ownership and `LightVideoView` are gone
 * (REVIEW-1039, finding 7). `expo.autolinking.ios.buildFromSource` is what compiles them in.
 */
describe('the iOS video patches', () => {
  const iosPatches = readdirSync(join(projectRoot, 'patches')).filter((name) => /^expo-video\+.*\+ios-.*\.patch$/.test(name));

  it('patch the Swift of expo-video', () => {
    expect(iosPatches.length).toBeGreaterThan(0);
    for (const name of iosPatches) expect(read(join('patches', name))).toMatch(/^diff --git a\/node_modules\/expo-video\/ios\/.*\.swift /m);
  });

  it('are compiled at all: the module is built from source on iOS', () => {
    // The template prebuild generates ios/ from links precompiled modules by default.
    const template = join(dirname(createRequire(join(projectRoot, 'package.json')).resolve('expo/package.json')), 'template.tgz');
    const podfile = spawnSync('tar', ['-xzOf', template, 'package/ios/Podfile'], { encoding: 'utf8' });
    expect(podfile.status).toBe(0);
    expect(podfile.stdout).toContain("ENV['EXPO_USE_PRECOMPILED_MODULES'] ||= '1'");

    const listed = JSON.parse(read('package.json')).expo?.autolinking?.ios?.buildFromSource?.includes('expo-video') === true;
    expect(listed).toBe(true);
  });
});
