# iOS scene life cycle (UIScene) migration: plan, 2026-12-02

Status: **plan only. Nothing is built, upgraded or released.** Written on 2026-12-02 against main `57940bd33`: Expo SDK 55, React Native 0.83.10, app 0.1.10.

It answers four questions for the mobile app (`ugc-mobile/`):
- what Apple's iOS 27 SDK rule needs;
- which Expo SDK brings it;
- what that upgrade touches here;
- the order to ship it in.

The decisions in section 7 are the owner's.

Related:
- the foldables and tablets plan (`archive/foldables-and-tablets-2026-12-01/README.md` in the parent `UGC copy` folder, outside git);
- `ugc-mobile/experiments/ios-ipad-native/README.md`;
- `.claude/rules/mobile-release.md`.

## In short

- **Deadline.** Starting **April 2027**, iOS apps uploaded to App Store Connect must be built with the **iOS 27 SDK** (Xcode 27).
  - Apple hasn't announced the day. Last year's equivalent was April 28, 2026.
  - Treat **1 April 2027** as the line.
  - After that day no iOS build of the app can be uploaded, not even a hotfix, until the app uses the scene life cycle.
- **The rule (TN3187).** An app built with the iOS 27 SDK must adopt the UIScene life cycle, or it does not launch on iOS 27, iPadOS 27, Mac Catalyst 27, tvOS 27 or visionOS 27.
  - It applies to every device on those systems.
  - It applies only to binaries **built with the 27 SDK**. iOS 0.1.10, built with Xcode 26.2, keeps launching on iOS 27.
- **What brings it: Expo SDK 58** (React Native 0.88).
  - Its `expo prebuild` generates `SceneDelegate.swift` and the `UIApplicationSceneManifest`.
  - SDK 57 offers scenes as an opt-in.
  - SDKs 55 and 56 have no scene support, and Expo has not backported it.
- **Recommendation:**
  - upgrade to **SDK 58** on a branch now;
  - verify on Android first, then iOS in one batch;
  - ship it as the next store build of **both** apps, carrying every parked native change;
  - submit by the **end of February 2027**.
- **What it unlocks.** These are expected from Apple's and Expo's documents and not yet seen. The first dev client built with the 27 SDK settles them.
  - **iPhone Duo.** A 27-SDK build leaves the Duo's compatibility window, so the open screen (951×669pt) should get the medium and expanded layouts already on main.
  - **Native iPad app.** The scene life cycle is its prerequisite.
  - **Large windows can turn.** On iOS 27 an iPhone app's declared orientation becomes a preference while the app is resizable, so large windows can turn without native orientation code.

## 1. The deadline

- **Apple's announcement.** Apple Developer News, 2026-09-09 ("App Store submissions now open for the latest OS releases"): starting April 2027, iOS and iPadOS apps uploaded to App Store Connect must be built with the iOS 27 and iPadOS 27 SDK or later. tvOS, visionOS and watchOS get the same rule.
- **No day yet.**
  - The Upcoming Requirements page lists the previous rule as "Since April 28, 2026" (Xcode 26, iOS 26 SDK). It does not list the 2027 day yet.
  - Apple DTS declines to give such dates in advance (forum thread 839939, July 2026).
- **Where we stand.**
  - `eas.json` pins no build image, so EAS uses the SDK's default.
  - iOS 0.1.10 (build 63, EAS build `d59f30c4`) was built on `macos-sequoia-15.6-xcode-26.2` with Xcode 26.2 (17C52), per its build log.
  - Store builds from SDK 55 stay possible until the cutoff.
- **After the cutoff, every iOS upload needs Xcode 27, and so the scene life cycle.**
  - A store build to fix an urgent native bug would be blocked until the upgrade is done.
  - So would a build answering a rejection.
  - The upgrade therefore has to be live, not just started, by April, with room for a rejection round. App Review rejected 0.1.6 and 0.1.7 once each.
- **Two more clocks.**
  - **Expo support.** An Expo SDK gets about a year of support (SDK 57 release post). SDK 55, released 2026-02-25, leaves support around February 2027.
  - **Launch screen.** From iOS 27 a launch screen is required for App Store submission (TN3192, TN3208). The app has one (the `SplashScreen` storyboard), so nothing is needed there.

## 2. What TN3187 requires, and on which devices

**What it asks for:**
- **A scene configuration.** Declare `UIApplicationSceneManifest` in `Info.plist` with a scene configuration, or answer `application(_:configurationForConnecting:options:)`.
- **The window.** Create it in the scene delegate's `scene(_:willConnectTo:options:)`, not in `didFinishLaunchingWithOptions`.
- **The life cycle.** Move foreground and background handling to the scene delegate.
- **Only adoption is required.** Supporting several windows is optional: `UIApplicationSupportsMultipleScenes` set to `false` is enough.

