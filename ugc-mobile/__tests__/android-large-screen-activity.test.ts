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

/**
 * The main activity `expo prebuild` generated in `ugc-mobile/android/` (2026-09-04), whole: the
 * splash block, the delegate and the back handling around the `onCreate` the plugin follows.
 */
const TEMPLATE_MAIN_ACTIVITY = `package com.magicbooklet.mobile
import expo.modules.splashscreen.SplashScreenManager

import android.os.Build
import android.os.Bundle

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

import expo.modules.ReactActivityDelegateWrapper

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Set the theme to AppTheme BEFORE onCreate to support
    // coloring the background, status bar, and navigation bar.
    // This is required for expo-splash-screen.
    // setTheme(R.style.AppTheme);
    // @generated begin expo-splashscreen - expo prebuild (DO NOT MODIFY) sync-f3ff59a738c56c9a6119210cb55f0b613eb8b6af
    SplashScreenManager.registerOnActivity(this)
    // @generated end expo-splashscreen
    super.onCreate(null)
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "main"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate {
    return ReactActivityDelegateWrapper(
          this,
          BuildConfig.IS_NEW_ARCHITECTURE_ENABLED,
          object : DefaultReactActivityDelegate(
              this,
              mainComponentName,
              fabricEnabled
          ){})
  }

  /**
    * Align the back button behavior with Android S
    * where moving root activities to background instead of finishing activities.
    * @see <a href="https://developer.android.com/reference/android/app/Activity#onBackPressed()">onBackPressed</a>
    */
  override fun invokeDefaultOnBackPressed() {
      if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.R) {
          if (!moveTaskToBack(false)) {
              // For non-root activities, use the default implementation to finish them.
              super.invokeDefaultOnBackPressed()
          }
          return
      }

      // Use the default back button implementation on Android S
      // because it's doing more than [Activity.moveTaskToBack] in fact.
      super.invokeDefaultOnBackPressed()
  }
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
    // An Android-only build at 0.1.10 cannot be seen from here, and graduating for it would move
    // the iOS runtime too (the README's "When to apply"): that choice is the owner's.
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
    // The display's shorter side, not the window's: half of a tablet in split screen is a narrow window.
    expect(patched).toContain('displayShorterSideDp() < 600');
    expect(patched).toContain('windowManager.maximumWindowMetrics.bounds');
    expect(patched).toContain('getRealMetrics(metrics)');
    expect(patched).not.toContain('smallestScreenWidthDp');
    // The template's own parts are all still there.
    for (const kept of ['SplashScreenManager.registerOnActivity(this)', 'createReactActivityDelegate', 'invokeDefaultOnBackPressed']) {
      expect(patched).toContain(kept);
    }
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
