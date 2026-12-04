import { createContext, useContext } from 'react';

import { NO_SIDE_INSETS, type SideInsets } from './app-shell-layout';

/**
 * The window's side safe-area insets (`SideInsets` in `lib/app-shell-layout.ts`,
 * W8 of the foldables and tablets plan), from the safe-area provider at the
 * root (`SideInsetsProvider`, `lib/side-insets-provider.tsx`) to every screen,
 * sheet and overlay. A screen drawn over the tabs (the reel, a post, a sheet)
 * keeps its controls and text clear of them; the tab screens are kept clear by
 * the tabs layout (`tabSceneMarginLeft`, `tabSceneMarginRight`).
 *
 * Kept apart from the provider, with nothing but React, so a component that
 * reads it needs no safe-area module: drawn without the provider (a focused
 * test) it reads no insets and lays out as on a phone held upright.
 */
export const SideInsetsContext = createContext<SideInsets>(NO_SIDE_INSETS);

/** The window's side insets: none unless the root's provider says otherwise. */
export function useSideInsets(): SideInsets {
  return useContext(SideInsetsContext);
}

/**
 * True under a screen's root that already stands inside the window's side
 * insets (`SideInsetArea`, `components/side-inset-area.tsx`): what is laid out
 * in it is clear of them, so `useScreenSideInsets()` answers none there and a
 * `Screen` inside does not keep clear of them a second time. The window's own
 * insets (`useSideInsets`), which sheets read, are not changed by it.
 *
 * Context reaches into a React Native `Modal` too, whose content spans the
 * window: a `Screen` or a `useScreenSideInsets()` reader inside a Modal opened
 * under a `SideInsetArea` would read none and lay out under the insets.
 * Content drawn in a Modal reads the window's insets (`useSideInsets`), as the
 * sheets and the lightbox do (review of #1034, finding 4).
 */
export const SideInsetsTakenContext = createContext(false);
