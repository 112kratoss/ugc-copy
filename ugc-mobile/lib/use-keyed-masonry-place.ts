import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';

import { takeKeyedMasonryResize, takeKeyedMasonryShift, type KeyedMasonryResize } from '@/lib/keyed-masonry-layouts';

/** What the hook needs of a list. FlashList's handle has all of it. */
export type KeyedMasonryList = {
  getAbsoluteLastScrollOffset: () => number;
  scrollToOffset: (params: { offset: number; animated?: boolean }) => void;
  /** Where a tile is in the content, by index; read only after a change of width. */
  getLayout?: (index: number) => { y: number } | undefined;
  /** How far the first tile starts below the top of the content (the header). */
  getFirstItemOffset?: () => number;
};

/** How long the list is still brought to a place its content did not reach at first. */
export const KEYED_MASONRY_PLACE_OWED_MS = 1500;

/** When, after the first scroll, the same scroll is made again unless the list has arrived. */
export const KEYED_MASONRY_PLACE_RETRY_MS = [60, 180, 400, 800];

type Owed = {
  offset: number;
  from: number;
  until: number;
  /**
   * After a change of width: the post kept in place. Its tile is followed as
   * the tiles drawn at the new width are measured, until the reader takes hold
   * of the list or the time runs out, rather than until the list first arrives.
   */
  anchor?: Pick<KeyedMasonryResize, 'anchorIndex' | 'anchorTop'>;
};

/**
 * Brings the native list to where a masonry named with `keyedMasonryData` has
 * moved its own offset to keep the reader's place (posts above the screen gone,
 * or back; a change of the grid's width, when `width` is given, which on a tab
 * screen is its content frame's, `lib/use-content-frame.tsx`). Returns what the
 * list's `onContentSizeChange`, `onScroll` and `onScrollBeginDrag` have to call.
 *
 * The list has already drawn its tiles around that offset in this commit, and
 * the scroll made here lands with them, before the frame is shown. One case
 * needs more: posts coming back near the end of the grid (an Undo) send the
 * list further down than its content, still the shorter one, reaches. Android
 * applies a scroll before the content of the same commit and stops it at the
 * old end, and a scroll made as the content reports its new size did not always
 * take either (Pixel 9a emulator, 2026-11-28). So the scroll stays owed and is
 * made again, at each size the content reports, at each scroll event that
 * leaves the list short of it, and a few times on a clock, until a scroll event
 * says the list is there or somewhere else altogether, the reader takes hold
 * of the list (nothing moves a list under a finger), other data arrives, or
 * the time above runs out.
 *
 * A change of width owes more: the tiles drawn at the new width are measured
 * after the list lands, and with `maintainVisibleContentPosition` off each one
 * that grows above the kept post would move it. So the post is followed, its
 * place read afresh at each new size, until the reader takes hold of the list,
 * the app scrolls it elsewhere, other data arrives, or the time runs out.
 *
 * While the screen is covered on Android the scroll view may take none of
 * them, and `useScrollWithinContent` brings it to the list's offset as the
 * screen returns.
 */
export function useKeyedMasonryPlace(
  listRef: RefObject<KeyedMasonryList | null>,
  data: readonly unknown[],
  width?: number,
) {
  const owed = useRef<Owed | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const widthRef = useRef(width);
  const dataRef = useRef(data);

  useLayoutEffect(() => {
    dataRef.current = data;
  }, [data]);

  const place = useMemo(() => {
    const stop = () => {
      owed.current = null;
      timers.current.forEach(clearTimeout);
      timers.current = [];
    };
    /** Where the owed scroll goes now: for a kept post, wherever its tile starts by now. */
    const target = (due: Owed) => {
      const list = listRef.current;
      if (!due.anchor || !list?.getLayout || !list.getFirstItemOffset) return due.offset;
      const layout = list.getLayout(due.anchor.anchorIndex);
      if (!layout) return due.offset;
      return Math.max(0, layout.y + list.getFirstItemOffset() - due.anchor.anchorTop);
    };
    const bring = () => {
      const due = owed.current;
      if (!due) return;
      if (Date.now() > due.until) {
        stop();
        return;
      }
      due.offset = target(due);
      listRef.current?.scrollToOffset({ offset: due.offset, animated: false });
    };
    const startOwing = (due: Owed) => {
      stop();
      owed.current = due;
      timers.current = KEYED_MASONRY_PLACE_RETRY_MS.map((wait) => setTimeout(bring, wait));
    };
    /** After a change of width: the list moved itself to keep `resize`'s post; the native list follows. */
    const oweResize = (resize: KeyedMasonryResize) => {
      const list = listRef.current;
      if (!list) return;
      const offset = list.getAbsoluteLastScrollOffset();
      startOwing({
        offset,
        from: offset - resize.shift,
        until: Date.now() + KEYED_MASONRY_PLACE_OWED_MS,
        anchor: { anchorIndex: resize.anchorIndex, anchorTop: resize.anchorTop },
      });
      list.scrollToOffset({ offset, animated: false });
    };
    return {
      /** `shift`: how far down the list is being sent to get to `offset`. */
      owe: (offset: number, shift: number) => {
        startOwing({ offset, from: offset - shift, until: Date.now() + KEYED_MASONRY_PLACE_OWED_MS });
      },
      oweResize,
      stop,
      onContentSizeChange: () => {
        // A change of width the window's did not announce (the list's own box
        // resized): its record waits here, and is taken as the content reports it.
        const waiting = owed.current ? null : takeKeyedMasonryResize(dataRef.current);
        if (waiting) oweResize(waiting);
        else bring();
      },
      /** `offset`: where a scroll event says the native list is. */
      onScroll: (offset: number) => {
        const due = owed.current;
        if (!due) return;
        if (due.anchor) {
          // Somewhere neither where it was nor where the post now is: the app's
          // own scroll (to the top, "New posts"), which is not undone.
          const low = Math.min(due.from, due.offset) - 2;
          const high = Math.max(due.from, due.offset) + 2;
          if (offset < low || offset > high) stop();
          else if (Math.abs(offset - due.offset) > 1) bring();
          return;
        }
        // There; or somewhere the cut-short scroll could not have left it, which
        // is a scroll of the app's own (to the top, on a tab's second press or
        // "New posts") or the reader's, and is not undone.
        if (Math.abs(offset - due.offset) <= 1 || offset < due.from - 2 || offset > due.offset + 1) stop();
        else bring();
      },
      onScrollBeginDrag: stop,
    };
  }, [listRef]);

  useLayoutEffect(() => {
    const shift = takeKeyedMasonryShift(data);
    // Other data, and nothing to keep: what the data before it was owed goes with it.
    if (!shift) {
      place.stop();
      return;
    }
    const list = listRef.current;
    if (!list) return;
    const offset = list.getAbsoluteLastScrollOffset();
    if (shift > 0) place.owe(offset, shift);
    else place.stop();
    list.scrollToOffset({ offset, animated: false });
  }, [data, listRef, place]);

  // A new width: FlashList has taken it in its own layout effects, which run
  // before this one, and moved its offset to the kept post (rule 4 in
  // lib/keyed-masonry-layouts.ts).
  useLayoutEffect(() => {
    if (width === undefined || widthRef.current === width) return;
    widthRef.current = width;
    const resize = takeKeyedMasonryResize(data);
    if (resize) place.oweResize(resize);
  }, [width, data, place]);

  // On the way out only: `place` is made again with a new `listRef`, and the
  // scroll just owed must outlive that.
  useEffect(() => () => {
    owed.current = null;
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }, []);

  return place;
}
