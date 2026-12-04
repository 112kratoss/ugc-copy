import { type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { SideInsetsTakenContext } from '@/lib/side-insets-context';
import { useScreenSideInsets } from '@/lib/use-content-frame';

/**
 * A pushed screen's root that stands inside the window's side safe-area
 * insets (W8 of the foldables and tablets plan; the review of #1032, finding
 * 1): its ground runs under them, and its header, panes, bars and rows are laid
 * out in the room between them. Under it `useScreenSideInsets()` answers none,
 * so a `Screen` or a bar inside does not keep clear of them a second time, and
 * the readable column (`useReadableColumn`) is centred in the room it reads.
 *
 * `style` is the root's own (its flex and its ground), with no horizontal
 * padding of its own: the area's padding is the insets. Where the screen keeps
 * clear of nothing (a phone held upright, a scene already inside the insets) it
 * is the root's own view with the root's own style, so the page draws as it
 * did. A child placed absolutely stands against the whole window, as a
 * backdrop may; one that holds controls keeps clear of the insets itself.
 * Sheets read the window's insets (`useSideInsets`), which this leaves alone.
 */
export function SideInsetArea({
  style,
  testID,
  children,
}: {
  style?: StyleProp<ViewStyle>;
  testID?: string;
  children: ReactNode;
}) {
  const sides = useScreenSideInsets();
  const inside = sides.left > 0 || sides.right > 0
    ? { paddingLeft: sides.left, paddingRight: sides.right }
    : null;
  return (
    <SideInsetsTakenContext.Provider value>
      <View testID={testID} style={inside ? [style, inside] : style}>
        {children}
      </View>
    </SideInsetsTakenContext.Provider>
  );
}
