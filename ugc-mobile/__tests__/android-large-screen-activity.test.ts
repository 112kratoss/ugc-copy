import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const projectRoot = join(__dirname, '..');
const fileName = 'withAndroidLargeScreenActivity.js';
const parkedAt = join('experiments/android-large-screen-activity', fileName);
const shippedAt = join('plugins', fileName);
const shipped = existsSync(join(projectRoot, shippedAt));
const parked = existsSync(join(projectRoot, parkedAt));
const read = (relativePath: string) => readFileSync(join(projectRoot, relativePath), 'utf8');

const textPatchFile = 'react-native+0.83.10+001+density-change-text.patch';
const textPatchParkedAt = join('experiments/android-large-screen-activity/patches', textPatchFile);
const textPatchShippedAt = join('patches', textPatchFile);
const textPatchShipped = existsSync(join(projectRoot, textPatchShippedAt));
const textPatchParked = existsSync(join(projectRoot, textPatchParkedAt));
const shippedReactNativePatch = 'patches/react-native+0.83.10.patch';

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

/** The files a patch changes, by their path inside `node_modules/react-native/`. */
function filesOf(patch: string) {
  return [...patch.matchAll(/^diff --git a\/node_modules\/react-native\/(\S+) /gm)].map((match) => match[1]);
}

/** The lines a patch adds to, or removes from, one file, without their marks. */
function linesOf(patch: string, file: string, mark: '+' | '-') {
  const section = patch.split(/^diff --git /m).find((part) => part.startsWith(`a/node_modules/react-native/${file} `));
  expect(section, file).toBeDefined();
  return (section ?? '')
    .split('\n')
    .filter((line) => line.startsWith(mark) && !line.startsWith(mark.repeat(3)))
    .map((line) => line.slice(1));
}

const textLayout = 'ReactCommon/react/renderer/textlayoutmanager';
const paragraph = 'ReactCommon/react/renderer/components/text/ParagraphShadowNode.cpp';
const mounting = 'ReactAndroid/src/main/jni/react/fabric/FabricMountingManager.cpp';

/**
 * With `density` in `configChanges`, React Native keeps running through a
 * change of density, and 0.83 draws some text at the old one. A paragraph's
 * state, which carries the text to the view with its sizes in pixels, is
 * renewed only when the text or its measured size changes; a label whose box
 * is the same in points keeps the old pixels. On the Pixel 9a, after unfolding,
 * folding and then a tablet at 320dpi, the dock's labels were drawn at 29px
 * instead of 22px, cut to "Ho…". And the text measure cache, keyed without the
 * density, handed out sizes measured at the old one ("Crea…" going back to 420dpi).
 *
 * The patch backports both upstream fixes: react/react-native#57084 (the caches
 * keyed by density, 0.87) and #59049 (the state and the view's padding renewed
 * when the density changes, behind `fixTextLayoutOnPixelDensityChange`, off by
 * default in 0.89), here unconditional. It is C++ that Android compiles from
 * source; iOS links React Native prebuilt and compiles none of it. It ships
 * with the plugin above, never apart: see the plugin's README.
 */
