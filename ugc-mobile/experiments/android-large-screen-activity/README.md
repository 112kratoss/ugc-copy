> **Graduated on 2026-12-03** on `mobile/expo-sdk-58` (Track C3 of `archive/foldables-and-tablets-2026-12-01/production-plan-2026-12-02.md` in the parent folder), for store build 0.1.11 on both platforms. The plugin is `plugins/withAndroidLargeScreenActivity.js`, named in `app.json`; the text patch is `patches/react-native+0.88.1+001+density-change-text.patch`, applied by `postinstall` after `react-native+0.88.1.patch`. The copies that lived here are gone, so "Apply and reverse" and "How to apply" below are history, and "How to check before shipping" is C4's list.
>
> - **The patch was re-cut for React Native 0.88.1.** #57084 (both text caches keyed by density) is in React Native since 0.87, so `TextMeasureCache.h` and Android's `TextLayoutManager.cpp` are no longer patched. What remains is #59049's three source hunks (`ParagraphShadowNode.cpp`, `TextLayoutManagerExtended.h`, `FabricMountingManager.cpp`), the same as upstream's with `fixTextLayoutOnPixelDensityChange` taken as on. 0.88.1 has no such flag.
> - **The plugin needed no change.** SDK 58's prebuilt `MainActivity.kt` is byte for byte SDK 55's; its manifest's `configChanges` gained `assetsPaths`, which the plugin keeps.
> - **Compiled and run in C4 (2026-12-03), for arm64 only.** C4's dev client at `bfcac5209` was the re-cut's first compile, and its release build at `af8aa27bf` launches clean, the lock holding folded and letting go unfolded (`archive/foldables-and-tablets-2026-12-01/c4-sdk58/` in the parent folder). `armeabi-v7a` compiles first in the store build. iOS still links React Native prebuilt in SDK 58 (`RCT_USE_PREBUILT_RNCORE` defaults to 1 in the generated Podfile).

# Android large-screen activity

Status (before graduating): **built into a dev client and checked on the Pixel_9a emulator (Android 16) on 2026-12-02. The portrait lock passed. `density` drew some text at the old density, a React Native bug. The patch in `patches/` here fixed the cases that check found, and leaves two known gaps (below). What ran on the emulator, the same day, was the patch's changes behind an on/off switch. The exact patch was only applied and syntax-checked by the compiler, for arm64: no app was built from it, and nothing was compiled for `armeabi-v7a`, which the store build also makes. Waiting for the next Android store build, and `density` ships only together with that patch.** This is Phase 2 of the foldables and tablets plan (`archive/foldables-and-tablets-2026-12-01/` in the parent folder). The owner gave full permission for the plan on 2026-12-02.

The plugin sits here, outside `plugins/` and outside `app.json`'s plugin list, so no build uses it yet. Its React Native patch sits in `patches/` here, outside the app's `patches/`, so `postinstall` does not apply it. In place, either would move the Android runtime fingerprint, and both would move the iOS one too. JavaScript-only updates would then stop reaching the binaries already out.

## What it changes

`withAndroidLargeScreenActivity.js`, a config plugin, makes two changes to the generated Android project.

1. **`density` in MainActivity's `configChanges`.**
   - Without it, a change of density recreates the activity, and the app comes back at the top of its first screen.
   - Phase 0 saw Home lose its place this way on the Pixel_9a with `wm density 320`.
   - Some foldables change density between their two screens. A display-size setting does too.
   - On its own it leaves some text drawn at the old density, because React Native 0.83 keeps running through the change. Ship it only with the patch below. Even with the patch, text fields and line measurements may keep the old density for a while (its known gaps).
2. **Phones keep portrait.**
   - Since 2026-08-29 (`d8a3aa63a`, "resolve Play quality warnings") the manifest locks no orientation, as Play's large-screen check asks. So a phone with auto-rotate on turns the app sideways. There, Home's dock covers the feed and the reel's rail is cut off at both ends (Phase 0, `phase0/android-01`–`03`).
   - The activity asks for portrait while the **display's** shorter side is under 600dp, and for no orientation at 600dp or more.
     - It measures with `windowManager.maximumWindowMetrics` from Android 11, and the display's real metrics before that.
     - It measures the display, not the window. Half of a tablet in split screen is a narrow window on a large display, and on Android 12L to 15 an app fixed to portrait there is letterboxed into a strip (the first review caught this).
     - It checks again in `onConfigurationChanged`, so folding or unfolding a foldable re-decides: the outer screen is a phone and the inner one is not.
   - Android 16 ignores such requests on displays of 600dp or more for apps targeting API 36 (this app does), so on those displays Android already lets the app turn. On older large screens (a foldable on Android 14 or 15), releasing the lock is what lets them turn.
   - The manifest stays without a lock, so Play's large-screen check stays clear.

