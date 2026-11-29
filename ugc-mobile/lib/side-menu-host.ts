import { createContext, useCallback, useContext, useState, useSyncExternalStore } from 'react';

/**
 * Whether the workspace side menu (☰ on Home and Explore) is open, held at the
 * root layout, above every screen, which draws the menu beside the navigator
 * (`RootSideMenu`, app/_layout.tsx).
 *
 * The menu is an RN `Modal`, and on Android a Modal's window lives only as long
 * as its host view is on the window (`ReactModalHostView.onDetachedFromWindow`
 * dismisses it). Any screen that hosts it can take it down:
 * - Drawn inside Home's tab screen, the Profile and Credits rows took it down
 *   with that tab, which react-native-screens detaches at once on Android
 *   (Pixel 9a emulator, 2026-11-03).
 * - Drawn by the tab bar, it survived tab switches but not a push: the tabs
 *   screen is detached once a pushed screen has arrived, so the menu vanished
 *   instead of sliding, and on the owner's S24 at 120 Hz one frame of Home
 *   showed between it and Settings (2026-11-29, after #974).
 * Beside the navigator no navigation detaches it, so it leaves over the
 * arrived screen on both platforms. An earlier root-hosted drawer (11-03) was
 * mounted through the overlay host, which drew it a render late and rebuilt
 * its animated nodes mid-exit; this one is a plain memoised sibling of the
 * Stack, and its nodes are built once per opening (`HomeSideMenu`).
 *
 * Opening and closing go through this store, read by the menu alone with
 * `useSyncExternalStore`, so a ☰ tap renders the menu and nothing else: not
 * the navigators, and not the screen the tap came from.
 */
export interface SideMenuStore {
  isOpen(): boolean;
  open(): void;
  close(): void;
  subscribe(listener: () => void): () => void;
}

export function createSideMenuStore(): SideMenuStore {
  let open = false;
  const listeners = new Set<() => void>();
  const set = (next: boolean) => {
    if (open === next) return;
    open = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    isOpen: () => open,
    open: () => set(true),
    close: () => set(false),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Provided by the root layout, around the navigator and the menu it draws. */
export const SideMenuHostContext = createContext<SideMenuStore | null>(null);

export function useSideMenuHost(): SideMenuStore | null {
  return useContext(SideMenuHostContext);
}

const NO_STORE_SUBSCRIBE = () => () => {};
const CLOSED = () => false;

/** The host's open state; false without a host. */
export function useSideMenuHostOpen(store: SideMenuStore | null): boolean {
  return useSyncExternalStore(
    store ? store.subscribe : NO_STORE_SUBSCRIBE,
    store ? store.isOpen : CLOSED,
    store ? store.isOpen : CLOSED,
  );
}

export interface WorkspaceSideMenuState {
  /** True when the root draws the menu, and the screen must not draw one of its own. */
  hosted: boolean;
  /** Whether the screen's own menu is up: always false while the root draws it. */
  ownMenuVisible: boolean;
  /** Whether the menu is up, wherever it is drawn: read at the moment, as a touch handler does. */
  isOpen: () => boolean;
  open: () => void;
  close: () => void;
}

/**
 * The menu's controls for a screen that offers it. Under the root layout they
 * are the root's store, and the screen draws no menu and does not subscribe:
 * opening and closing it must not render Home, whose render is the app's
 * heaviest and used to land in the middle of ☰ → Settings. Without the root's
 * host (a test rendering a screen alone) the screen keeps its own state and
 * draws the menu itself.
 */
export function useWorkspaceSideMenuState(): WorkspaceSideMenuState {
  const store = useSideMenuHost();
  const [localOpen, setLocalOpen] = useState(false);
  const openLocal = useCallback(() => setLocalOpen(true), []);
  const closeLocal = useCallback(() => setLocalOpen(false), []);
  const isLocalOpen = useCallback(() => localOpen, [localOpen]);
  if (store) {
    return { hosted: true, ownMenuVisible: false, isOpen: store.isOpen, open: store.open, close: store.close };
  }
  return { hosted: false, ownMenuVisible: localOpen, isOpen: isLocalOpen, open: openLocal, close: closeLocal };
}
