import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';

import {
  readResizePlaceAnchor,
  resizePlaceOffset,
  type ResizePlaceAnchor,
  type ResizePlaceList,
} from '@/lib/masonry-resize-place';
import { KEYED_MASONRY_PLACE_OWED_MS, KEYED_MASONRY_PLACE_RETRY_MS } from '@/lib/use-keyed-masonry-place';

/** What the hook needs of a list. FlashList's handle has all of it. */
export type ResizePlaceListHandle = ResizePlaceList & {
  scrollToOffset: (params: { offset: number; animated?: boolean }) => void;
};

/**
 * Brings a masonry grid back to the post the reader was looking at when the
 * window's width changes (`lib/masonry-resize-place.ts`). Returns what the
 * list's `onScroll`, `onContentSizeChange` and `onScrollBeginDrag` have to call.
 *
 * The anchor is read at every scroll, while the tiles are still where the
 * reader saw them. FlashList places the tiles for the new width in its own
 * effects, which run before this hook's, so the scroll made here already sees
 * the new places; it is made again as the content reports its new size and a
 * few times on a clock, as `useKeyedMasonryPlace` does, until a scroll event
 * says the list is there, the reader takes hold of the list, or the time runs
 * out. No anchor is read while one is owed: the scroll events of the new width
 * describe the new places, not the post the reader was on.
 */
export function useMasonryResizePlace(
  listRef: RefObject<ResizePlaceListHandle | null>,
  cards: ReadonlyArray<{ id: string }>,
  windowWidth: number,
) {
  const anchor = useRef<ResizePlaceAnchor | null>(null);
  const owed = useRef<{ anchor: ResizePlaceAnchor; until: number } | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const cardsRef = useRef(cards);
  const widthRef = useRef(windowWidth);

  useLayoutEffect(() => {
    cardsRef.current = cards;
  }, [cards]);

  const place = useMemo(() => {
    const stop = () => {
      owed.current = null;
      timers.current.forEach(clearTimeout);
      timers.current = [];
    };
    const target = () => {
      const due = owed.current;
      const list = listRef.current;
      if (!due || !list) return null;
      return resizePlaceOffset(due.anchor, list, cardsRef.current);
    };
    const bring = () => {
      const due = owed.current;
      if (!due) return;
      if (Date.now() > due.until) {
        stop();
        return;
      }
      const offset = target();
      if (offset === null) {
        stop();
        return;
      }
      listRef.current?.scrollToOffset({ offset, animated: false });
    };
    return {
      owe: () => {
        const kept = anchor.current;
        stop();
        if (!kept) return;
        owed.current = { anchor: kept, until: Date.now() + KEYED_MASONRY_PLACE_OWED_MS };
        bring();
        timers.current = KEYED_MASONRY_PLACE_RETRY_MS.map((wait) => setTimeout(bring, wait));
      },
      stop,
      onContentSizeChange: bring,
      /** `offset`: where a scroll event says the native list is. */
      onScroll: (offset: number) => {
        if (owed.current) {
          const due = target();
          if (due === null || Math.abs(offset - due) <= 1) stop();
          return;
        }
        const list = listRef.current;
        if (list) anchor.current = readResizePlaceAnchor(list, cardsRef.current);
      },
      onScrollBeginDrag: stop,
    };
  }, [listRef]);

  useLayoutEffect(() => {
    if (widthRef.current === windowWidth) return;
    widthRef.current = windowWidth;
    place.owe();
  }, [windowWidth, place]);

  // On the way out only, as `useKeyedMasonryPlace` does.
  useEffect(() => () => {
    owed.current = null;
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }, []);

  return place;
}
