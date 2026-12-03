import { useEffect } from 'react';

/**
 * `@react-navigation/native`'s entry does not resolve under vitest (its module build imports
 * files without extensions). Suites that care about focus mock it themselves; this stands in for
 * the rest: a screen that is in focus from its first render and never leaves it.
 */
export function useFocusEffect(effect: () => void | (() => void)) {
  useEffect(effect, [effect]);
}

export function useIsFocused() {
  return true;
}
