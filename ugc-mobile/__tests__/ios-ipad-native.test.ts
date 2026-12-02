import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const projectRoot = join(__dirname, '..');
const read = (relativePath: string) => readFileSync(join(projectRoot, relativePath), 'utf8');
const app = JSON.parse(read('app.json')).expo;
const changes = JSON.parse(read('experiments/ios-ipad-native/app-json-changes.json'));
const ipadOrientations = changes['expo.ios.infoPlist.UISupportedInterfaceOrientations~ipad'] as string[];
const native = app.ios.supportsTablet === true;

/**
 * Phase 2 of the foldables and tablets plan: the iPad as a native app. The
 * edits move the iOS runtime fingerprint, so they wait in
 * `experiments/ios-ipad-native/` until an iOS store build (see its README).
 */
describe('iPad as a native app', () => {
  it('is still the iPhone app on iPad only because 0.1.10 is the newest store version', () => {
    // A version past 0.1.10 is the next iOS store build: it makes the iPad native, or says why not.
    if (!native) expect(app.version).toBe('0.1.10');
  });

  it('turns every way on iPad once native, and never asks for the whole screen', () => {
    expect(ipadOrientations).toHaveLength(4);
    const onIpad = app.ios.infoPlist['UISupportedInterfaceOrientations~ipad'];
    if (native) {
      expect([...onIpad].sort()).toEqual([...ipadOrientations].sort());
    } else {
      expect(onIpad).toEqual(['UIInterfaceOrientationPortrait']);
    }
    // Deprecated in iPadOS 26; on the iPhone Duo's open screen it means black bars.
    expect(app.ios.requireFullScreen ?? false).toBe(false);
    expect(app.ios.infoPlist.UIRequiresFullScreen ?? false).toBe(false);
  });

  it('keeps iPhones upright either way', () => {
    expect(app.ios.infoPlist.UISupportedInterfaceOrientations).toEqual(['UIInterfaceOrientationPortrait']);
  });
});
