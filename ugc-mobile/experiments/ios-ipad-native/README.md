> **Graduated on 2026-12-03** on `mobile/expo-sdk-58` (Track C3 of `archive/foldables-and-tablets-2026-12-01/production-plan-2026-12-02.md` in the parent folder), for iOS store build 0.1.11. `app.json` now has `ios.supportsTablet: true` and all four orientations under `UISupportedInterfaceOrientations~ipad`; iPhones stay portrait, and `UIRequiresFullScreen` stays off. `app-json-changes.json`, which held the edits, is gone, so "How to apply" below is history.
>
> - **Shipping still waits on the owner's condition for D5:** Track B passing on the iPad Air 11-inch (M3) and iPad Pro 13-inch simulators (C5), then the 13-inch screenshot set (Track D). From the first version on the store it cannot be undone (below).
> - **Point 3 below is answered by SDK 58.** Its prebuild generates `SceneDelegate.swift` and a `UIApplicationSceneManifest`, with `UIApplicationSupportsMultipleScenes` false: one window, which iPadOS 26 can still resize.
> - **Built, and run on no iPad.** Nothing native was built for C3. C5's iOS dev client at `5c87d3c36` carries it and ran on the iPhone Duo simulator; no iPad simulator was created in C5 or C6 (the disk was under the 6 GB line), so every iPad layout is unproved (`archive/foldables-and-tablets-2026-12-01/c6-sdk58-merge/README.md`, Part 3).
> - **In users' hands since 2026-12-08:** iOS 0.1.11 (build 66, runtime `e5ef2b54`) carries it, and so does 0.2.0 (build 67, runtime `a18c8bf8`, on the App Store since 2026-12-11), the build updates from main reach (`ota-targets.json`). The "keep reaching iOS 0.1.10" line below is the picture before graduating: no update from main has reached 0.1.10 (`b15a04bb`) since #1039.

# iPad as a native app

Status (before graduating): **planned and parked (2026-12-02). Not yet built or run.** This is Phase 2 of the foldables and tablets plan (`archive/foldables-and-tablets-2026-12-01/` in the parent folder). The owner gave full permission for the plan on 2026-12-02. It is decision 2 there, recommended once Phase 1 passes on the iPad Air 11-inch.

Today the app is iPhone-only (`ios.supportsTablet: false`, portrait only), and an iPad runs it in a compatibility window. That window is what Apple's reviewer has seen on an iPad Air 11-inch (M3). The edits in `app-json-changes.json` make it an iPad app.

They change `app.json`, which `@expo/fingerprint` hashes into **both** platforms' runtime fingerprints. So they wait here for a release of both platforms, and updates published from main keep reaching iOS 0.1.10 (runtime `b15a04bb`) and Android meanwhile. Graduating them for one platform's build strands the other's updates; see `../android-large-screen-activity/README.md`, "When to apply", for the shared choice.

## What changes

- **`ios.supportsTablet: true`:** the app also targets iPad (`UIDeviceFamily` `[1, 2]`).
- **`UISupportedInterfaceOrientations~ipad`:** all four orientations. iPhones stay portrait (`UISupportedInterfaceOrientations`).
- **`UIRequiresFullScreen` stays off** (Expo's default). Apple deprecated it in iPadOS 26: an iPad app takes any window size in iPadOS's windowing, and on the iPhone Duo's open screen an app that sets it shows black bars.

The JavaScript is ready for it. The layouts read the window's width through `lib/window-class.ts`: Explore's columns (#1001), the readable column, grids, sheets and the reel (Phase 1). A native iPad window is medium or expanded, so it gets those layouts. In compatibility mode it was compact.

## What it takes beyond the edits

1. **The App Store listing needs a 13-inch iPad screenshot set** (2064 × 2752 or 2048 × 2732). The old one was deleted on 2026-09-09, when the app was iPhone-only.
2. **App Review then judges the iPad layout**, on its iPad Air 11-inch. Before the build, check the app on that simulator:
   - upright and sideways;
   - in a resized window (iPadOS windowing);
   - with Stage Manager.
   Cover sign-in, Home, Explore, the reel, the post page, comments, Create, the composer, Profile, Credits and Settings.
3. **The scene lifecycle, for every iOS build and not only an iPad one.** Apple's TN3187 says apps built with the SDK after iOS 26 must use scenes or they will not launch. Expo SDK 55's generated project has no scene manifest, so any build on Xcode 27 (now on the dev Mac, 27.2) is exposed: the iPhone app as much as the iPad one. Check which Xcode the EAS image for the next store build uses, and what Expo's next SDK does, before that build.
4. **The iPhone Duo.** It needs the iOS 27 simulator runtime: `xcodebuild -downloadPlatform iOS`, started 2026-12-02. Check it closed, half-open and open with the simulator panel's `set_posture`, both before these edits (an iPhone-only app on its open screen) and after.
5. **Apple's app-resizability skill** (`xcrun agent skills export --output-dir ~/.claude/skills`, Xcode 27). The owner runs it, and a session started afterwards loads it. Read it before the build.

## How to apply (at the iOS store build)

1. Make the two edits from `app-json-changes.json` in `app.json`.
2. Move this README's status line to the top as "Graduated on …".
3. `__tests__/ios-ipad-native.test.ts` follows the edits either way. `__tests__/android-config.test.ts` checks only the iPhone key, which does not change.

## How to check

Build a dev client with the edits. It needs a path without a space for CocoaPods; see the `ios-dev-client` skill and the memory notes. Install it on an iPad Air 11-inch (M3) and an iPad Pro 13-inch simulator, and on the iPhone Duo. Walk the journey above in each window size.

## How to reverse

Before it ships: leave `app.json` as it is.

After it ships, it cannot be undone. App Store Connect refuses an update that drops a device family the previous version supported, so once a version with iPad support is on the store, every later version keeps it. It is a one-way product decision, the owner's decision 2 in the plan. Make it before the first build that carries it.
