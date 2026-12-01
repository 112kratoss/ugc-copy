import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const projectRoot = join(__dirname, '..');
const fileName = 'withAndroidLargeScreenActivity.js';
const parkedAt = join('experiments/android-large-screen-activity', fileName);
const shippedAt = join('plugins', fileName);
const shipped = existsSync(join(projectRoot, shippedAt));
const parked = existsSync(join(projectRoot, parkedAt));
const read = (relativePath: string) => readFileSync(join(projectRoot, relativePath), 'utf8');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require(join(projectRoot, shipped ? shippedAt : parkedAt)) as {
  COMPACT_SCREEN_MAX_DP: number;
  addCompactPortraitLock: (source: string) => string;
  addDensityConfigChange: (manifest: unknown) => unknown;
};

/** The main activity Expo SDK 55's template writes, as `expo prebuild` left it in `android/` (2026-09-04). */
const TEMPLATE_MAIN_ACTIVITY = `package com.magicbooklet.mobile
import expo.modules.splashscreen.SplashScreenManager

import android.os.Build
import android.os.Bundle

import com.facebook.react.ReactActivity

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    SplashScreenManager.registerOnActivity(this)
    super.onCreate(null)
  }

  override fun getMainComponentName(): String = "main"
}
`;

function manifestWith(configChanges: string) {
  return {
    manifest: {
      application: [{
        activity: [{
          $: {
            'android:name': '.MainActivity',
            'android:configChanges': configChanges,
          },
          'intent-filter': [{
            action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
            category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
          }],
        }],
      }],
    },
  };
}

function configChangesOf(manifest: unknown) {
  return (manifest as ReturnType<typeof manifestWith>).manifest.application[0].activity[0].$['android:configChanges'];
}

/**
 * Phase 2 of the foldables and tablets plan: MainActivity handles a change of
 * density itself, and asks for portrait only while the screen's shorter side is
 * under 600dp. Kotlin and the manifest move both runtime fingerprints, so until
 * a store build carries it the plugin waits in `experiments/` (see its README).
 */
describe('Android large-screen activity', () => {
  it('lives in one place: parked in experiments/, or in plugins/ and named in app.json', () => {
    expect([shipped, parked].filter(Boolean)).toHaveLength(1);
    const plugins = JSON.stringify(JSON.parse(read('app.json')).expo.plugins);
    expect(plugins.includes('withAndroidLargeScreenActivity')).toBe(shipped);
  });

  it('is still parked only because 0.1.10 is the newest store version', () => {
    // A version past 0.1.10 is the next store build: it carries this, or says why not.
    // The Android 0.1.10 build, still to be cut, should carry it too: graduate it before dispatching that build.
    if (parked) {
      expect(JSON.parse(read('app.json')).expo.version).toBe('0.1.10');
    }
  });

  it('adds density to what the activity handles itself, once, keeping the rest', () => {
    const changes = 'keyboard|keyboardHidden|orientation|screenSize|screenLayout|uiMode|smallestScreenSize';
    const once = configChangesOf(plugin.addDensityConfigChange(manifestWith(changes)));
    expect(once).toBe(`${changes}|density`);
    expect(configChangesOf(plugin.addDensityConfigChange(manifestWith(once)))).toBe(once);
  });

  it('asks for portrait after onCreate and at every change of configuration, below 600dp', () => {
    expect(plugin.COMPACT_SCREEN_MAX_DP).toBe(600);
    const patched = plugin.addCompactPortraitLock(TEMPLATE_MAIN_ACTIVITY);
    expect(patched).toContain('super.onCreate(null)\n    applyCompactPortraitLock()');
    expect(patched).toContain('override fun onConfigurationChanged(newConfig: android.content.res.Configuration)');
    expect(patched).toContain('smallestScreenWidthDp < 600');
    expect(patched).toContain('SCREEN_ORIENTATION_PORTRAIT');
    expect(patched).toContain('SCREEN_ORIENTATION_UNSPECIFIED');
    // Inside the class, which still closes once at the end.
    expect(patched.trimEnd().endsWith('}')).toBe(true);
    expect(patched.indexOf('private fun applyCompactPortraitLock')).toBeGreaterThan(patched.indexOf('getMainComponentName'));
    // Applied twice (a second prebuild over the same tree), it changes nothing more.
    expect(plugin.addCompactPortraitLock(patched)).toBe(patched);
  });

  it('refuses a template that no longer calls super.onCreate(null), rather than patching blind', () => {
    expect(() => plugin.addCompactPortraitLock('class MainActivity : ReactActivity() {\n}\n')).toThrow(/read the new template/);
  });
});
