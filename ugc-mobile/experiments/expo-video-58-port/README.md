# expo-video patches: porting to SDK 58

Status: **in progress on `mobile/expo-sdk-58` (2026-12-02). These seven patches are the shipped `patches/expo-video+55.0.21+00N+*.patch` files, moved here unchanged because none of them applies as a set to expo-video 58.0.14.** `postinstall` would stop on the first one, so the branch could not be installed. Until each one is re-cut into `patches/` (or dropped with a reason), the branch must not go into a store build. The guard tests that read these files fail meanwhile, by design.

Plan: `docs/plans/uiscene-migration-plan-2026-12-02.md`, section 4.3.

## Where each one stands against expo-video 58.0.14

Measured with `patch -p3` on a clean `npm pack expo-video@58.0.14`, applied in number order:

| Patch | Platform | Result | What it needs |
|---|---|---|---|
| `+001+ios-range-cache` | iOS | 1 of 2 hunks fails | Port by hand. |
| `+002+android-light-player-view` | Android | The Kotlin and layouts need checking. The JS hunks fail (`build/` and `src/` `NativeVideoView`, `VideoView`), and so does the `expo-module.config.json` hunk. | Port the JS by hand. The config hunk may be obsolete: `package.json` builds expo-video from source through `expo.autolinking.*.buildFromSource`. |
| `+003+ios-cache-ownership` | iOS | 3 of 4 hunks fail in the cache manager, and `VideoAsset.swift` fails | Upstream fixed a data race on the cache's open-file registry (expo/expo#49286). Compare the two before porting, because it may be enough on its own. |
| `+004+ios-light-video-view` | iOS | `VideoManager.swift` fails (2 of 3 hunks), as do the JS hunks | Port by hand, then measure again on an iPhone as the original was. |
| `+005+android-video-view-touch-end` | Android | applies | Re-cut after 002, in order. |
| `+006+android-fullscreen-waiting-clip` | Android | applies | Re-cut in order. |
| `+007+android-remote-video-still` | Android | applies | Re-cut in order. |

## How to finish

1. Apply each patch by hand to `node_modules/expo-video` in number order, porting the failing hunks.
2. After each one, cut it with `./node_modules/.bin/patch-package expo-video --append <name>`, which names the files `expo-video+58.0.14+00N+<name>.patch`.
   - Exclude `package\.json$|android/build/|android/\.cxx/`.
   - `--append` rewrites `node_modules/expo-video/.patch-package.json`.
3. Move the re-cut files into `patches/`, delete their copies here, and update the guard tests:
   - `ios-video-cache-patch`
   - `ios-light-video-view`
   - `android-video-view-touch-end`
   - `android-fullscreen-waiting-clip`
   - `android-remote-video-still`
   - `native-preview-playback-hook`
   - `recoverable-video-preview-android-fullscreen`
4. Each patch was checked on a device when it shipped, so each gets that check again, on Android first and then on the iPhone:
   - the reel, the feed and fullscreen playback;
   - stills;
   - the cache.
