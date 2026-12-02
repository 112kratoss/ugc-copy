import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const projectRoot = join(__dirname, '..');
const read = (relativePath: string) => readFileSync(join(projectRoot, relativePath), 'utf8');
const app = JSON.parse(read('app.json')).expo as { version: string; plugins: unknown[] };

const fileName = 'withAndroidLargeScreenActivity.js';
const experimentFolder = 'experiments/android-large-screen-activity';
const shippedAt = join('plugins', fileName);
const shipped = existsSync(join(projectRoot, shippedAt));
const namedInAppJson = JSON.stringify(app.plugins).includes('./plugins/withAndroidLargeScreenActivity');

/** The first store version to carry it: 0.1.10 was built without it (Android build 82, iOS runtime `b15a04bb`). */
const FIRST_STORE_VERSION = '0.1.11';

/** The React Native it ships with, the one the text patch is cut for. */
const REACT_NATIVE_VERSION = '0.88.1';
const textPatchFile = `react-native+${REACT_NATIVE_VERSION}+001+density-change-text.patch`;
const textPatchShippedAt = join('patches', textPatchFile);
const textPatchShipped = existsSync(join(projectRoot, textPatchShippedAt));
const shippedReactNativePatch = `patches/react-native+${REACT_NATIVE_VERSION}.patch`;

// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require(join(projectRoot, shippedAt)) as {
  COMPACT_SCREEN_MAX_DP: number;
  addCompactPortraitLock: (source: string) => string;
  addDensityConfigChange: (manifest: unknown) => unknown;
};

function versionAtLeast(version: string, minimum: string) {
  const current = version.split('.').map(Number);
  const floor = minimum.split('.').map(Number);
  for (let index = 0; index < Math.max(current.length, floor.length); index += 1) {
    if ((current[index] ?? 0) !== (floor[index] ?? 0)) return (current[index] ?? 0) > (floor[index] ?? 0);
  }
  return true;
}

/**
 * The main activity `expo prebuild` generates, whole: the splash block, the
 * delegate and the back handling around the `onCreate` the plugin follows.
 * Expo SDK 58's template (prebuilt 2026-12-02) is the same, byte for byte, as
 * SDK 55's that this was first read from (`ugc-mobile/android/`, 2026-09-04).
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

/** What SDK 58's template has MainActivity handle itself; `assetsPaths` is new since SDK 55. */
const TEMPLATE_CONFIG_CHANGES = 'keyboard|keyboardHidden|orientation|screenSize|screenLayout|uiMode|smallestScreenSize|assetsPaths';

function manifestWith(configChanges: string) {
  return {
    manifest: {
      application: [{
        activity: [{
          $: {
            'android:name': '.MainActivity',
            'android:configChanges': configChanges,
          } as Record<string, string>,
          'intent-filter': [{
            action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
            category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
          }],
        }],
      }],
    },
  };
}

function mainActivityOf(manifest: unknown) {
  return (manifest as ReturnType<typeof manifestWith>).manifest.application[0].activity[0].$;
}

/**
 * Phase 2 of the foldables and tablets plan: MainActivity handles a change of
 * density itself, and asks for portrait only while the screen's shorter side is
 * under 600dp. Parked in `experiments/` until a store build could carry it, and
 * graduated on the Expo SDK 58 branch (2026-12-03) for 0.1.11, the next store
 * build of both platforms (the owner's D4). Its record, device checks and known
 * gaps stay in the experiment's README.
 */