**How the rule tightened:**
- UIKit has logged a warning since iOS 18.4, and a stronger one in iOS 26.
- TN3187, updated 2025-06-23, makes the scene life cycle required from the major release after iOS 26.
- Apple's UIKit article "Transitioning to the UIKit scene-based life cycle" names the systems: iOS 27, iPadOS 27, Mac Catalyst 27, tvOS 27 and visionOS 27.
- iOS 27 logs this at launch: "UIScene life cycle is now required when building with the latest SDKs."

**Which devices:**
- **Every device on those systems, but only for a binary built with the 27 SDK.** That includes the iPhone, the iPad, the Duo and a Mac running the app.
  - An Apple Frameworks Engineer wrote that the requirement "is tied to building against iOS 27" (forum thread 832787, June 2026).
  - They added that apps built against earlier SDKs keep working as before.
- **The Duo simulator agrees** (2026-12-02): the 0.1.9 dev client, built with the iOS 26 SDK, logged the iOS 27 fault and still launched.
- **Not answered by Apple:** whether a 27-SDK build without scenes launches on iOS 26 devices. It doesn't matter here, because our build will have scenes.

## 3. Which Expo SDK and React Native versions bring scenes

Versions come from npm and from each `expo` release's `bundledNativeModules.json`, read 2026-12-02.

| Expo SDK | React Native | First release | Scene life cycle | EAS default iOS image |
|---|---|---|---|---|
| **55 (ours)** | 0.83.10 | 2026-02-25 | none, not backported | `macos-sequoia-15.6-xcode-26.2` |
| 56 | 0.85.3 | 2026-05-20 | none | Xcode 26.4 |
| 57 | 0.86.3 | 2026-06-30 | opt-in from `expo@57.0.23` (2026-09-15) | Xcode 26.6 |
| **58** | 0.88.1 | 2026-09-29 | on by default | `macos-tahoe-26.6-xcode-27.1` |
| 59 | not released | canary only | not released | not released |

Notes on the table:
- **SDK 57's opt-in** is the `ios.enableSceneSupport` property of `expo-build-properties`.
- **SDK 58's React Native version.** 58.0.0 shipped with 0.88.0-rc.3. Current releases (58.0.26, and 58.1.0 of 2026-11-26) use 0.88.1.
- **SDK 58's images.** `macos-tahoe-26.6-xcode-27.1` is the image for the `sdk-58` and `latest` aliases. A `macos-tahoe-26.6-xcode-27.2` image exists too.

