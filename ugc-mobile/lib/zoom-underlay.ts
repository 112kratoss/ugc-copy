import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { makeMutable } from 'react-native-reanimated';

import { listenForRouteRemoval } from './route-removal';

/**
 * Whether the tab screen under an open reel is hidden: 1 from the moment the
 * reel has been uncovered and settled until a close begins.
 *
 * On Android the viewer is a transparent modal, so the screen it opened from
 * stays attached beneath it, and the renderer draws every view of that screen
 * — the Explore grid's pictures, icons and text — under every frame of the
 * reel's video. Traced on the S24 (2026-09-19): about 22 of the reel's 42
 * texture draws per frame were the covered grid. At opacity 0 the whole
 * subtree is skipped for drawing, with no relayout when it comes back for the
 * close.
 *
 * Hidden by opacity alone: the screen never leaves layout. From 2026-09-19 to
 * 2026-11-28 it was also made `display: 'none'` a moment after hiding, to end
 * the renderer's walk of a subtree it does not draw (`prepareTree`, about
 * 2.2 ms of a 9 ms frame on the S24 that night), and put back as a close
 * began. That moved the list beneath, so Back from a reel landed on other
 * posts (the owner's S24, 2026-11-28):
 *
 * - React Native lays nothing out under a `display: 'none'` view, and from the
 *   second time a subtree is hidden its native views stand at the frames of an
 *   earlier hide. Explore's content stood 4218 px tall natively, the height it
 *   had when the first post was opened, while it was really 8012.
 * - The store build's scroll view (0.1.9, `patches/react-native`) brings its
 *   offset back within its content the moment it is visible again
 *   (`onVisibilityAggregated`), which is before that commit's frames reach its
 *   content. So it clamped to the old height: a post opened two screens
 *   further down than an earlier one closed onto the grid of the earlier one
 *   (offset 5200 to 3294 on the Pixel 9a emulator), whatever was done in the
 *   reel.
 *
 * `__tests__/zoom-underlay.test.ts` keeps `display` out of the tabs' style. The
 * walk can be ended again only once that native clamp waits for the commit's
 * frames, which takes a store build; a list under any other view that toggles
 * `display` has the same fault.
 *
 * iOS pushes the reel as a card: nothing is drawn beneath a pushed screen, and
 * UIKit's own zoom transition (lib/apple-zoom.ts) brings the feed back for the
 * close itself, so there is nothing to hide there.
 */
export const zoomUnderlayHidden = makeMutable(0);

export const ZOOM_UNDERLAY_HIDES = Platform.OS === 'android';

/**
 * What `setZoomUnderlayHidden`, the mutable's one writer, last wrote, for JS to
 * read: a JS read of the mutable syncs with the UI thread on every call and can
 * miss a write posted in the same moment (review of #1037).
 */
let underlayHidden = false;

export function setZoomUnderlayHidden(hidden: boolean) {
  if (!ZOOM_UNDERLAY_HIDES) return;
  underlayHidden = hidden;
  zoomUnderlayHidden.set(hidden ? 1 : 0);
}

/**
 * Whether the reel on top has begun to close: true from a close's first frame
 * (the screen beneath comes back with it) until the next reel opens.
 *
 * The rail or the sidebar beside a pushed screen is drawn over the root
 * navigator (`PushedScreenRail`, `components/pushed-screen-shell.tsx`), and so
 * over a reel opened from that screen too, where the tabs' own rail is drawn
 * under it. It is shown there only once a close has begun. Read in its render
 * (`useZoomReelClosing`), not on the UI thread: on the Pixel 9a emulator (W7,
 * 2026-12-04) an opacity set there from `zoomUnderlayHidden` let the sidebar
 * stand over the opening reel until the hand-off, and was put back by a commit
 * elsewhere in the tree as the reel's details panel loaded, two seconds in.
 * Left set after the close, so the rail stays while the pop is still to reach
 * the navigator's state; the next reel's open clears it, and so does a reel
 * that comes back into view (`useZoomReelRoute`).
 */
let reelClosing = false;
const reelClosingListeners = new Set<() => void>();

export function setZoomReelClosing(closing: boolean) {
  if (reelClosing === closing) return;
  reelClosing = closing;
  reelClosingListeners.forEach((listener) => listener());
}

function subscribeReelClosing(listener: () => void) {
  reelClosingListeners.add(listener);
  return () => {
    reelClosingListeners.delete(listener);
  };
}

export function useZoomReelClosing(): boolean {
  return useSyncExternalStore(subscribeReelClosing, () => reelClosing);
}

/**
 * The events of a reel's own route that its stage follows (`useMediaZoomStage`).
 * Its removal is heard as `removed` (`lib/route-removal.ts`): Expo Router 58 has
 * no `beforeRemove`.
 */
export interface ZoomReelRoute {
  addListener(event: 'removed' | 'focus' | 'blur', listener: () => void): () => void;
}

/**
 * The reel's route, for the screen beneath it and the rail beside it:
 * - A reel that goes without closing (replaced after its post is deleted, a
 *   deep link, a reset of the stack) must not leave the screen beneath it
 *   hidden: that screen is drawn again, and the reel's close has begun, in the
 *   commit that removes the reel. Expo Router 58 says so only then
 *   (`lib/route-removal.ts`); a reel that replaces it clears the flag again in
 *   its own mount effect, which runs after that (`media-zoom.tsx`).
 * - A reel that comes back into view, the creator's page pushed over it popped,
 *   is not closing, whatever a later reel's close left set: reel A, its
 *   creator, reel B, close B, Back drew the rail over reel A (review of #1035,
 *   finding 2).
 * - Nor is the screen beneath it shown, if the reel had hidden it before it
 *   was covered: B's close showed it, and in the same sequence Explore was
 *   drawn under reel A's video and read by TalkBack (the emulator, W6). A reel
 *   covered on its way in leaves the screen to its flight.
 */
export function useZoomReelRoute(navigation: ZoomReelRoute) {
  useEffect(() => {
    let hiddenWhenCovered = false;
    const offRemove = listenForRouteRemoval(navigation, () => {
      setZoomUnderlayHidden(false);
      setZoomReelClosing(true);
    });
    const offBlur = navigation.addListener('blur', () => {
      hiddenWhenCovered = underlayHidden;
    });
    const offFocus = navigation.addListener('focus', () => {
      setZoomReelClosing(false);
      if (hiddenWhenCovered) setZoomUnderlayHidden(true);
      hiddenWhenCovered = false;
    });
    return () => {
      offRemove();
      offBlur();
      offFocus();
    };
  }, [navigation]);
}