describe('Android large-screen activity', () => {
  it('ships from plugins/, named in app.json, with only its record left in experiments/', () => {
    // A plugin file that app.json does not name would ship nothing, and a name
    // without its file fails prebuild: one place, both or neither.
    expect(namedInAppJson).toBe(shipped);
    if (shipped) {
      expect(readdirSync(join(projectRoot, experimentFolder)).filter((name) => !name.startsWith('.'))).toEqual(['README.md']);
    }
  });

  it(`is in every store build from ${FIRST_STORE_VERSION}`, () => {
    // app.json says 0.1.10, the version in users' hands, until the bump to
    // 0.1.11 in the commit that ships (the plan's Track D); from then on, a
    // build without the lock and `density` is a decision to take back, not an
    // accident of a merge that kept main's app.json.
    if (versionAtLeast(app.version, FIRST_STORE_VERSION)) {
      expect(shipped).toBe(true);
      expect(namedInAppJson).toBe(true);
    }
  });

  it('adds density to what the activity handles itself, once, keeping the rest', () => {
    const once = mainActivityOf(plugin.addDensityConfigChange(manifestWith(TEMPLATE_CONFIG_CHANGES)))['android:configChanges'];
    expect(once).toBe(`${TEMPLATE_CONFIG_CHANGES}|density`);
    expect(mainActivityOf(plugin.addDensityConfigChange(manifestWith(once)))['android:configChanges']).toBe(once);
  });

  it('locks no orientation in the manifest, so Play\'s large-screen check stays clear', () => {
    // The lock is asked for at run time, by the display's size; the manifest
    // stays as `d8a3aa63a` left it (android-config.test.ts holds `orientation`).
    const activity = mainActivityOf(plugin.addDensityConfigChange(manifestWith(TEMPLATE_CONFIG_CHANGES)));
    expect(activity['android:screenOrientation']).toBeUndefined();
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
 * change of density, and draws some text at the old one. A paragraph's state,
 * which carries the text to the view with its sizes in pixels, is renewed only
 * when the text or its measured size changes; a label whose box is the same in
 * points keeps the old pixels. On the Pixel 9a (React Native 0.83), after
 * unfolding, folding and then a tablet at 320dpi, the dock's labels were drawn
 * at 29px instead of 22px, cut to "Ho…". And the text measure cache, keyed
 * without the density, handed out sizes measured at the old one ("Crea…" going
 * back to 420dpi).
 *
 * Two upstream fixes cover it. react/react-native#57084 keys the caches by
 * density and is in React Native since 0.87, so 0.88 needs nothing for it.
 * #59049 renews the state and the view's padding when the density changes; it
 * is first in 0.89, behind `fixTextLayoutOnPixelDensityChange` (off by default),
 * and the patch carries its three source hunks unconditionally. It is C++ that
 * Android compiles from source; iOS links React Native prebuilt and compiles
 * none of it. It ships with the plugin above, never apart: see the
 * experiment's README.
 */
describe('Text after a change of density (React Native patch)', () => {
  const patch = textPatchShipped ? read(textPatchShippedAt) : '';
  const sequenceNumber = (name: string) => Number(new RegExp(`^react-native\\+${REACT_NATIVE_VERSION.replace(/\./g, '\\.')}\\+(\\d+)\\+`).exec(name)?.[1] ?? 0);

  it('ships from patches/, with the plugin', () => {
    // The plugin without the patch draws stale text after a change of density;
    // the patch without the plugin moves both fingerprints for nothing.
    expect(textPatchShipped).toBe(shipped);
    expect(existsSync(join(projectRoot, experimentFolder, 'patches'))).toBe(false);
  });

  it('is cut for the installed React Native, and applied after the shipped patch', () => {
    // patch-package matches a patch by the version in its name. At 0.89 or
    // later, drop it and turn on `fixTextLayoutOnPixelDensityChange` until
    // React Native turns it on by default.
    expect(JSON.parse(read('package.json')).dependencies['react-native']).toBe(REACT_NATIVE_VERSION);
    expect(JSON.parse(read('package-lock.json')).packages['node_modules/react-native'].version).toBe(REACT_NATIVE_VERSION);
    expect(JSON.parse(read('package.json')).scripts.postinstall).toBe('patch-package');

    // A package's patches apply in the order of their numbers, the unnumbered
    // one first. They share no file, so each applies to the file npm installed.
    expect(existsSync(join(projectRoot, shippedReactNativePatch))).toBe(true);
    expect(filesOf(read(shippedReactNativePatch)).filter((file) => filesOf(patch).includes(file))).toEqual([]);
    const otherNumbers = readdirSync(join(projectRoot, 'patches'))
      .filter((name) => name.startsWith(`react-native+${REACT_NATIVE_VERSION}+`) && name !== textPatchFile)
      .map(sequenceNumber);
    expect(sequenceNumber(textPatchFile)).toBe(1);
    expect(otherNumbers).not.toContain(1);
  });

  it('changes the paragraph state and the mounting manager, nothing else', () => {
    expect(filesOf(patch).sort()).toEqual([
      mounting,
      paragraph,
      `${textLayout}/TextLayoutManagerExtended.h`,
    ]);
  });

  it('leaves the text caches to React Native, which keys them by density since 0.87 (#57084)', () => {
    const cache = read(`node_modules/react-native/${textLayout}/TextMeasureCache.h`).split('\n').map((line) => line.trim());
    // The measure cache and the prepared-layout cache; the line cache is left
    // out upstream too (the README's known gap 2).
    expect(cache.filter((line) => line === 'Float pointScaleFactor{};')).toHaveLength(2);
    expect(cache.filter((line) => line.includes('floatEquality(lhs.pointScaleFactor, rhs.pointScaleFactor)'))).toHaveLength(2);
    expect(cache.filter((line) => line === 'key.pointScaleFactor);')).toHaveLength(2);
    const android = read(`node_modules/react-native/${textLayout}/platform/android/react/renderer/textlayoutmanager/TextLayoutManager.cpp`)
      .split('\n')
      .map((line) => line.trim());
    expect(android.filter((line) => line === '.pointScaleFactor = layoutContext.pointScaleFactor},')).toHaveLength(2);
  });

  it("renews a paragraph's state when only the density changed, without a prepared layout too (#59049)", () => {
    expect(linesOf(patch, `${textLayout}/TextLayoutManagerExtended.h`, '+').map((line) => line.trim())).toEqual(['Float pointScaleFactor{1.0};']);
    const added = linesOf(patch, paragraph, '+').map((line) => line.trim());
    expect(added).toContain('state.measuredLayout.pointScaleFactor != layout.pointScaleFactor;');
    expect(added).toContain('if (!pointScaleFactorChanged &&');
    expect(added).toContain('.pointScaleFactor = layoutContext.pointScaleFactor,');
    // Prepared layouts are off by default in 0.88: this is the path the app takes.
    expect(added).toContain('MeasuredPreparedTextLayout unpreparedLayout;');
    expect(added).toContain('unpreparedLayout.pointScaleFactor = layoutContext.pointScaleFactor;');
    expect(added).toContain('updateStateIfNeeded<ParagraphState>(content, unpreparedLayout);');
    expect(linesOf(patch, paragraph, '-').map((line) => line.trim())).toEqual(['if (state.measuredLayout.measurement.size == layout.measurement.size &&', 'updateStateIfNeeded(content);']);
    // Upstream's flag is not in this React Native: the patch is the switch.
    expect(added.join('\n')).not.toContain('fixTextLayoutOnPixelDensityChange');
  });

  it("sends a view's padding and overflow inset again when only the density changed, on an update (#59049)", () => {
    const added = linesOf(patch, mounting, '+').map((line) => line.trim());
    // Once, in the update's branch: an insert sends both whenever they are not zero.
    expect(added.filter((line) => line === 'bool pointScaleChanged =')).toHaveLength(1);
    expect(added).toContain('oldChildShadowView.layoutMetrics.pointScaleFactor !=');
    expect(added.filter((line) => line === '(pointScaleChanged &&')).toHaveLength(2);
    expect(added).toContain('newChildShadowView.layoutMetrics.contentInsets !=');
    expect(added).toContain('newChildShadowView.layoutMetrics.overflowInset !=');
  });

  it('takes effect because Android compiles React Native from source', () => {
    expect(read('plugins/withAndroidReleaseSafety.js')).toContain("includeBuild('../node_modules/react-native')");
  });
});
