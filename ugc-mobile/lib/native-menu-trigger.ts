import type { ViewProps } from 'react-native';

/**
 * Spread on the view around an iOS menu's ••• (`native-menu.ios.tsx`). The •••
 * becomes the touch's responder, so a tap on it opens the menu and nothing
 * else: the press of the card or row it sits on does not fire as well. A
 * scroll view that starts to move still takes the touch over. Becoming the
 * responder costs nothing: the SwiftUI button answers the touch natively.
 *
 * The tap that closes a menu is UIKit's, as it is in a native app: it closes
 * the menu and reaches nothing under it. From 2026-09-27 to 2026-12-11 a
 * shield raised by the tap on the ••• claimed the next touch at the root view,
 * because with the Expo SDK of that time the closing tap also reached React
 * Native and pressed whatever was under the finger (iPhone 17 Pro simulator,
 * 2026-09-27 and 2026-11-05). With SDK 58 (since 2026-12-05) UIKit keeps that
 * tap on the iPhone 17 Pro simulator (iOS 26.4), the iPad Air (iPadOS 26.4)
 * and the iPhone Duo (iOS 27.2, open and folded), and nothing tells the app
 * that a menu has closed, so the shield stayed up and swallowed the next tap
 * instead: the reel's Back beside Details, or the card tapped next, did
 * nothing the first time (logged at the root on the simulators, 2026-12-11).
 * The shield was removed then. Before adding anything like it back, log
 * whether the closing tap reaches the root view on the binary in question.
 */
export const nativeMenuTriggerTouchProps: Pick<ViewProps, 'onStartShouldSetResponder' | 'onResponderTerminationRequest'> = {
  onStartShouldSetResponder: () => true,
  // A scroll view that starts to move takes the touch over.
  onResponderTerminationRequest: () => true,
};
