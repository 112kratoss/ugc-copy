# Android large-screen activity

Status: **written and unit-tested (2026-12-02). Not yet built into a dev client or run on a device. Waiting for the next Android store build.** This is Phase 2 of the foldables and tablets plan (`archive/foldables-and-tablets-2026-12-01/` in the parent folder). The owner gave full permission for the plan on 2026-12-02.

The plugin sits here, outside `plugins/` and outside `app.json`'s plugin list, so no build uses it yet. In place, it would move the Android runtime fingerprint, and the config change would move the iOS one too. JavaScript-only updates would then stop reaching the binaries already out.

## What it changes

`withAndroidLargeScreenActivity.js`, a config plugin, makes two changes to the generated Android project.

1. **`density` in MainActivity's `configChanges`.**
   - Without it, a change of density recreates the activity, and the app comes back at the top of its first screen.
   - Phase 0 saw Home lose its place this way on the Pixel_9a with `wm density 320`.
   - Some foldables change density between their two screens. A display-size setting does too.
2. **Phones keep portrait.**
   - Since 2026-08-29 (`d8a3aa63a`, "resolve Play quality warnings") the manifest locks no orientation, as Play's large-screen check asks. So a phone with auto-rotate on turns the app sideways. There, Home's dock covers the feed and the reel's rail is cut off at both ends (Phase 0, `phase0/android-01`–`03`).
   - The activity asks for portrait while `smallestScreenWidthDp` is under 600, and for no orientation at 600 or more. It checks again in `onConfigurationChanged`, so folding or unfolding a foldable re-decides.
   - Android 16 ignores such requests on screens of 600dp or more for apps targeting API 36 (this app does), so on those screens Android already lets the app turn. On older large screens (a foldable on Android 14 or 15), releasing the lock is what lets them turn.
   - The manifest stays without a lock, so Play's large-screen check stays clear.
   - In split screen Android ignores orientation requests, so a narrow half of a tablet is not forced upright.

iOS needs neither change. `app.json` locks iPhones to portrait (`UISupportedInterfaceOrientations`). iPad is the separate experiment in `../ios-ipad-native/`.

## How to apply (at the store build)

1. `git mv` this plugin to `ugc-mobile/plugins/withAndroidLargeScreenActivity.js`.
2. Add `"./plugins/withAndroidLargeScreenActivity"` to `app.json`'s `plugins`.
3. Move this README's status line to the top as "Graduated on …" (the other experiments show the form).
4. `__tests__/android-large-screen-activity.test.ts` follows the plugin to either place.

## How to check before shipping

Build a dev client with the plugin applied: prebuild with the dev-client flag, then `assembleDebug` for arm64 (the `android-device` skill and the memory notes have the recipe). Then on the Pixel_9a:

- **Phone, 411dp:** with auto-rotate on, `adb emu rotate` leaves the app upright.
- **Tablet:** `wm size 1600x2560` plus `wm density 320`.
  - The app is no longer recreated by the density change: Explore keeps its scroll position.
  - `adb emu rotate` turns it to landscape.
- **Unfolded and folded back:** `wm size 1840x2208`, then `wm size reset`. Unfolded turns freely; folded back is upright again.
- **Tiles after the density change:** check that tiles are drawn at the new density, and that React Native's `PixelRatio` and `Dimensions` follow the change. React Native gets `onConfigurationChanged`; confirm it on the device, and that pictures are not blurred or mis-sized.

## How to reverse

Take the plugin out of `app.json`'s plugins (or never add it). Nothing else in the project depends on it.
