const {
  AndroidConfig,
  createRunOncePlugin,
  withAndroidManifest,
  withMainActivity,
} = require('expo/config-plugins');

/**
 * Two native changes for foldables and tablets (Phase 2 of the plan in
 * `archive/foldables-and-tablets-2026-12-01/` in the parent folder), first in
 * store build 0.1.11. Their record, the device checks and the known gaps are
 * `experiments/android-large-screen-activity/README.md`. The `density` half
 * ships only with `patches/react-native+0.88.1+001+density-change-text.patch`.
 *
 * 1. `density` joins MainActivity's `configChanges`. A display whose density
 *    changes (a foldable whose two screens differ, a display-size setting)
 *    otherwise recreates the activity, and the app comes back at its first
 *    screen's top: Phase 0 saw Home lose its place on a density change.
 * 2. Phones keep portrait. Since 2026-08-29 (`d8a3aa63a`) the manifest locks no
 *    orientation, as Play's large-screen check asks, so a phone with auto-rotate
 *    on turns the app sideways, where the dock covers the feed and the reel's
 *    rail is cut (Phase 0). The activity asks for portrait while the display's
 *    shorter side is under 600dp, and for no orientation once it is 600dp or
 *    more (a tablet, an unfolded foldable), checked again at every change of
 *    configuration. The display, not the app's window: half of a tablet in split
 *    screen is a narrow window on a large display, and an app fixed to portrait
 *    there is letterboxed into a strip on Android 12L to 15. Android 16 ignores
 *    such a request on displays of 600dp or more for apps that target API 36, so
 *    on those the release is what Android does anyway; on older large screens it
 *    is what lets them turn.
 */

const PLUGIN_NAME = 'withAndroidLargeScreenActivity';
const PLUGIN_VERSION = '1.0.0';
const COMPACT_SCREEN_MAX_DP = 600;
const ON_CREATE_ANCHOR = 'super.onCreate(null)';
const BEGIN_MARK = '// @generated begin large-screen-activity';
const END_MARK = '// @generated end large-screen-activity';

/** Adds `density` to the main activity's `configChanges`, once. */
function addDensityConfigChange(androidManifest) {
  const activity = AndroidConfig.Manifest.getMainActivityOrThrow(androidManifest);
  const changes = String(activity.$['android:configChanges'] ?? '')
    .split('|')
    .map((change) => change.trim())
    .filter(Boolean);
  if (!changes.includes('density')) changes.push('density');
  activity.$['android:configChanges'] = changes.join('|');
  return androidManifest;
}

/** The Kotlin that keeps phones upright. */
function compactPortraitLockMethods() {
  return [
    BEGIN_MARK,
    '  override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {',
    '    super.onConfigurationChanged(newConfig)',
    '    applyCompactPortraitLock()',
    '  }',
    '',
    '  /**',
    `   * Phones keep portrait; a display whose shorter side is ${COMPACT_SCREEN_MAX_DP}dp or more (a tablet, an`,
    '   * unfolded foldable) turns freely, as Android 16 makes it for apps targeting API 36.',
    '   */',
    '  private fun applyCompactPortraitLock() {',
    `    val wanted = if (displayShorterSideDp() < ${COMPACT_SCREEN_MAX_DP}) {`,
    '      android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT',
    '    } else {',
    '      android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED',
    '    }',
    '    if (requestedOrientation != wanted) requestedOrientation = wanted',
    '  }',
    '',
    '  /** The display\'s shorter side in dp, whatever the window: in split screen the window is a part of it. */',
    '  private fun displayShorterSideDp(): Float {',
    '    val bounds = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {',
    '      windowManager.maximumWindowMetrics.bounds',
    '    } else {',
    '      val metrics = android.util.DisplayMetrics()',
    '      @Suppress("DEPRECATION")',
    '      windowManager.defaultDisplay.getRealMetrics(metrics)',
    '      android.graphics.Rect(0, 0, metrics.widthPixels, metrics.heightPixels)',
    '    }',
    '    return minOf(bounds.width(), bounds.height()) / resources.displayMetrics.density',
    '  }',
    `  ${END_MARK}`,
  ].map((line, index) => (index === 0 ? `  ${line}` : line)).join('\n');
}

/**
 * Calls the lock right after `super.onCreate(null)` in the template's
 * `onCreate` and adds the two methods before the class closes, once. Throws when
 * the template no longer has that call, so a new template is read again rather
 * than patched blind.
 */
function addCompactPortraitLock(mainActivity) {
  if (mainActivity.includes(BEGIN_MARK)) return mainActivity;
  if (!mainActivity.includes(ON_CREATE_ANCHOR)) {
    throw new Error(`${PLUGIN_NAME}: MainActivity has no "${ON_CREATE_ANCHOR}" to follow; read the new template.`);
  }
  const called = mainActivity.replace(ON_CREATE_ANCHOR, `${ON_CREATE_ANCHOR}\n    applyCompactPortraitLock()`);
  const classEnd = called.lastIndexOf('}');
  return `${called.slice(0, classEnd).replace(/\s*$/, '')}\n\n${compactPortraitLockMethods()}\n}\n`;
}

function withAndroidLargeScreenActivity(config) {
  config = withAndroidManifest(config, (next) => {
    next.modResults = addDensityConfigChange(next.modResults);
    return next;
  });
  return withMainActivity(config, (next) => {
    if (next.modResults.language !== 'kt') {
      throw new Error(`${PLUGIN_NAME}: expected a Kotlin MainActivity.`);
    }
    next.modResults.contents = addCompactPortraitLock(next.modResults.contents);
    return next;
  });
}

const plugin = createRunOncePlugin(withAndroidLargeScreenActivity, PLUGIN_NAME, PLUGIN_VERSION);

module.exports = plugin;
module.exports.COMPACT_SCREEN_MAX_DP = COMPACT_SCREEN_MAX_DP;
module.exports.addCompactPortraitLock = addCompactPortraitLock;
module.exports.addDensityConfigChange = addDensityConfigChange;
module.exports.withAndroidLargeScreenActivity = withAndroidLargeScreenActivity;
