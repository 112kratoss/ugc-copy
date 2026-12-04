import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * The oldest iOS a store build installs on. Expo SDK 58 raised it from 15.1 (SDK 55, store build
 * 0.1.10) to 16.4, and 0.1.11 is the first build on SDK 58: iPhones on iOS 15.1 to 16.3 keep 0.1.10
 * for good, since no update from an SDK 58 `main` reaches their SDK 55 runtime (REVIEW-1039,
 * finding 4). Raising the floor drops phones, so it is the owner's decision, and the server's
 * `minimumAppVersion` stays below 0.1.11 while 0.1.10 serves them
 * (docs/production-deployment-runbook.md, "Mobile Compatibility"). A later SDK that moves the
 * floor, or a `deploymentTarget` set in app.json, fails here before it reaches a store build.
 */
const IOS_FLOOR = '16.4';

const mobileRoot = path.join(__dirname, '..');
const requireFromMobile = createRequire(path.join(mobileRoot, 'package.json'));
const expoPackage = requireFromMobile.resolve('expo/package.json');

/** A file of the template `expo prebuild` generates `ios/` from. */
function templateFile(file: string) {
  const read = spawnSync('tar', ['-xzOf', path.join(path.dirname(expoPackage), 'template.tgz'), `package/ios/${file}`], { encoding: 'utf8' });
  expect(read.status).toBe(0);
  return read.stdout;
}

describe('the iOS deployment floor', () => {
  it(`is ${IOS_FLOOR} in the template prebuild generates the app from`, () => {
    expect(templateFile('Podfile')).toContain(`platform :ios, podfile_properties['ios.deploymentTarget'] || '${IOS_FLOOR}'`);
    const targets = [...templateFile('HelloWorld.xcodeproj/project.pbxproj').matchAll(/IPHONEOS_DEPLOYMENT_TARGET = ([\d.]+);/g)];
    expect(targets.length).toBeGreaterThan(0);
    expect(new Set(targets.map(([, version]) => version))).toEqual(new Set([IOS_FLOOR]));
  });

  it(`is ${IOS_FLOOR} in Expo's own pods, which no app may go below`, () => {
    const requireFromExpo = createRequire(expoPackage);
    const core = path.dirname(requireFromExpo.resolve('expo-modules-core/package.json'));
    expect(readFileSync(path.join(core, 'ExpoModulesCore.podspec'), 'utf8')).toContain(`:ios => '${IOS_FLOOR}'`);
  });

  it('is not moved by app.json', () => {
    // expo-build-properties' `ios.deploymentTarget` would write `Podfile.properties.json`.
    expect(readFileSync(path.join(mobileRoot, 'app.json'), 'utf8')).not.toContain('deploymentTarget');
  });
});
