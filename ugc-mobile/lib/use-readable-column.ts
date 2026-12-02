import { readableColumnInset, readableColumnWidth } from './readable-column';
import { useContentFrame } from './use-content-frame';

export interface ReadableColumn {
  /** The column's width: the window's own on a compact window, at most 640 on a wider one. */
  width: number;
  /** What a screen adds to its own side padding to centre its content in the column. 0 on a compact window. */
  inset: number;
}

/**
 * The readable column for the room the screen has now (`lib/readable-column.ts`):
 * the one way a screen of rows and fields keeps them together on a foldable or
 * a tablet. The room is the content frame (`lib/use-content-frame.tsx`): on a
 * tab screen what the navigation leaves beside it, on a pushed screen the
 * window; the kind of column is the window's class, so beside the rail a frame
 * under 600 is still a medium window's. A screen adds `inset` to the side
 * padding it already has, on its
 * scroll content and on any bar of buttons it pins, and sizes anything it
 * measures from that room (a carousel's cards, a photo's widest) from `width`
 * instead. A compact window answers its own width and no inset, so the screen
 * draws on a phone exactly as it did before.
 */
export function useReadableColumn(): ReadableColumn {
  const { width, windowClass } = useContentFrame();
  return { width: readableColumnWidth(width, windowClass), inset: readableColumnInset(width, windowClass) };
}
