import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const projectRoot = join(__dirname, '..');
const read = (relativePath: string) => readFileSync(join(projectRoot, relativePath), 'utf8');
const app = JSON.parse(read('app.json')).expo;
const native = app.ios.supportsTablet === true;
const experimentFolder = 'experiments/ios-ipad-native';

/** The first store version with a native iPad app: 0.1.10 runs on iPad in the iPhone app's compatibility window. */
const FIRST_STORE_VERSION = '0.1.11';

/** Every way an iPad turns. */
const IPAD_ORIENTATIONS = [
  'UIInterfaceOrientationPortrait',
  'UIInterfaceOrientationPortraitUpsideDown',
  'UIInterfaceOrientationLandscapeLeft',
  'UIInterfaceOrientationLandscapeRight',
];

function versionAtLeast(version: string, minimum: string) {
  const current = version.split('.').map(Number);
  const floor = minimum.split('.').map(Number);
  for (let index = 0; index < Math.max(current.length, floor.length); index += 1) {
    if ((current[index] ?? 0) !== (floor[index] ?? 0)) return (current[index] ?? 0) > (floor[index] ?? 0);
  }
  return true;
}

/**
 * Phase 2 of the foldables and tablets plan: the iPad as a native app. Parked in
 * `experiments/ios-ipad-native/` until an iOS store build could carry it, and
 * graduated on the Expo SDK 58 branch (2026-12-03) for 0.1.11, the owner's D5
 * (once Track B passes on the iPad Air 11-inch and iPad Pro 13-inch simulators).
 */
describe('iPad as a native app', () => {
  it(`is native from ${FIRST_STORE_VERSION}, for good`, () => {
    // App Store Connect refuses an update that drops a device family the
    // version before it supported. app.json says 0.1.10 until the bump to 0.1.11
    // in the commit that ships (the plan's Track D); from then on, every
    // version keeps the iPad.
    if (versionAtLeast(app.version, FIRST_STORE_VERSION)) expect(native).toBe(true);
  });

  it('leaves only its record in experiments/ once native', () => {
    // The edits it held are app.json's own now.
    if (native) {
      expect(readdirSync(join(projectRoot, experimentFolder)).filter((name) => !name.startsWith('.'))).toEqual(['README.md']);
    }
  });

  it('turns every way on iPad once native, and never asks for the whole screen', () => {
    const onIpad = app.ios.infoPlist['UISupportedInterfaceOrientations~ipad'];
    if (native) {
      expect([...onIpad].sort()).toEqual([...IPAD_ORIENTATIONS].sort());
    } else {
      expect(onIpad).toEqual(['UIInterfaceOrientationPortrait']);
    }
    // Deprecated in iPadOS 26, where an app takes any window size; on the
    // iPhone Duo's open screen it means black bars.
    expect(app.ios.requireFullScreen ?? false).toBe(false);
    expect(app.ios.infoPlist.UIRequiresFullScreen ?? false).toBe(false);
  });

  it('keeps iPhones upright either way', () => {
    expect(app.ios.infoPlist.UISupportedInterfaceOrientations).toEqual(['UIInterfaceOrientationPortrait']);
  });
});
