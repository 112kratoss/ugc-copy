import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

/**
 * Whether the person folded the sidebar to the icon rail (foldables and tablets
 * plan, W1): the web's "Hide sidebar" (`src/lib/app-shell-sidebar.ts`), kept on
 * the device as the web keeps it in the browser. A window that holds the
 * sidebar (`appShellFor` in `lib/app-shell-layout.ts`, 768pt wide and 480pt
 * tall) draws the rail in its place while this is set; any other window draws
 * what it always draws.
 *
 * The root layout reads it at launch beside the Appearance choice, and the
 * launch splash holds the app back until both are in, so a tablet left with the
 * sidebar folded opens on the rail and never jumps from one to the other.
 */

/** The device's key: what it holds is `folded` or `open`. */
export const SIDEBAR_PREFERENCE_STORAGE_KEY = 'sidebar-preference-v1';

let folded = false;
/** Whether the person chose this session, so a stored choice read late does not undo theirs. */
let chosen = false;
let hydration: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) listener();
}

export function subscribeSidebarPreference(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isSidebarFolded() {
  return folded;
}

/**
 * Restores the stored choice, once. A read that fails, or finds anything but
 * what this module writes, keeps the sidebar open: the app still starts.
 */
export function hydrateSidebarPreference(): Promise<void> {
  if (hydration) return hydration;
  hydration = AsyncStorage.getItem(SIDEBAR_PREFERENCE_STORAGE_KEY)
    .then((stored) => {
      if (chosen) return;
      const next = stored === 'folded';
      if (next === folded) return;
      folded = next;
      notify();
    })
    .catch(() => undefined);
  return hydration;
}

/** Folds the sidebar to the rail, or opens it again, in the same frame; the device keeps it. */
export function setSidebarFolded(next: boolean) {
  chosen = true;
  if (next === folded) return;
  folded = next;
  notify();
  void AsyncStorage.setItem(SIDEBAR_PREFERENCE_STORAGE_KEY, next ? 'folded' : 'open').catch(() => undefined);
}

export function useSidebarFolded() {
  return useSyncExternalStore(subscribeSidebarPreference, isSidebarFolded, isSidebarFolded);
}

/** Test seam: the module holds process state, so a suite has to be able to reset it. */
export function resetSidebarPreferenceForTests(next: { folded?: boolean } = {}) {
  listeners.clear();
  hydration = null;
  chosen = false;
  folded = next.folded ?? false;
}
