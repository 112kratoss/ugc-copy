import { useEffect, useSyncExternalStore } from 'react';

/**
 * `@react-navigation/native`'s entry does not resolve under vitest (its module build imports
 * files without extensions). Suites that care about leaving a screen mock it themselves; this
 * stands in for the rest: a screen that is in focus from its first render, and stays there until
 * a case takes it out with `screenFocus` (another screen pushed over it, then Back).
 */
let focused = true;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const isFocused = () => focused;
const setFocused = (next: boolean) => {
  if (focused === next) return;
  focused = next;
  listeners.forEach((listener) => listener());
};

/**
 * The focus of the screen under test. `blur` and `focus` redraw it, so call them inside `act`;
 * a case that blurs calls `reset` when it ends, since the state outlives a tree.
 */
export const screenFocus = {
  blur: () => setFocused(false),
  focus: () => setFocused(true),
  reset: () => { focused = true; },
};

/** As the library's: the effect runs while the screen is in focus, and its cleanup when it leaves. */
export function useFocusEffect(effect: () => void | (() => void)) {
  const inFocus = useSyncExternalStore(subscribe, isFocused, isFocused);
  useEffect(() => (inFocus ? effect() : undefined), [effect, inFocus]);
}

export function useIsFocused() {
  return useSyncExternalStore(subscribe, isFocused, isFocused);
}
