#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Native changes a store binary carries from a version on, and how app.json shows each. A tree
 * that carries one at a version whose binary is already in users' hands, built without it, would
 * ship a second, different build under that version (REVIEW-1039, finding 3): Play takes it, and
 * App Store Connect never lets the iPad family go once a version has shipped it.
 */
export const NATIVE_CHANGES = [
  {
    platform: 'ios',
    name: 'the native iPad app (`ios.supportsTablet`)',
    firstVersion: '0.1.11',
    carriedBy: (app) => app.ios?.supportsTablet === true,
  },
  {
    platform: 'android',
    name: "Android's large-screen activity (`./plugins/withAndroidLargeScreenActivity`)",
    firstVersion: '0.1.11',
    carriedBy: (app) => JSON.stringify(app.plugins ?? []).includes('./plugins/withAndroidLargeScreenActivity'),
  },
];

function versionBefore(version, other) {
  const a = version.split('.').map(Number);
  const b = other.split('.').map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) < (b[index] ?? 0);
  }
  return false;
}

/**
 * What stops a store build of this tree: each native change app.json carries at the version
 * `ota-targets.json` records for that platform's binary in users' hands, when that binary is
 * older than the change. Empty when the tree may be built.
 *
 * @param {{ version: string, ios?: { supportsTablet?: boolean }, plugins?: unknown[] }} app app.json's `expo`
 * @param {{ ios?: { appVersion?: string, buildNumber?: number }, android?: { appVersion?: string, buildNumber?: number } }} targets ota-targets.json's `targets`
 */
export function nativeChangesUnderShippedVersion(app, targets) {
  return NATIVE_CHANGES.filter((change) => change.carriedBy(app)
    && targets[change.platform]?.appVersion === app.version
    && versionBefore(app.version, change.firstVersion))
    .map((change) => `${change.platform}: app.json carries ${change.name} at ${app.version}, the version of the `
      + `${change.platform} build in users' hands (ota-targets.json, build ${targets[change.platform].buildNumber}), `
      + `which was built without it. It ships from ${change.firstVersion}: bump the version before a store build.`);
}

function runCli() {
  const mobileRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const read = (file) => JSON.parse(fs.readFileSync(path.join(mobileRoot, file), 'utf8'));
  const problems = nativeChangesUnderShippedVersion(read('app.json').expo, read('ota-targets.json').targets);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
}

/**
 * Whether Node runs this file as its program. Node gives a module its real path, and the path it
 * was started by can pass through a link (a checkout under a linked folder, as macOS's /tmp is), so
 * the two are compared as real paths. Compared as given, a start through a link checked nothing
 * and ended 0 (REVIEW-1039-DELTA, note 5).
 */
function startedAsProgram() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (startedAsProgram()) {
  runCli();
}
