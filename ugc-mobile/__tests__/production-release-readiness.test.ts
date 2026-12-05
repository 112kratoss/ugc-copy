import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  extractEasSubmissionId,
  verifyEasStoreBuild,
} from '../scripts/verify-eas-store-build.mjs';
import { findBundledEnvProblems } from '../scripts/verify-bundled-client-env.mjs';
import { nativeChangesUnderShippedVersion } from '../scripts/verify-store-version.mjs';
import { getMissingProductionClientEnv } from '../app.config';

const mobileRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(mobileRoot, '..');

function read(relativePath: string) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

describe('mobile production release contracts', () => {
  it('keeps every mobile release manifest aligned to version 0.1.10', () => {
    const appJson = JSON.parse(read('ugc-mobile/app.json'));
    const packageJson = JSON.parse(read('ugc-mobile/package.json'));
    const packageLock = JSON.parse(read('ugc-mobile/package-lock.json'));

    expect(appJson.expo.version).toBe('0.1.10');
    expect(packageJson.version).toBe(appJson.expo.version);
    expect(packageLock.version).toBe(appJson.expo.version);
    expect(packageLock.packages[''].version).toBe(appJson.expo.version);
  });

  // REVIEW-1039, finding 3: the workflow builds whatever version app.json names, and the pins in
  // `ios-ipad-native.test.ts` and `android-large-screen-activity.test.ts` hold from 0.1.11 only.
  it('refuses a store build that carries a native change under a version already in users\' hands', () => {
    const workflow = read('.github/workflows/mobile-store-release.yml');
    const authorize = workflow.slice(workflow.indexOf('  authorize:'), workflow.indexOf('  validate:'));
    const versionRead = authorize.indexOf('test "$app_version" = ');
    const check = authorize.indexOf('node ugc-mobile/scripts/verify-store-version.mjs');
    expect(versionRead).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(versionRead);
    expect(check).toBeLessThan(authorize.indexOf('successful_runs='));

    const shippedAt = (version: string) => ({
      ios: { appVersion: version, buildNumber: 63 },
      android: { appVersion: version, buildNumber: 82 },
    });
    const large = { ios: { supportsTablet: true }, plugins: ['./plugins/withAndroidLargeScreenActivity'] };
    // Main's tree, the iPhone app without the activity: what 0.1.10 was built from.
    expect(nativeChangesUnderShippedVersion({ version: '0.1.10', ios: { supportsTablet: false }, plugins: [] }, shippedAt('0.1.10'))).toEqual([]);
    // Both changes under 0.1.10, which phones run without them.
    expect(nativeChangesUnderShippedVersion({ version: '0.1.10', ...large }, shippedAt('0.1.10'))).toEqual([
      expect.stringMatching(/^ios: app\.json carries the native iPad app .* at 0\.1\.10, .* build 63\b/),
      expect.stringMatching(/^android: app\.json carries Android's large-screen activity .* at 0\.1\.10, .* build 82\b/),
    ]);
    // Bumped to 0.1.11, and once 0.1.11 is the version in users' hands, built with both.
    expect(nativeChangesUnderShippedVersion({ version: '0.1.11', ...large }, shippedAt('0.1.10'))).toEqual([]);
    expect(nativeChangesUnderShippedVersion({ version: '0.1.11', ...large }, shippedAt('0.1.11'))).toEqual([]);

    // This tree, started as the workflow starts it: both changes, at 0.1.10 (pinned in the first case)
    // until the bump to 0.1.11 in the commit that ships (the plan's Track D). The bump turns this run
    // to a pass: `status` 0 and `stderr` ''. A pass and a skip read the same here then, and the next
    // case keeps the script's start covered on a refused tree of its own.
    const run = spawnSync(process.execPath, ['ugc-mobile/scripts/verify-store-version.mjs'], { cwd: repoRoot, encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/^ios: .*\nandroid: .*\n$/);
  });

  // REVIEW-1039-DELTA, note 5: the script checks only when it is the program Node runs, which it
  // told by comparing the path it was started by with its own URL. Node gives a module its real
  // path, so started through a link (a checkout under a linked folder, as macOS's /tmp is) the two
  // differed, nothing was checked, and it ended 0: a pass.
  //
  // Only a refusal tells a run from a skip, so the script runs here in a tree of its own that it
  // refuses, whatever version this tree has. It reads the tree it stands in: a copy of it, in a
  // folder with an app.json carrying both native changes at the version the targets record. Its
  // targets' build numbers (901, 902) are none of the repository's, so the refusal names which tree
  // was read (the check of the fixes, left over 2: on the repository's own tree, from the bump on, a
  // run and a skip both end 0 with nothing said).
  it('checks the tree when it is started through a link', () => {
    const tree = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'store-version-'));
    try {
      const script = path.join(tree, 'scripts', 'verify-store-version.mjs');
      fs.mkdirSync(path.dirname(script));
      fs.copyFileSync(path.join(mobileRoot, 'scripts', 'verify-store-version.mjs'), script);
      fs.writeFileSync(path.join(tree, 'app.json'), JSON.stringify({
        expo: { version: '0.1.10', ios: { supportsTablet: true }, plugins: ['./plugins/withAndroidLargeScreenActivity'] },
      }));
      fs.writeFileSync(path.join(tree, 'ota-targets.json'), JSON.stringify({
        targets: { ios: { appVersion: '0.1.10', buildNumber: 901 }, android: { appVersion: '0.1.10', buildNumber: 902 } },
      }));
      const links = path.join(tree, 'links');
      fs.mkdirSync(links);
      fs.symlinkSync(script, path.join(links, 'verify-store-version.mjs'));
      fs.symlinkSync(path.dirname(script), path.join(links, 'scripts'), 'dir');
      for (const started of [
        script, // its own path, as the workflow starts it
        path.join(links, 'verify-store-version.mjs'), // a linked file
        path.join(links, 'scripts', 'verify-store-version.mjs'), // a linked folder
      ]) {
        const run = spawnSync(process.execPath, [started], { cwd: links, encoding: 'utf8' });
        expect(run.status, started).toBe(1);
        expect(run.stderr, started).toMatch(/^ios: .* at 0\.1\.10, .* build 901\b.*\nandroid: .* at 0\.1\.10, .* build 902\b.*\n$/);
      }
    } finally {
      fs.rmSync(tree, { recursive: true, force: true });
    }
  });

  it('uses store-native crash reporting without requiring Sentry configuration', () => {
    const packageJson = JSON.parse(read('ugc-mobile/package.json'));
    const appJson = JSON.parse(read('ugc-mobile/app.json'));
    const metroConfig = read('ugc-mobile/metro.config.js');
    const layout = read('ugc-mobile/app/_layout.tsx');
    const readme = read('ugc-mobile/README.md');

    expect(packageJson.dependencies['@sentry/react-native']).toBeUndefined();
    expect(appJson.expo.plugins).not.toContain('@sentry/react-native/expo');
    expect(metroConfig).not.toContain('Sentry');
    expect(layout).not.toContain('Sentry');
    expect(readme).toContain('App Store Connect');
    expect(readme).toContain('Google Play Console');
  });

  it('fails closed on production EAS inputs and pins the release tooling', () => {
    const packageJson = JSON.parse(read('ugc-mobile/package.json'));
    const easJson = JSON.parse(read('ugc-mobile/eas.json'));
    const validator = read('ugc-mobile/scripts/verify-production-build-env.mjs');

    expect(packageJson.scripts['eas-build-pre-install']).toContain(
      'verify-production-build-env.mjs',
    );
    // The Android store build compiles React Native from source, whose native
    // configure step needs the CMake ReactAndroid pins; the EAS image does not
    // ship it (build 2efa1903 failed on CXX1300 on 2026-09-04), so the
    // post-install hook installs it before Gradle runs.
    expect(packageJson.scripts['eas-build-post-install']).toContain(
      'install-android-cmake.mjs',
    );
    expect(easJson.cli.version).toBe('21.2.0');
    expect(easJson.cli.requireCommit).toBe(true);
    // Every iOS build runs on an image chosen here, Xcode 27.2 as on the dev
    // Mac, not the one the SDK's alias points at (Xcode 27.1 for sdk-58).
    // eas-cli 21.2.0's eas.json schema takes any image name; EAS checks it.
    for (const profile of ['development', 'preview', 'production']) {
      expect(easJson.build[profile].ios?.image, profile).toBe('macos-tahoe-26.6-xcode-27.2');
    }
    expect(easJson.build.production.env.MAGICBOOKLET_INCLUDE_DEV_CLIENT).toBe('false');
    // The source build of ReactAndroid for four ABIs overran the EAS free plan's
    // 45-minute limit (build 68 was cancelled in the last native step on
    // 2026-09-04). Play phones only run the ARM ABIs, so the store build pins
    // them through a Gradle project property; local and dev builds keep all
    // four from gradle.properties.
    expect(easJson.build.production.env.ORG_GRADLE_PROJECT_reactNativeArchitectures)
      .toBe('armeabi-v7a,arm64-v8a');
    expect(easJson.submit.staging.android.track).toBe('alpha');
    expect(easJson.submit.staging.android.releaseStatus).toBe('completed');
    expect(validator).toContain('EAS_BUILD_GIT_COMMIT_HASH');
    expect(validator).not.toContain('SENTRY');
  });

  it('refuses every production bundle when public mobile configuration is incomplete', () => {
    const complete = {
      EXPO_PUBLIC_SITE_URL: 'https://magicbooklet.com',
      EXPO_PUBLIC_API_BASE_URL: 'https://magicbooklet.com',
      EXPO_PUBLIC_WEB_API_BASE_URL: 'https://magicbooklet.com',
      EXPO_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
      EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: 'appl_example',
      EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY: 'goog_example',
    };

    expect(getMissingProductionClientEnv(complete)).toEqual([]);
    expect(
      getMissingProductionClientEnv({
        ...complete,
        EXPO_PUBLIC_SUPABASE_URL: '',
        EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY: '   ',
      }),
    ).toEqual([
      'EXPO_PUBLIC_SUPABASE_URL',
      'EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY',
    ]);

    const appConfig = read('ugc-mobile/app.config.ts');
    expect(appConfig).toContain("process.env.NODE_ENV === 'production'");
    expect(appConfig).toContain("process.env.EAS_BUILD_PROFILE === 'production'");
  });

  it('rejects a store artifact whose bundle lost the inlined client configuration', () => {
    const expected = {
      EXPO_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
      EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: 'appl_example',
      EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY: 'goog_example',
    };
    const carriesEverything = Object.values(expected).join(' ');

    expect(findBundledEnvProblems(carriesEverything, expected)).toEqual([]);

    // The shipped 0.1.1 Android bundle: valid, signed, and silently unusable.
    const problems = findBundledEnvProblems('https://magicbooklet.com', expected);
    expect(problems).toHaveLength(4);
    expect(problems[0]).toContain('EXPO_PUBLIC_SUPABASE_URL');
    expect(problems[0]).toContain('not inlined');

    // An expected value we cannot even name is a failure, never a silent pass.
    expect(
      findBundledEnvProblems(carriesEverything, { ...expected, EXPO_PUBLIC_SUPABASE_URL: '  ' }),
    ).toEqual([
      expect.stringContaining('EXPO_PUBLIC_SUPABASE_URL has no expected value'),
    ]);
  });

  it('builds only an exact green main SHA and submits only to protected tester tracks', () => {
    const workflow = read('.github/workflows/mobile-store-release.yml');
    const submitStepStart = workflow.indexOf('- name: Submit to TestFlight or closed alpha');
    const summaryStepStart = workflow.indexOf('- name: Write verified release summary');
    const testerSubmissionStep = workflow.slice(submitStepStart, summaryStepStart);
    const livePrebuildCheck = workflow.indexOf(
      '- name: Verify production serves the authorized commit before build',
    );
    const buildStep = workflow.indexOf('- name: Build signed production artifact');
    const presubmitCheck = workflow.indexOf(
      '- name: Reconfirm main before test-track submission',
    );

    expect(workflow).toContain('actions/workflows/quality.yml/runs?head_sha=');
    expect(workflow).toContain('actions/workflows/production-release.yml/runs?head_sha=');
    expect(workflow).toContain('/api/app-version?release=${EXPECTED_SHA}');
    expect(workflow.match(/body\.buildId !== process\.env\.EXPECTED_SHA/g)).toHaveLength(2);
    expect(workflow).toContain('test "$app_version" = "0.1.10"');
    expect(workflow).toContain('verify-eas-store-build.mjs');
    expect(workflow).toContain('EXPECTED_APP_VERSION');
    expect(workflow).toContain('TESTFLIGHT_INTERNAL_GROUP: ${{ vars.TESTFLIGHT_INTERNAL_GROUP }}');
    expect(workflow).toContain('--groups "$TESTFLIGHT_INTERNAL_GROUP"');
    expect(workflow).toContain('--profile production');
    expect(workflow).toContain('Submit to TestFlight or closed alpha');
    expect(submitStepStart).toBeGreaterThan(-1);
    expect(summaryStepStart).toBeGreaterThan(submitStepStart);
    expect(livePrebuildCheck).toBeGreaterThan(-1);
    expect(buildStep).toBeGreaterThan(livePrebuildCheck);
    expect(presubmitCheck).toBeGreaterThan(buildStep);
    expect(submitStepStart).toBeGreaterThan(presubmitCheck);
    expect(testerSubmissionStep).toContain('--profile staging');
    expect(testerSubmissionStep).not.toContain('--profile production');
    expect(workflow).not.toContain('submit_profile:');
    expect(workflow).toContain('| Platform |');
    expect(workflow).toContain('| App version |');
    expect(workflow).toContain('| Native build number |');
    expect(workflow).toContain('| Build ID |');
    expect(workflow).toContain('| Submission ID |');
    expect(workflow).toContain('| Commit SHA |');
  });

  it('accepts only a finished signed store artifact for the exact build inputs', () => {
    const sha = 'a'.repeat(40);
    const verified = verifyEasStoreBuild(
      {
        id: 'build-id',
        status: 'FINISHED',
        platform: 'IOS',
        gitCommitHash: sha,
        appVersion: '0.0.5',
        appBuildVersion: '27',
        buildProfile: 'production',
        distribution: 'STORE',
        isForIosSimulator: false,
        completedAt: '2026-08-04T12:00:00.000Z',
        artifacts: {
          buildUrl: 'https://expo.dev/artifacts/eas/example.ipa',
        },
      },
      {
        buildId: 'build-id',
        sha,
        appVersion: '0.0.5',
        platform: 'ios',
      },
    );

    expect(verified).toMatchObject({
      platform: 'ios',
      appVersion: '0.0.5',
      nativeBuildNumber: '27',
      buildId: 'build-id',
      commitSha: sha,
    });
  });

  it.each([
    ['wrong commit', { gitCommitHash: 'b'.repeat(40) }, 'SHA mismatch'],
    ['wrong version', { appVersion: '0.0.4' }, 'app version mismatch'],
    ['unfinished build', { status: 'IN_PROGRESS' }, 'not finished'],
    ['internal artifact', { distribution: 'INTERNAL' }, 'not a signed store distribution'],
    ['missing artifact', { artifacts: {} }, 'store artifact URL is missing'],
  ])('rejects %s metadata before submission', (_name, override, error) => {
    const sha = 'a'.repeat(40);
    const build = {
      id: 'build-id',
      status: 'FINISHED',
      platform: 'ANDROID',
      gitCommitHash: sha,
      appVersion: '0.0.5',
      appBuildVersion: '39',
      buildProfile: 'production',
      distribution: 'STORE',
      completedAt: '2026-08-04T12:00:00.000Z',
      artifacts: {
        buildUrl: 'https://expo.dev/artifacts/eas/example.aab',
      },
      ...override,
    };

    expect(() => verifyEasStoreBuild(build, {
      buildId: 'build-id',
      sha,
      appVersion: '0.0.5',
      platform: 'android',
    })).toThrow(error);
  });

  it('extracts the EAS submission ID used in the release summary', () => {
    const id = '12345678-1234-4abc-8def-123456789abc';
    const output = `Submission details: https://expo.dev/accounts/team/projects/app/submissions/${id}`;

    expect(extractEasSubmissionId(output)).toBe(id);
    expect(() => extractEasSubmissionId('submission did not start')).toThrow(
      'did not contain a submission ID',
    );
  });
});
