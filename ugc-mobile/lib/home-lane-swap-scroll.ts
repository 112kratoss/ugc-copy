/**
 * Where Home's feed stands after the filter row swaps lanes.
 *
 * The feed's `FlashList` used to be keyed by the chip, so choosing a filter
 * unmounted one list and mounted another. That remount had a reason — reusing
 * the list left iOS on the old lane's content offset and could place the first
 * media card above the screen (c9ed4a46a) — but it took the list's header with
 * it, rebuilding the shelf above the filters on every press, and a list mounted
 * fresh starts at the top, so a reader who had scrolled past the shelf got the
 * whole header back: the screen appeared to fall downwards under them.
 *
 * The list is no longer keyed. It stays mounted across a swap, and what the
 * remount was for is done here instead, where it can be said out loud: the
 * swap puts the new lane back where the reader was standing, never
 * deeper than the filter row itself. Scrolled a little, they keep exactly the
 * view they had; scrolled far, the filters come to rest at the top with the
 * new lane's first card directly beneath them. Either way the filter row does
 * not move while being used, which is the whole point of pressing it.
 *
 * Geometry only, so both rules are tested without a list: the component owns
 * the measuring, this owns the arithmetic.
 */

/** A pixel of slack: content heights are fractional, and a rounding error must not cost a restore. */
const SLACK = 1;

export interface LaneSwapOffsetInput {
  /** Where the outgoing lane was scrolled to when the filter was pressed. */
  offset: number;
  /**
   * How deep a swap may ever scroll: the filter row's own `y` inside the list
   * header, which is the offset that brings it to rest just below the top
   * scrim. The header is the top of the content, so that `y` is a content
   * offset already — adding the content's top padding would instead be the
   * offset that takes the row under the scrim, where it is at its strongest.
   */
  chipsTop: number;
}

/**
 * The offset the new lane opens at: where the reader was, clamped to the
 * filter row so the swap never scrolls them deeper into a feed they have not
 * seen. Both numbers come from a live list, so anything not finite means "no
 * opinion" and the lane opens at the top as it always did.
 */
export function homeLaneSwapScrollOffset({ offset, chipsTop }: LaneSwapOffsetInput): number {
  if (!Number.isFinite(offset) || !Number.isFinite(chipsTop)) return 0;
  if (offset <= 0 || chipsTop <= 0) return 0;
  return Math.max(0, Math.min(offset, chipsTop));
}

export interface LaneSwapRestoreInput {
  /** What `homeLaneSwapScrollOffset` asked for, or null once the swap is done with. */
  target: number | null;
  /** The new lane's content height, as the list reports it. */
  contentHeight: number;
  /** The window the list draws into. */
  viewportHeight: number;
  /**
   * Whether the new lane has stopped loading. A lane still fetching its first
   * page is a skeleton a few hundred points tall: restoring onto that lands
   * short and spends the one restore this swap gets.
   */
  laneSettled: boolean;
}

/**
 * Where to scroll now, or null to wait for more content.
 *
 * A fresh lane reports its size several times as its first page lands, so this
 * is asked on each one. It holds out for a content tall enough to honour the
 * target, and settles for the end of a lane that has finished loading shorter
 * than the one before it — a feed of three posts has no deeper place to stand.
 */
export function homeLaneSwapRestoreOffset({
  target,
  contentHeight,
  viewportHeight,
  laneSettled,
}: LaneSwapRestoreInput): number | null {
  if (target === null || !Number.isFinite(target) || target <= 0) return null;
  if (!Number.isFinite(contentHeight) || !Number.isFinite(viewportHeight)) return null;
  if (viewportHeight <= 0) return null;
  const furthest = Math.max(0, contentHeight - viewportHeight);
  if (furthest >= target - SLACK) return target;
  return laneSettled ? furthest : null;
}