describe('Text after a change of density (React Native patch)', () => {
  const patch = read(textPatchShipped ? textPatchShippedAt : textPatchParkedAt);
  const sequenceNumber = (name: string) => Number(/^react-native\+0\.83\.10\+(\d+)\+/.exec(name)?.[1] ?? 0);

  it('lives in one place, and graduates with the plugin', () => {
    expect([textPatchShipped, textPatchParked].filter(Boolean)).toHaveLength(1);
    // The plugin without the patch draws stale text after a change of density;
    // the patch without the plugin moves both fingerprints for nothing.
    expect(textPatchShipped).toBe(shipped);
  });

  it('is cut for the installed React Native, and applied after the shipped patch', () => {
    // patch-package matches a patch by the version in its name. At 0.89 or later,
    // drop it and turn on `fixTextLayoutOnPixelDensityChange` (0.87 has the caches' half).
    expect(JSON.parse(read('package.json')).dependencies['react-native']).toBe('0.83.10');
    expect(JSON.parse(read('package-lock.json')).packages['node_modules/react-native'].version).toBe('0.83.10');
    expect(JSON.parse(read('package.json')).scripts.postinstall).toBe('patch-package');

    // A package's patches apply in the order of their numbers, the unnumbered
    // one first. They share no file, so each applies to the file npm installed.
    expect(existsSync(join(projectRoot, shippedReactNativePatch))).toBe(true);
    expect(filesOf(read(shippedReactNativePatch)).filter((file) => filesOf(patch).includes(file))).toEqual([]);
    const otherNumbers = [
      ...readdirSync(join(projectRoot, 'patches')),
      ...readdirSync(join(projectRoot, 'experiments')).flatMap((experiment) => {
        const folder = join(projectRoot, 'experiments', experiment, 'patches');
        return existsSync(folder) ? readdirSync(folder) : [];
      }),
    ]
      .filter((name) => name.startsWith('react-native+0.83.10') && name !== textPatchFile)
      .map(sequenceNumber);
    expect(sequenceNumber(textPatchFile)).toBe(1);
    expect(otherNumbers).not.toContain(1);
  });

  it('changes the text caches, the paragraph state and the mounting manager, nothing else', () => {
    expect(filesOf(patch).sort()).toEqual([
      mounting,
      paragraph,
      `${textLayout}/TextLayoutManagerExtended.h`,
      `${textLayout}/TextMeasureCache.h`,
      `${textLayout}/platform/android/react/renderer/textlayoutmanager/TextLayoutManager.cpp`,
    ]);
  });

  it('keys both text caches by density (#57084)', () => {
    const cache = linesOf(patch, `${textLayout}/TextMeasureCache.h`, '+').map((line) => line.trim());
    expect(cache.filter((line) => line === 'Float pointScaleFactor{};')).toHaveLength(2);
    expect(cache.filter((line) => line.includes('floatEquality(lhs.pointScaleFactor, rhs.pointScaleFactor)'))).toHaveLength(2);
    expect(cache.filter((line) => line === 'key.pointScaleFactor);')).toHaveLength(2);
    // Android fills it in for the measure cache and the prepared-layout cache.
    const android = linesOf(patch, `${textLayout}/platform/android/react/renderer/textlayoutmanager/TextLayoutManager.cpp`, '+');
    expect(android.filter((line) => line.trim() === '.pointScaleFactor = layoutContext.pointScaleFactor},')).toHaveLength(2);
  });

  it("renews a paragraph's state when only the density changed, without a prepared layout too (#59049)", () => {
    expect(linesOf(patch, `${textLayout}/TextLayoutManagerExtended.h`, '+').map((line) => line.trim())).toEqual(['Float pointScaleFactor{1.0};']);
    const added = linesOf(patch, paragraph, '+').map((line) => line.trim());
    expect(added).toContain('state.measuredLayout.pointScaleFactor != layout.pointScaleFactor;');
    expect(added).toContain('if (!pointScaleFactorChanged &&');
    expect(added).toContain('.pointScaleFactor = layoutContext.pointScaleFactor,');
    // Prepared layouts are off by default in 0.83: this is the path the app takes.
    expect(added).toContain('unpreparedLayout.pointScaleFactor = layoutContext.pointScaleFactor;');
    expect(added).toContain('updateStateIfNeeded<ParagraphState>(content, unpreparedLayout);');
    expect(linesOf(patch, paragraph, '-').map((line) => line.trim())).toEqual(['if (state.measuredLayout.measurement.size == layout.measurement.size &&', 'updateStateIfNeeded(content);']);
  });

  it("sends a view's padding and overflow inset again when only the density changed (#59049)", () => {
    const added = linesOf(patch, mounting, '+').map((line) => line.trim());
    expect(added).toContain('bool pointScaleChanged =');
    expect(added).toContain('oldChildShadowView.layoutMetrics.pointScaleFactor !=');
    expect(added.filter((line) => line === '(pointScaleChanged &&')).toHaveLength(2);
    expect(added).toContain('newChildShadowView.layoutMetrics.contentInsets !=');
    expect(added).toContain('newChildShadowView.layoutMetrics.overflowInset !=');
  });

  it('takes effect because Android compiles React Native from source', () => {
    expect(read('plugins/withAndroidReleaseSafety.js')).toContain("includeBuild('../node_modules/react-native')");
  });
});