**How SDK 58 does it** (`expo.fyi/ios-scene-lifecycle`, Expo's scene life cycle migration guide):
- **Window and startup.** `ExpoAppSceneDelegate`, in the `expo` package, creates the window from the connecting scene and starts React Native.
- **What prebuild generates.** A `SceneDelegate` that subclasses it, and `AppDelegate` keeps the React Native factory (`ExpoReactNativeFactoryProvider`).
- **Events.** URLs, user activities (universal links), Handoff, foreground and background, and quick actions are forwarded to `ExpoAppDelegate` overrides and `ExpoAppDelegateSubscriber`s, so config plugins and modules built on those keep working.
- **Deep-link fixes.** Under scenes, cold-start deep links were fixed in expo/expo#47628 and warm `url` events in #50235. Both are in SDK 58.
- **Status bar key.** The SDK 58 template turns `UIViewControllerBasedStatusBarAppearance` on; it was off through SDK 57.
  - React Native 0.88 downgraded `RCTStatusBarManager`'s complaint about that mode to a warning (commit `9e71c443ac`).
  - Status-bar styling is a check item (4.6).

**React Native core.** It added its own SceneDelegate support in 0.88.0 (2026-10-15, commit `7bfe32fd33`). Expo's path doesn't depend on it.

**Why SDK 58 and not SDK 57 with the opt-in:**
- **The opt-in saves little.** SDK 57 still crosses all of SDK 56's breaking changes: minimum iOS 16.4, `expo/fetch` as the global `fetch`, Hermes V1, TypeScript 6. The opt-in only skips SDK 58's own changes.
- **It's a stopgap.** Expo calls the opt-in a bridge and says to remove it once on 58. SDK 57's year of support ends in mid-2027, so we would upgrade again within months.
- **SDK 58 is the release built for iOS 27:**
  - Expo's packages stopped reading `UIScreen.main`;
  - `expo-modules-core` got scene-aware geometry;
  - `expo-video` fixed fullscreen rotation asking the wrong scene for its geometry (#48316) and native controls not appearing on iOS 27 (#50486);
  - the release post covers the iPhone Duo.
- **SDK 57 plus `enableSceneSupport` stays the fallback** if SDK 58's expo-router change (4.6) turns out to block the release. It needs `expo-build-properties`, which the app doesn't have yet, and on SDK 57 Expo's built-in scene delegate is used: no `SceneDelegate.swift` is generated.

**Why not wait for SDK 59:** it is canary only, with no date, and would land too close to April.

## 4. What the upgrade touches here

### 4.1 Shape

The jump is three SDKs (55 to 58) and five React Native minors (0.83 to 0.88) in one store build.

**Versions that move** (SDK 58's bundled versions against our lockfile):

| Package | Now | SDK 58 |
|---|---|---|
| `react-native` / `react` | 0.83.10 / 19.2.0 | 0.88.1 / 19.3.0 |
| `react-native-reanimated` / `react-native-worklets` | 4.2.1 / 0.7.4 | 4.7.1 / 0.13.0 |
| `react-native-gesture-handler` | ~2.30 | ~3.3 (a major) |
| `react-native-screens` / `react-native-safe-area-context` | ~4.23 / 5.6.2 | ~4.30.1 / ~5.11.1 |
| `expo-router` | ~55.0.18 | ~58.0.33 |
| `expo-video` | ~55.0.21 | ~58.0.14 |
| `expo-notifications` | ~55.0.27 | ~58.1.10 |
| `expo-updates` / `expo-dev-client` | ~55.0.33 / ~55.0.41 | ~58.0.23 / ~58.0.22 |

**Also moving:** `@expo/ui` (the native menu) and `expo-observe` move with the SDK. In SDK 58 `Host` top-aligns its content on iOS, so check the native menu.

**Packages that stay:**
- **`@shopify/flash-list`** stays on 2.3.2. SDK 58.1 accepts `~2.3.2`, so its `expo.install.exclude` hold can go.
- **`react-native-purchases`** isn't in Expo's list. 10.1.0 declares React Native ≥ 0.73, so it can stay on 10.x.
  - 11.0 (2026-10-28) and 12.x (which needs React Native ≥ 0.88) are separate majors.
  - Don't take an in-app purchase major in the same build.

**Tooling:**
- **Minimum iOS: 15.1 → 16.4** (SDK 56).
- **Xcode:** minimum 26.4 from SDK 56, and 27 in practice for SDK 58.
- **TypeScript 6.0.3** (SDK 56).
- **Node:** 22.13+ or 24.3+ (SDK 58). `.nvmrc` says 24, which is fine.
- **AGP 9** (React Native 0.87).
- **Hermes V1** (React Native 0.85).
  - Its memory regression with Reanimated and worklets was fixed in React Native 0.86.2, so 0.88 is clear of it.

### 4.2 Fingerprints and `ota-targets.json`

- **Both runtime fingerprints move.**
  - These are all fingerprint inputs: `package.json`'s native dependencies, `app.json`, `patches/`, `plugins/` and the patched native folders.
  - SDK 58 also makes `balanced` the default preset of `@expo/fingerprint`.
  - The upgrade cannot be made iOS-only.
- **From the commit that merges it, no update published from main reaches the old binaries.**
  - That means iOS 0.1.10 (`b15a04bb`) and Android 0.1.10 (`bc8a8f2a`, on Play production since 2026-12-02). Android 0.1.9 (`121d6980`) is already reached by none.
  - Until the new binaries are live, updates from main reach nobody.
  - Status 2026-12-07: the upgrade merged in #1039 on 2026-12-05. Android 0.1.11 (84, `d31fc322`) has been on Play production since 2026-12-06 and takes main's updates. iOS 0.1.11 (66, `e5ef2b54`) is in App Review.
  - Status 2026-12-08: App Review passed iOS 0.1.11 (66, `e5ef2b54`; App Store Connect: Ready for Distribution), and `ota-targets.json` records it, so iPhones on 0.1.11 take main's updates too.
- **So the upgrade merges to main only at the release cut**, in the commit the store builds are made from.
  - `ota-targets.json` gets both new entries in the commit that ships them, as `.claude/rules/mobile-release.md` says.
- **Hotfixes for the old binaries.**
  - `scripts/publish-ota.mjs` can publish a JavaScript fix built on a pre-upgrade commit: `--ref <sha> --allow-unmerged --targets-file <pre-upgrade targets>`.
  - Rehearse that dry run before the merge.
  - Record the last pre-upgrade main SHA in the release record.
- **Hermes bytecode diffing.** SDK 56 turned on bytecode diffing for EAS Update by default.
  - Check `publish-ota.mjs`'s artifact check and its `--expect` marker search, a byte search of the Hermes bundle, against an SDK 58 export.
  - Do it before the first update to the new binaries.

### 4.3 `ugc-mobile/patches/`

There are 13 files, each named for the version it patches. `patch-package` runs here without `--error-on-warn`, so a 55.x patch that still applies to 58 only prints a warning and lands; the install fails only when a patch no longer applies. Re-cut or delete every patch in the bump commit itself: the 55.x expo-notifications patch, for one, could otherwise land on top of Expo's own fix.

| Patch | Platform | What it does | On SDK 58 |
|---|---|---|---|
| `expo-video+55.0.21+001+ios-range-cache` | iOS | range requests in the video cache | re-cut on 58.0.x, device check |
| `…+002+android-light-player-view` | Android | the light player host, its layouts and JavaScript | re-cut, device check |
| `…+003+ios-cache-ownership` | iOS | who owns a cache file | compare with upstream's fix for a data race on the cache's open-file registry (#49286); re-cut or drop |
| `…+004+ios-light-video-view` | iOS | the light video view (measured on an iPhone) | re-cut, measure again |
| `…+005+android-video-view-touch-end` | Android | touch end on `VideoView` | re-cut |
| `…+006+android-fullscreen-waiting-clip` | Android | the fullscreen player's waiting clip | re-cut |
| `…+007+android-remote-video-still` | Android | `generateThumbnailFromUrlAsync`, which the JavaScript detects | re-cut |
| `expo-notifications+55.0.27` | iOS | a lock on `NotificationCenterManager`'s lists | upstream fixed the delegate-list race (#49554); probably drop, after reading 58's source |
| `expo-constants+55.0.17` | iOS | its build script on a path with a space | check again; local builds under "UGC copy" may still need it |
| `react-native+0.83.10` (393 lines) | both | see the list below | re-cut every hunk on 0.88.1 |
| `react-native-purchases+10.1.0` | Android | keeps RevenueCat's Amazon store out of R8 | keep while RevenueCat stays on 10.x (re-cut as `+10.3.0` on 2026-12-04: 10.1.0's RevenueCat 5.70.0 does not compile on Xcode 27.2) |
| `lucide-react-native+1.14.0`, `brace-expansion+5.0.9` | JavaScript | — | unaffected unless those packages move |

**What the React Native patch holds:**
- Android's StatusBar and `WindowUtil`;
- the scroll clamp in `ReactScrollView` and `ReactHorizontalScrollView`;
- ReactAndroid's Hermes `compileOnly` pin (`hermes-android:0.14.1`), which has to follow Hermes V1;
- iOS CocoaPods paths with spaces.

Android compiles React Native from source (`withAndroidReleaseSafety`), so every Kotlin and Java hunk matters.

**How to re-cut the expo-video patches:**
- Each of the seven was checked on a device when it shipped, so each gets its device check again: the reel, the feed, fullscreen, stills and the cache.
- Re-cut them in number order. `patch-package` refuses a lower number after a higher one; the parked-patch notes have the recipe.

### 4.4 `ugc-mobile/experiments/`

There are 11 folders.

**Graduated, kept as history (7):**
- `android-fullscreen-waiting-clip`
- `android-light-player-view`
- `android-remote-video-still`
- `android-video-view-touch-end`
- `fingerprint-dev-only`
- `ios-light-video-view`
- `ios-notification-delegates-lock`

Their guard tests pin the 55.x patch chains and change with the re-cut.

**Parked for the next store build (2).** They wait for the owner's decisions (section 7).
- **`android-large-screen-activity`**: `density` in `configChanges`, and the portrait lock below a 600dp display.
  - Its React Native text patch (#1012) is pinned to 0.83.10. It has two halves:
    - **The measure-cache half is already in 0.87:** commit `d53c7b52a6` fixed text measurements reused across density changes.
    - **The paragraph-state half** landed in 0.89 behind `fixTextLayoutOnPixelDensityChange`, per #1012.
  - So on 0.88.1 the patch shrinks to the state half.
  - Re-cut it, then repeat the Pixel_9a sequence that found the bug.
- **`ios-ipad-native`**: `supportsTablet`, and four orientations on iPad.
  - The SDK doesn't change these edits, but scenes are what make an iPad window resizable.
  - Its guard test pins 0.1.10.

**Held, kept as records (2):**
- `ios-video-loading`: not accepted as the Home scrolling fix.
- `seamless-loop`: prototyped, measured and held on 2026-09-19 (`docs/plans/social-media-delivery-final-plan-2026-09-19.md`).

Their patches target expo-video 55.0.21 and won't apply to 58.
- Rebase them only if they're wanted again.

### 4.5 `ugc-mobile/plugins/` and build scripts

- **The scene delegate needs no plugin of ours.** None of our plugins touches `AppDelegate` or the scene keys.
- **`withAndroidReleaseSafety`** pins R8's shape: minify, the optimizing base, full mode, optimized resource shrinking and the keep rules. It also builds React Native from source.
  - SDK 58's template now enables R8 by default, and React Native 0.87 adopted AGP 9. Reconcile the plugin with the new template.
  - Launch a release build on a device before it ships, as the release rule requires.
  - Time the first EAS Android build against the 45-minute limit that made the store profile build only two ABIs.
- **`scripts/install-android-cmake.mjs`** reads React Native's `CMAKE_VERSION` default from ReactAndroid's Gradle file, with 3.30.5 as the fallback. Confirm it still parses on 0.88.1.
- **`withIosHermesSourceMap`**: confirm it against Hermes V1's bundle phase.
- **`withBuildProfileAutolinking`** and `fingerprint.config.js`: confirm the dev client still drops out of production autolinking with `expo-modules-autolinking` 58.
- **`withAndroidLocalCleartextDebug`** is debug-only. Expect no change.

### 4.6 App code (JavaScript)

From a scan of 563 non-test `.ts` and `.tsx` files:

- **expo-router (79 files).** The biggest JavaScript risk: the reel, the post overlay, deep links and the dock all depend on it.
  - SDK 58 rewrote its navigation core:
    - navigation state and route keys are deterministic;
    - dispatch waits until after the commit;
    - much of the forked React Navigation API is gone.
  - Expo's guide is `docs.expo.dev/router/migrate/sdk-57-to-58/`.
  - `@react-navigation/*` packages are direct dependencies too.
- **React Native 0.87's strict TypeScript API.** Deep imports become type errors; we have none. Refs use instance types; 27 files type a ref as `View`, `TextInput`, `ScrollView` and the like.
  - Take the `customConditions` opt-out in the upgrade to keep its diff small.
  - Migrate in a JavaScript-only PR before SDK 59. The opt-out goes after React Native 0.89.
- **Removed React Native APIs:**
  - `InteractionManager`: one file, `lib/use-iap-launch-configuration.ts`, moves to `requestIdleCallback`.
  - Modal's `animated` prop: check `components/media-lightbox.tsx`.
  - StatusBar's `backgroundColor`, `translucent` and `networkActivityIndicatorVisible`: no uses.
- **`expo/fetch` becomes the global `fetch`** (SDK 56). Every Supabase and API call goes through `lib/supabase-fetch.ts` to `globalThis.fetch`.
  - Proposal: keep React Native's `fetch` in this build with `EXPO_PUBLIC_USE_RN_FETCH=1`, so there is one change fewer.
  - Adopt `expo/fetch` later. The variable is read when the bundle is built, so switching is JavaScript-only.
- **expo-notifications.** Foreground notifications now show unless `setNotificationHandler` says otherwise. Confirm what our handler (`lib/notifications.ts`) answers.
- **Status bar (8 files).** With view-controller-based appearance on, check every screen in both appearances, and the reel's dark bar.
- **`expo-glass-effect`** reports `isLiquidGlassAvailable` as true in 27-SDK builds (4 files). Check the dock, the viewer's top controls and the creator page.
- **`NODE_ENV`.** Expo CLI now sets it from the command, and `app.config.ts` refuses a production bundle with missing environment values. Check `expo prebuild`, `expo export` and `expo-doctor` in Quality and in the store workflow.
- **Deep links.** The app has no direct `Linking.getInitialURL`; expo-router handles it. Under scenes, test cold and warm:
  - universal links: `/showcase/`, `/creators/` and `/r/` invites;
  - `magicbooklet://`;
  - sign-in redirects.
- **Window sizes.** 41 files size from `useWindowDimensions` and 4 from `Dimensions.get`. Both read the window, which is what scenes report, and the Duo's resizing makes them matter more.
- **Other majors:** gesture-handler 3 (4 files), Reanimated 4.7 (12 files) and FlashList (7 files). Read their changelogs.

### 4.7 Tests and CI

- **18 mobile test files pin versions, patch names or upstream sources**, and fail on the bump by design:
  - `android-config`
  - `android-fullscreen-waiting-clip`
  - `android-large-screen-activity`
  - `android-remote-video-still`
  - `android-scroll-clamp-patch`
  - `android-video-view-touch-end`
  - `app-compatibility`
  - `ci-advisory-steps`
  - `expo-install-exclude`
  - `ios-ipad-native`
  - `ios-light-video-view`
  - `ios-notification-delegates-lock`
  - `ios-video-cache-patch`
  - `production-release-readiness`
  - `appearance-native-config` (expects `expo-navigation-bar` ~55)
  - `ios-hermes-source-map-plugin`, `android-light-player-view` and `video-player-cache-coverage` (they read upstream source files in `node_modules`)
- **Quality's mobile job** runs:
  - `expo install --check` and expo-doctor, both offline;
  - `expo prebuild --clean` and `expo export`;
  - the advisory fingerprint comparison.
- **Expo's live version list** (`scripts/expo-live-versions.mjs --gate`) gates the PR that raises the app version. Run the check online once at the upgrade.
- **The store workflow** pins `eas-cli@21.2.0`, and `eas.json` pins `cli.version` to `21.2.0` too. Confirm it builds SDK 58 on the Xcode 27 image, or bump both together: a mismatch makes the store build refuse to run.
- **Pin the iOS image in `eas.json`**, for example `macos-tahoe-26.6-xcode-27.2`, so the Xcode version is chosen rather than a default.

### 4.8 The dev Mac

- **Xcode.** Its only Xcode is 27.2.
  - A local SDK 55 dev client therefore links the 27 SDK, and is expected not to launch on iOS 27 simulators. This hasn't been tried.
  - SDK 58 ends that.
- **Simulator runtimes.** The general iOS 27.2 runtime was deleted for disk space on 2026-12-02. It can be downloaded again (about 8 GB). The Duo runtime and iOS 26.4 stay.
  - Free disk is the constraint for the iOS half.
- **Paths.** Local native builds need a path without a space (the `ios-dev-client` skill).

## 5. What the move unlocks

### 5.1 iPhone Duo

- **Today** (2026-12-02, Duo simulator, 0.1.9 dev client):
  - open, the app runs in a centred window of about 374×669pt with black bars;
  - half-open, it runs on the right half.
- **The cause is the SDK.** An Apple Frameworks Engineer wrote that apps built against the iOS 26 SDK get a compatibility mode on the Duo that simulates earlier iPhones (forum thread 847064, September 2026).
  - So the bars don't come from `UIRequiresFullScreen`, which is false, or from our layouts.
- **With SDK 58 on Xcode 27, the app leaves that mode:**
  - iOS 27 makes iPhone apps resizable.
  - While an app is resizable, iOS treats its declared orientations as a preference. That's in Expo's screen-orientation docs, and WWDC26 session 278 says orientation is ignored in resizable environments.
  - Expected result: the open screen gives the app its 951×669pt landscape window, an expanded one.
  - Phase 1's layouts then show there: Explore's columns, the readable column, sheets held to 560pt and the reel's rail.
  - Phase 3's do too: the reel's details panel and Create's two panes.
- **Duo-specific checks:**
  - **The dock and the rail.** iOS moves system bars into a vertical rail at the side. Our dock is drawn in JavaScript (`magic-tab-bar.tsx`), so check it against the rail and the side safe areas. SDK 58 asks for the newest `react-native-safe-area-context`.
  - **The place.** Folding and unfolding keep the place, by the rules already in `lib/window-class.ts`.
  - **Postures.** Check half-open as well as open and closed.
  - **Later.** `expo-hinge`, new in SDK 58, reports the hinge for tabletop work (foldables plan, Phase 4).

### 5.2 Native iPad app

- **The scene life cycle is the base for iPadOS windowing.**
- **What else it takes:**
  - `experiments/ios-ipad-native` adds `supportsTablet` and four orientations on iPad;
  - the listing needs a 13-inch iPad screenshot set;
  - App Review uses an iPad Air 11-inch.
- **New with iOS 27.** Expo's docs say iPhone apps become resizable when running on an iPad.
  - So once the app is built with the 27 SDK, App Review's iPad may show even the iPhone-only app in a resizable window, with the Phase 1 layouts.
  - Check it on the iPad Air simulator whichever way decision 4 goes.
- **iPad support is permanent once shipped.** App Store Connect refuses an update that drops a device family.

### 5.3 Landscape on large windows

- **(a) Keep the iPhone declaration portrait-only, as now, and rely on iOS 27's resizable behaviour.**
  - Ordinary iPhones run full screen and stay portrait.
  - The Duo's open screen, iPads and iPhone Mirroring are resizable and can give a landscape window.
  - No native code.
- **(b) Declare landscape and lock phones at runtime** below a 600pt shorter screen side, like the Android plugin.
- **Recommended: (a).** It is how iOS 27 is designed to work.
  - Expo advises designing screens for the space they get rather than relying on a fixed orientation.
  - Its `lockAsync` may be refused while the app is resizable.
  - Fall back to (b) only if the Duo simulator letterboxes the portrait-only app.
- **The JavaScript is ready.** Phase 1 already lays out landscape windows on Android tablets.

## 6. Sequence

The sequence keeps these rules:
- one store build carries all native changes (owner, 2026-11-11);
- Android first, iPhone batched (owner, 2026-09-19);
- merges, updates and store builds only on the owner's word;
- no pushes to main while a store run is in flight.

0. **Decisions** (section 7).
1. **Android 0.1.10 ships on SDK 55** when Play's review clears, with the experiments still parked. This plan doesn't change it (decision 3).
2. **Upgrade branch, not merged.** Use `mobile/expo-sdk-58`, in a worktree.
   - **The bump.** `react-native` is in `expo.install.exclude` (`ugc-mobile/package.json`, and `DURABLE` in `expo-install-exclude.test.ts`), so `--fix` alone leaves it on 0.83.10. Take it out of the exclude list for the bump (or install `react-native@0.88.1` explicitly), run `./node_modules/.bin/expo install expo@~58.1.0 --fix` online in `ugc-mobile`, then put the exclusion back for the new pin. The Bash guard blocks the `npx` form.
   - **Its checks.** The offline check, expo-doctor and `scripts/verify-ota-target.mjs --set-aside`.
   - **JavaScript.** The changes in 4.6, with the `fetch` opt-out.
   - **Native.**
     - Re-cut the patches in number order (4.3).
     - Graduate the parked experiments the owner approves (4.4).
     - Update the plugins and scripts (4.5), the guard tests and the `eas.json` image pin (4.7).
   - **The generated project.** Run `expo prebuild --clean` in a scratch copy and read the generated iOS project: `SceneDelegate.swift`, the manifest, `AppDelegate` and the status-bar key.
   - **The gate.** The local gate, mobile only.
3. **Android first.**
   - **Where.** A dev client on the Pixel_9a, then the phone.
   - **What.** The whole journey, plus video, notifications, purchases, deep links, the density change and the portrait lock.
   - **Release build.** Launch one on a device (the R8 rule).
4. **iOS in one batch, on Xcode 27.2.**
   - **Where:**
     - dev clients on the iPhone simulator (iOS 27.2 and 26.4);
     - the iPad Air 11-inch (M3);
     - the iPhone Duo, closed, at 130° and at 180°;
     - a release build on the owner's iPhone.
   - **Launch and links:**
     - launch with no black screen;
     - deep links, cold and warm;
     - a push notification tapped, cold and warm.
   - **Accounts and payments:**
     - sign in with Apple and with Google;
     - a sandbox purchase and a restore.
   - **Media and display:**
     - the reel and fullscreen video;
     - the status bar;
     - the keyboard.
   - **Runtime:**
     - background and foreground;
     - an update applied to the new binary;
     - Hermes memory.
5. **Review.** The diff is far over 300 lines, so AGENTS.md calls for `/code-review max` (it does not count the release pipeline itself as risky). The owner's 2026-11-04 rule asks for a single reviewer instead, so ask the owner which applies before the review starts.
6. **Release.**
   - **Version.** Bump to 0.1.11, with the `ota-targets.json` entries in the commit that ships.
   - **Merge** on the owner's word.
   - **Builds.** `mobile-store-release.yml` for both platforms.
   - **Testers.** TestFlight and Play alpha.
   - **Review.** Store review, plus the iPad screenshots if the iPad is in.
7. **After both builds are live.**
   - Updates from main reach the new binaries.
   - The pre-upgrade ref serves hotfixes to the old ones until their users update.

**Target dates:**
- **December 2026:** decisions, the branch, the Android checks.
- **January 2027:** the iOS checks, the review, the store builds.
- **By the end of February 2027:** both builds submitted. That leaves March for a rejection round before April.

## 7. Decisions for the owner

1. **Target:**
   - Expo SDK 58 (recommended);
   - SDK 57 with the scene opt-in;
   - or wait for SDK 59.
2. **When:** start the branch now and submit by the end of February (recommended), or later. The latest safe start is about February.
3. **Android 0.1.10:**
   - ship it on SDK 55 when Play clears, and make the SDK 58 build the next release of both apps (recommended);
   - or hold it and ship Android straight on SDK 58.
4. **What rides the SDK 58 build:**
   - the Android large-screen activity, with the re-cut density patch (recommended);
   - the native iPad app (foldables plan, decision 2). It is permanent once shipped.
5. **Minimum iOS 16.4.** SDK 56 and later force it, so the only alternative is staying on SDK 55. Two groups keep 0.1.10, with no more updates:
   - iPhones that can't run iOS 16.4 (iPhone 6s, 7, SE 1st generation);
   - people who haven't updated past iOS 16.3.
6. **Landscape on iOS large windows:**
   - rely on iOS 27's resizable behaviour, with the portrait-only declaration (recommended);
   - or declare landscape and add a runtime lock for phones.
7. **`fetch`:**
   - keep React Native's `fetch` in this build (recommended; the opt-out variable is `EXPO_PUBLIC_USE_RN_FETCH=1`);
   - or take `expo/fetch` now.

## 8. Unknowns

- **Apple's exact day** in April 2027.
- **The Duo and iPad behaviour** of the 27-SDK build: expected from the documents, not yet seen.
- **expo-router:** whether SDK 58's navigation core keeps every screen's place, the reel overlay above all.
- **EAS:**
  - how long the first Android source build takes on the free plan;
  - which Xcode the iOS image runs (27.1 release candidate or 27.2).

## Sources (read 2026-12-02)

**Apple**
- **TN3187** (revisions 2025-06-23 and 2026-03-16): https://developer.apple.com/documentation/technotes/tn3187-migrating-to-the-uikit-scene-based-life-cycle
- **Transitioning to the UIKit scene-based life cycle:** https://developer.apple.com/documentation/uikit/transitioning-to-the-uikit-scene-based-life-cycle
- **TN3192** (`UIRequiresFullScreen` and the iOS 27 launch-screen rule): https://developer.apple.com/documentation/technotes/tn3192-migrating-your-app-from-the-deprecated-uirequiresfullscreen-key
- **Developer News, 2026-09-09:** https://developer.apple.com/news/?id=k1mtkt1k
- **Upcoming requirements:** https://developer.apple.com/news/upcoming-requirements/
- **Developer Forums threads:**
  - 832787: the requirement is tied to the SDK;
  - 813300;
  - 844695;
  - 839939: no dates in advance;
  - 847064: the Duo's compatibility mode.

  Each is at https://developer.apple.com/forums/thread/ followed by its number.
- **WWDC26 session 278, "Modernize your UIKit app":** https://developer.apple.com/videos/play/wwdc2026/278/

**Expo**
- **SDK 58 release post** (2026-10-15): https://expo.dev/changelog/sdk-58
- **SDK 57 and SDK 56 release posts:** https://expo.dev/changelog/sdk-57 and https://expo.dev/changelog/sdk-56
- **Scene life cycle guide:** https://expo.fyi/ios-scene-lifecycle (source: https://github.com/expo/fyi/blob/main/ios-scene-lifecycle.md)
- **Orientation locks on iOS 27:** https://docs.expo.dev/versions/v58.0.0/sdk/screen-orientation/#orientation-locks-on-ios-27-and-later
- **EAS build images:** https://docs.expo.dev/build-reference/infrastructure/
- **Changelogs.** `CHANGELOG.md` of `packages/expo`, `packages/expo-video` and `packages/expo-notifications`, on the `sdk-55` to `sdk-58` branches of `expo/expo`.
- **npm:**
  - `expo` dist-tags and publish times;
  - `bundledNativeModules.json` of `expo` 55.0.32, 56.0.24, 57.0.34, 58.0.0, 58.0.26 and 58.1.0;
  - `expo-template-bare-minimum` 57.0.36 against 58.0.36.

**React Native**
- **`CHANGELOG.md` on main.** 0.88.0: SceneDelegate support (`7bfe32fd33`) and the StatusBar warning (`9e71c443ac`). 0.87.0: text measurements across density changes (`d53c7b52a6`) and AGP 9 (`abb071b135`).

**This repo**
- **Mobile config and native code:** `ugc-mobile/app.json`, `package.json`, `eas.json`, `ota-targets.json`, `patches/`, `experiments/` and `plugins/`.
- **Workflows:** `.github/workflows/quality.yml` and `mobile-store-release.yml`.
- **Build 63's image:** EAS build `d59f30c4`'s log names the image and the Xcode version.
- **The Duo findings:** the foldables and tablets plan in the parent folder's `archive/`.