iOS needs neither change. `app.json` locks iPhones to portrait (`UISupportedInterfaceOrientations`). iPad is the separate experiment in `../ios-ipad-native/`.

## The React Native patch: text after a change of density

`patches/react-native+0.83.10+001+density-change-text.patch` is what lets `density` ship.

### What goes wrong without it

With `density` handled in place, React Native lays the screen out again at the new density. Text whose box is the same in points stays at the old density.

- **The trigger.** Phone at 420dpi → unfold (`wm size 1840x2208`) → fold back (`wm size reset`) → tablet (`wm size 1600x2560`) → `wm density 320` → turn.
- **What it shows.** The dock's labels are drawn about 31% too large (11sp drawn at 29px instead of 22px) and cut to "Ho…", "Expl…", "Cre…".
- **Why the dock.** On a tablet the dock has a fixed width, so its labels' boxes are the same in points at both densities.
  - Text whose layout in points changes gets a new state anyway.
  - So at phone size, where the dock follows the window, one change of density drew correctly (the device check's control).
- **Going back to 420dpi** cuts "Create" to "Crea…". Its box was measured at 320dpi and served again from a cache.

The cause, confirmed with native logs on the emulator:

1. **The paragraph's state.** On Android a paragraph's state carries its text to the view, with font sizes already in pixels. React Native renews it only when the text or its measured size changes.
   - After a change of density alone, both compare equal in points, so the view keeps the old pixels.
   - The log showed it: the layout ran at `pointScaleFactor` 2.0, but the paragraph's text still compared equal, so no new state.
2. **The text caches.** The text measure cache and the prepared-layout cache are keyed by the text and its constraints in points, not by density. A size measured at the old density is reused.

### What the patch changes

It backports two upstream fixes to 0.83.10. Five files, C++ only:

- **[react/react-native#57084](https://github.com/react/react-native/pull/57084)** (`d53c7b52a6d2`, first released in 0.87.0): both text caches are keyed by density as well (`TextMeasureCache.h`, and Android's `TextLayoutManager.cpp` fills the key in).
- **[react/react-native#59049](https://github.com/react/react-native/pull/59049)** (`d026c0fa9a53`, first in 0.89.0-rc.0, off by default there behind `fixTextLayoutOnPixelDensityChange`):
  - a paragraph's state records the density it was built at, and is renewed when that changes (`ParagraphShadowNode.cpp`, `TextLayoutManagerExtended.h`). This includes the path the app takes, without prepared layouts.
  - a view's padding and overflow inset, which reach it in pixels, are sent again (`FabricMountingManager.cpp`).

  Here the change is unconditional, which is what that flag on does.

### Known gaps: what it does not cover

Both were read from the 0.83.10 source, and neither was checked on a device. Upstream has fixed neither (React Native `main`, read on 2026-12-02), so dropping the patch later closes neither.

1. **Text fields (`TextInput`).**
   - A text field's state is renewed only when its text changes (`AndroidTextInputShadowNode::updateStateIfNeeded`).
   - Once a field has text, its box is measured from a Java copy of that text (`measureCachedSpannableById`). The copy's font size was turned into pixels when the text last changed (`ReactEditText.updateCachedSpannable`).
   - So after a change of density, a field is likely measured at the old density until its text changes again. A field that grows with its text, like a creator's prompt box, could come out too tall going down, or cut its last line going up.
   - The field's own font size is applied again on a change of configuration (`ReactEditText.onConfigurationChanged`, behind `enableFontScaleChangesUpdatingLayout`, on by default in 0.83). So the typed text itself should be drawn at the new size.
2. **Line measurements.**
   - The cache behind `measureLines` is not keyed by density; #57084 left it so. Its key is `LineMeasureCacheKey` in `TextMeasureCache.h`: the text, its paragraph attributes and its size in points.
   - Two things read it:
     - `onTextLayout`;
     - a row with `alignItems: 'baseline'`, which takes each text's baseline from its measured lines (`ParagraphShadowNode::baseline`).
   - After a change of density, a paragraph whose text and size in points are unchanged gets the old density's lines. `onTextLayout` then sends nothing, because it skips lines equal to the last ones it sent (`ParagraphEventEmitter::onTextLayout`).
   - In this app it reaches two places:
     - The creator screen's prompt. Its mention menu finds the caret's line from a hidden copy's lines (`PromptMentionMenu` in `components/media-creation-screen.tsx`, and `lib/prompt-mention-placement.ts`).
     - The profile's stats row (`components/profile-dashboard.tsx`).
   - In points, the old lines differ from the new mostly by rounding, so the likely effect is a pixel or so.

### How it was checked (2026-12-02)

The test was on the Pixel_9a emulator, Android 16, with a debug dev client of main `57940bd33` that had the plugin wired in.
- **The build.** It carried the patch's changes, each behind a runtime switch (a system property), so one binary ran both ways. Evidence is in `archive/foldables-and-tablets-2026-12-01/phase2-android/density-text-2026-12-02/` in the parent folder.
- **420 → 320 with the history above.**
  - Switch off: the dock's labels at 29px, all five cut.
  - Switch on: 22px, none cut, and the same pid throughout.
- **320 → 420 from a cold start at 320.**
  - Switch off: "Create" given a box 2px narrow and cut.
  - Switch on: whole.
- **Phone, a cold start at 420, off and on.** The same 35 short labels at the same pixel sizes, boxes and ellipsizing, and pixel-identical header, dock and feed.
- **The exact patch.** It applies, re-applies and reverses with patch-package, alone and beside the shipped patch. Its three changed sources pass the compiler's checks for arm64 (`-fsyntax-only` with the build's own flags, `-Werror` included), with no warnings.
  - That is not a build. No app was built from the exact patch: the second full build ran out of disk.
  - Nothing was compiled for `armeabi-v7a`, which the store build also makes (`eas.json`'s `production` profile builds `armeabi-v7a,arm64-v8a`).
- **Parked here,** it moves neither runtime fingerprint: both platforms' hashes are the same with and without the file.

### Effect on phones, iOS and the fingerprints

- **Phones.** A phone's density changes while the app runs when someone changes Display size (Settings → Display). Today that recreates the activity. With `density` shipped, it happens in place on every phone, so the patch and its gaps matter there as much as on a tablet.
  - At a fixed density neither fix has anything to do. The emulator check found a phone at 420dpi the same with and without them.
  - A change of density at phone size was not checked with the patch.
    - Without it, the device check's control drew the dock right after one, because at phone size the dock's labels change size in points.
    - Text whose box stays the same in points would keep the old pixels on a phone too.
  - One small difference: without prepared layouts the state is also renewed when only the paragraph's attributes change (number of lines, ellipsizing), not only its text. Upstream ships this with the flag on.
- **iOS.** iOS links React Native prebuilt (`RCT_USE_PREBUILT_RNCORE`) and compiles none of these files.
  - Pods compile against the changed headers. The one that includes them, gesture-handler, only checks whether a node is a paragraph and reads none of the changed structs.
  - Any file in `patches/` still moves the iOS fingerprint.
- **Android.** Android compiles React Native from source (`plugins/withAndroidReleaseSafety.js`), which is what makes a C++ patch take effect.

### When to drop it

- At React Native 0.87 the caches' half is upstream; the 0.88.1 patch carries only #59049's half.
- At 0.89 or later, drop the patch and turn on `fixTextLayoutOnPixelDensityChange` until it is on by default.
- The guard test pins 0.88.1, so a React Native bump fails it until this is decided.
- Dropping it closes neither known gap: both are still open upstream.

### Apply and reverse (for a test build)

After `npm ci` (whose `postinstall` applies the shipped patches):

```sh
./node_modules/.bin/patch-package --patch-dir experiments/android-large-screen-activity/patches
```

- **Reverse** with `--reverse`. `--reverse` ignores `--dry-run` and really reverses, so check what is applied with `grep -c pointScaleFactorChanged node_modules/react-native/ReactCommon/react/renderer/components/text/ParagraphShadowNode.cpp` (2 when applied, 0 when not).
- **Before publishing an update from the same tree,** reverse it first.
- **What it leaves behind:** applied on its own like this, it writes no `node_modules/react-native/.patch-package.json`.
- **Once both are in `patches/`,** `postinstall` applies the unnumbered `react-native+0.83.10.patch` first and this one second. They share no file.

## When to apply: it moves both fingerprints

`@expo/fingerprint` hashes the whole app config, and every plugin file it loads, into **both** platforms' runtime fingerprints. So adding this plugin to `app.json` moves the iOS runtime as well as Android's.

Graduated for an Android-only build, it would stop updates published from main from reaching the iOS build in users' hands (`ota-targets.json`; 0.1.10, runtime `b15a04bb`, when this was written) until the next iOS store build. The only way round that is publishing iOS updates from an older ref. It graduated for both platforms instead (#1039), and iOS 0.1.11 (66, `e5ef2b54`) has carried it since 2026-12-08.

The Android 0.1.10 build (82, runtime `bc8a8f2a`, on Play production since 2026-12-02) was cut without it, so it stayed parked and graduated at the next release of both platforms (with `../ios-ipad-native/`), which keeps to the owner's rule that one store build carries all native changes. Android 0.1.11 (84, runtime `d31fc322`), on Play production since 2026-12-06, carries it, and so do the 0.2.0 builds (Android 85, `cab12f41`, since 2026-12-10; iOS 67, `a18c8bf8`, since 2026-12-11), the ones updates from main reach.

`experiments/fingerprint-dev-only/README.md` describes the same trade-off for a one-platform release. The guard test cannot see an Android-only build at 0.1.10 (no version bump), so this README and the store-build notes carry the reminder.

The React Native patch moves both fingerprints too, because `@expo/fingerprint` hashes `patches/` for both platforms.
- In the iOS binary it changes nothing.
- Its file could go in `ios.setAside` in `ota-targets.json`. That changes nothing about the choice above, because the plugin moves the iOS runtime anyway.

## How to apply (at the store build)

1. `git mv` this plugin to `ugc-mobile/plugins/withAndroidLargeScreenActivity.js`.
2. In the same commit, `git mv experiments/android-large-screen-activity/patches/react-native+0.83.10+001+density-change-text.patch patches/`.
   - The guard test fails while the plugin and the patch are in different places.
   - To ship the portrait lock without `density` instead, take the `density` half out of the plugin, and that check out of the test, first.
3. Add `"./plugins/withAndroidLargeScreenActivity"` to `app.json`'s `plugins`.
4. Move this README's status line to the top as "Graduated on …" (the other experiments show the form).
5. `__tests__/android-large-screen-activity.test.ts` follows the plugin and the patch to either place.

## How to check before shipping

Build a dev client with the plugin applied: prebuild with the dev-client flag, then `assembleDebug` for arm64 (the `android-device` skill and the memory notes have the recipe). Then on the Pixel_9a:

- **Phone, 411dp:** with auto-rotate on, `adb emu rotate` leaves the app upright.
- **Tablet:** `wm size 1600x2560` plus `wm density 320`.
  - The app is no longer recreated by the density change: Explore keeps its scroll position.
  - `adb emu rotate` turns it to landscape.
- **Unfolded and folded back:** `wm size 1840x2208`, then `wm size reset`. Unfolded turns freely; folded back is upright again.
- **Tiles after the density change:** check that tiles are drawn at the new density, and that React Native's `PixelRatio` and `Dimensions` follow the change. React Native gets `onConfigurationChanged`; confirm it on the device, and that pictures are not blurred or mis-sized.
- **Text after the density change (the patch):**
  - Phone at 420dpi → `wm size 1840x2208` → `wm size reset` → `wm size 1600x2560` → `wm density 320` → `adb emu rotate`. The dock's five labels read in full, at the size a cold start at 320dpi gives.
  - Then `wm density 420`: "Create" is not cut to "Crea…".
  - Without the patch the first cuts the labels to "Ho…", and the second cuts "Create".
- **Text fields (a known gap):** type in Search, and several lines in a creator's prompt box. Then `wm density 320`, and later `wm density 420`. Note whether the typed text and each field's height follow, before typing again and after.
- **Line measurements (a known gap):** after each change, look at two things:
  - the profile's stats row keeps its numbers and labels on one baseline;
  - a mention typed in a creator's prompt opens its menu at the caret's line.
- **Phone, Display size:** at phone size, with Home, a post and a creator screen open, `wm density 360` and back to 420 (or Settings → Display size). Text reads at the new size, and nothing is cut.

## How to reverse

Take the plugin out of `app.json`'s plugins (or never add it), and the patch out of `patches/`. Nothing else in the project depends on them.
