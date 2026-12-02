import { useWindowDimensions } from 'react-native';

import { readableColumnInset, readableColumnWidth } from './readable-column';

export interface ReadableColumn {
  /** The column's width: the window's own on a compact window, at most 640 on a wider one. */
  width: number;
  /** What a screen adds to its own side padding to centre its content in the column. 0 on a compact window. */
  inset: number;
}

/**
 * The readable column for the window as it is now (`lib/readable-column.ts`):
 * the one way a stack screen of rows and fields keeps them together on a
 * foldable or a tablet. A screen adds `inset` to the side padding it already
 * has, on its scroll content and on any bar of buttons it pins, and sizes
 * anything it measures from the window (a carousel's cards, a photo's widest)
 * from `width` instead. A compact window answers its own width and no inset, so
 * the screen draws on a phone exactly as it did before.
 */
export function useReadableColumn(): ReadableColumn {
  const { width } = useWindowDimensions();
  return { width: readableColumnWidth(width), inset: readableColumnInset(width) };
}
