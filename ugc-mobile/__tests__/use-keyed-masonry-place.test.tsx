import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

const taken = vi.hoisted(() => new Map<object, number>());
const resized = vi.hoisted(() => new Map<object, { shift: number; anchorIndex: number; anchorTop: number }>());
vi.mock('@/lib/keyed-masonry-layouts', () => ({
  takeKeyedMasonryShift: (data: object) => {
    const shift = taken.get(data) ?? 0;
    taken.delete(data);
    return shift;
  },
  takeKeyedMasonryResize: (data: object) => {
    const resize = resized.get(data) ?? null;
    resized.delete(data);
    return resize;
  },
}));

import {
  KEYED_MASONRY_PLACE_OWED_MS,
  KEYED_MASONRY_PLACE_RETRY_MS,
  useKeyedMasonryPlace,
  type KeyedMasonryList,
} from '@/lib/use-keyed-masonry-place';

let place!: ReturnType<typeof useKeyedMasonryPlace>;

function Screen({ list, data, width }: { list: KeyedMasonryList; data: readonly unknown[]; width?: number }) {
  place = useKeyedMasonryPlace({ current: list }, data, width);
  return null;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('useKeyedMasonryPlace', () => {
  it('scrolls the native list to the offset the masonry moved to, once per change', () => {
    const list = { getAbsoluteLastScrollOffset: vi.fn(() => 4662), scrollToOffset: vi.fn() };
    const first = ['a', 'b', 'c'];
    let view!: renderer.ReactTestRenderer;
    act(() => {
      view = renderer.create(<Screen list={list} data={first} />);
    });
    expect(list.scrollToOffset).not.toHaveBeenCalled();

    const second = ['a', 'c'];
    taken.set(second, -538);
    act(() => view.update(<Screen list={list} data={second} />));
    expect(list.scrollToOffset).toHaveBeenCalledTimes(1);
    expect(list.scrollToOffset).toHaveBeenCalledWith({ offset: 4662, animated: false });

    act(() => view.update(<Screen list={list} data={second} />));
    expect(list.scrollToOffset).toHaveBeenCalledTimes(1);
  });

  it('leaves the list alone when the masonry kept its offset', () => {
    const list = { getAbsoluteLastScrollOffset: vi.fn(() => 0), scrollToOffset: vi.fn() };
    let view!: renderer.ReactTestRenderer;
    act(() => {
      view = renderer.create(<Screen list={list} data={['a']} />);
    });
    act(() => view.update(<Screen list={list} data={['a', 'b']} />));
    expect(list.scrollToOffset).not.toHaveBeenCalled();
  });

  function undo() {
    vi.useFakeTimers();
    const list = { getAbsoluteLastScrollOffset: vi.fn(() => 7786), scrollToOffset: vi.fn() };
    let view!: renderer.ReactTestRenderer;
    act(() => {
      view = renderer.create(<Screen list={list} data={['a', 'c']} />);
    });
    const back = ['a', 'b', 'c'];
    taken.set(back, 1264);
    act(() => view.update(<Screen list={list} data={back} />));
    expect(list.scrollToOffset).toHaveBeenCalledTimes(1);
    return { list, view };
  }

  it('makes the scroll again until a scroll event says the list is there, when posts coming back sent it further down', () => {
    const { list } = undo();
    // The scroll view stopped the first one at the old end, and says so.
    place.onScroll(6522);
    expect(list.scrollToOffset).toHaveBeenCalledTimes(2);
    place.onContentSizeChange();
    expect(list.scrollToOffset).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(KEYED_MASONRY_PLACE_RETRY_MS[0]);
    expect(list.scrollToOffset).toHaveBeenCalledTimes(4);
    expect(list.scrollToOffset).toHaveBeenLastCalledWith({ offset: 7786, animated: false });

    // There: nothing more is owed, on any signal.
    place.onScroll(7786);
    place.onContentSizeChange();
    place.onScroll(7000);
    vi.advanceTimersByTime(KEYED_MASONRY_PLACE_OWED_MS);
    expect(list.scrollToOffset).toHaveBeenCalledTimes(4);
  });

  it('leaves the list where a scroll of the app\u2019s own took it, and owes nothing to other data', () => {
    const top = undo();
    // To the top: nowhere the cut-short scroll could have left the list.
    place.onScroll(0);
    place.onScroll(6522);
    vi.advanceTimersByTime(KEYED_MASONRY_PLACE_OWED_MS);
    expect(top.list.scrollToOffset).toHaveBeenCalledTimes(1);

    const next = undo();
    act(() => next.view.update(<Screen list={next.list} data={['a', 'b', 'c', 'd']} />));
    place.onScroll(6522);
    vi.advanceTimersByTime(KEYED_MASONRY_PLACE_OWED_MS);
    expect(next.list.scrollToOffset).toHaveBeenCalledTimes(1);
  });

  it('owes nothing once the reader takes hold of the list', () => {
    const { list } = undo();
    place.onScrollBeginDrag();
    place.onScroll(6522);
    place.onContentSizeChange();
    vi.advanceTimersByTime(KEYED_MASONRY_PLACE_OWED_MS);
    expect(list.scrollToOffset).toHaveBeenCalledTimes(1);
  });

  it('stops trying when the time is up, when posts leave, and when the screen goes', () => {
    const first = undo();
    vi.advanceTimersByTime(KEYED_MASONRY_PLACE_OWED_MS + 1);
    const tries = first.list.scrollToOffset.mock.calls.length;
    expect(tries).toBe(1 + KEYED_MASONRY_PLACE_RETRY_MS.length);
    first.list.scrollToOffset.mockClear();
    place.onScroll(6522);
    expect(first.list.scrollToOffset).not.toHaveBeenCalled();

    const second = undo();
    const fewer = ['a', 'c'];
    taken.set(fewer, -1264);
    act(() => second.view.update(<Screen list={second.list} data={fewer} />));
    expect(second.list.scrollToOffset).toHaveBeenCalledTimes(2);
    place.onScroll(6522);
    vi.advanceTimersByTime(KEYED_MASONRY_PLACE_OWED_MS);
    expect(second.list.scrollToOffset).toHaveBeenCalledTimes(2);

    const third = undo();
    act(() => third.view.unmount());
    vi.advanceTimersByTime(KEYED_MASONRY_PLACE_OWED_MS);
    expect(third.list.scrollToOffset).toHaveBeenCalledTimes(1);
  });

  describe('after a change of the window\u2019s width', () => {
    /** Explore folded open: the masonry moved its offset to 3000 to keep post 12 100 below the top. */
    function unfold() {
      vi.useFakeTimers();
      const tile = { y: 2900 };
      const list = {
        getAbsoluteLastScrollOffset: vi.fn(() => 3000),
        scrollToOffset: vi.fn(),
        getLayout: vi.fn(() => tile),
        getFirstItemOffset: () => 200,
      };
      const data = ['a', 'b', 'c'];
      let view!: renderer.ReactTestRenderer;
      act(() => {
        view = renderer.create(<Screen list={list} data={data} width={411} />);
      });
      expect(list.scrollToOffset).not.toHaveBeenCalled();
      resized.set(data, { shift: -800, anchorIndex: 12, anchorTop: 100 });
      act(() => view.update(<Screen list={list} data={data} width={701} />));
      expect(list.scrollToOffset).toHaveBeenCalledTimes(1);
      expect(list.scrollToOffset).toHaveBeenLastCalledWith({ offset: 3000, animated: false });
      return { list, tile, view, data };
    }

    it('scrolls the native list to where the masonry moved, and follows the post while the tiles are measured', () => {
      const { list, tile } = unfold();
      expect(list.getLayout).not.toHaveBeenCalled();
      // A tile above it measured taller at the new width: the post moved down 30.
      tile.y = 2930;
      place.onContentSizeChange();
      expect(list.getLayout).toHaveBeenLastCalledWith(12);
      expect(list.scrollToOffset).toHaveBeenLastCalledWith({ offset: 3030, animated: false });
      // Arriving there does not end it: more tiles are still to be measured.
      place.onScroll(3030);
      tile.y = 2950;
      place.onContentSizeChange();
      expect(list.scrollToOffset).toHaveBeenLastCalledWith({ offset: 3050, animated: false });
      // The reader's finger ends it.
      const calls = list.scrollToOffset.mock.calls.length;
      place.onScrollBeginDrag();
      tile.y = 2990;
      place.onContentSizeChange();
      vi.advanceTimersByTime(KEYED_MASONRY_PLACE_OWED_MS);
      expect(list.scrollToOffset).toHaveBeenCalledTimes(calls);
    });

    it('lets the list go where a scroll of the app\u2019s own took it', () => {
      const { list, tile } = unfold();
      place.onScroll(0);
      tile.y = 2930;
      place.onContentSizeChange();
      vi.advanceTimersByTime(KEYED_MASONRY_PLACE_OWED_MS);
      expect(list.scrollToOffset).toHaveBeenCalledTimes(1);
    });

    it('stops following when other data arrives, and when the time is up', () => {
      const first = unfold();
      act(() => first.view.update(<Screen list={first.list} data={['a', 'b', 'c', 'd']} width={701} />));
      first.tile.y = 2930;
      place.onContentSizeChange();
      vi.advanceTimersByTime(KEYED_MASONRY_PLACE_OWED_MS);
      expect(first.list.scrollToOffset).toHaveBeenCalledTimes(1);

      const second = unfold();
      vi.advanceTimersByTime(KEYED_MASONRY_PLACE_OWED_MS + 1);
      const tries = second.list.scrollToOffset.mock.calls.length;
      expect(tries).toBe(1 + KEYED_MASONRY_PLACE_RETRY_MS.length);
      second.tile.y = 2930;
      place.onContentSizeChange();
      expect(second.list.scrollToOffset).toHaveBeenCalledTimes(tries);
    });

    it('takes a record left waiting at the next size the content reports', () => {
      vi.useFakeTimers();
      const list = {
        getAbsoluteLastScrollOffset: vi.fn(() => 2500),
        scrollToOffset: vi.fn(),
        getLayout: vi.fn(() => ({ y: 2450 })),
        getFirstItemOffset: () => 150,
      };
      const data = ['a', 'b'];
      act(() => {
        renderer.create(<Screen list={list} data={data} width={800} />);
      });
      // The list's own box changed width, the window's did not.
      resized.set(data, { shift: 300, anchorIndex: 4, anchorTop: 100 });
      place.onContentSizeChange();
      expect(list.scrollToOffset).toHaveBeenCalledTimes(1);
      expect(list.scrollToOffset).toHaveBeenLastCalledWith({ offset: 2500, animated: false });
      place.onContentSizeChange();
      expect(list.scrollToOffset).toHaveBeenLastCalledWith({ offset: 2500, animated: false });
      expect(list.getLayout).toHaveBeenLastCalledWith(4);
    });

    it('owes nothing for a width the masonry kept nothing for', () => {
      const list = { getAbsoluteLastScrollOffset: vi.fn(() => 0), scrollToOffset: vi.fn() };
      let view!: renderer.ReactTestRenderer;
      act(() => {
        view = renderer.create(<Screen list={list} data={['a']} width={411} />);
      });
      act(() => view.update(<Screen list={list} data={['a']} width={701} />));
      expect(list.scrollToOffset).not.toHaveBeenCalled();
    });
  });
});
