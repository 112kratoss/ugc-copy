import type { HomePanes } from './readable-column';

/**
 * Home's thread beside the feed (W4 of the foldables and tablets plan): the
 * rules `HomeCommentsPane` and Home keep without drawing anything. Where the
 * frame holds two panes, a post's comments open in the context rail's place,
 * beside the post; in one pane they are the comments sheet, as on a phone.
 */

/** Where the thread stands beside the feed: the rail's place, from its top down to the window's foot. */
export type HomeCommentsPlace = { left: number; width: number; top: number };

/**
 * The room above the rail's first block, which the thread's top keeps too, so
 * the two start on one line (`HomeContextRail`'s list starts there).
 */
export const HOME_RAIL_TOP_GAP = 10;

/**
 * The thread's place on this frame: none in one pane, where it is the sheet;
 * the rail's place in two. It runs down to the window's foot, where a sheet's
 * keyboard lift is measured from, so the composer rises above the keys as the
 * sheet's does; two panes have no dock at the foot (`tabContentBottomRoom`).
 */
export function homeCommentsPlace(panes: HomePanes, topInset: number): HomeCommentsPlace | null {
  if (panes.panes !== 2) return null;
  return { left: panes.railLeft, width: panes.railWidth, top: topInset + HOME_RAIL_TOP_GAP };
}

/**
 * The feed as the open thread's rule reads it: which lane (its query key, which
 * names the filter and whose feed it is), whether a read of it is under way,
 * how many pages it holds, and the posts Home draws from them.
 */
export type HomeFeedSnapshot = { lane: string; reading: boolean; pageCount: number; postIds: readonly string[] };

export function homeFeedSnapshot(
  laneKey: readonly unknown[],
  reading: boolean,
  pageCount: number | undefined,
  items: ReadonlyArray<{ id: string }>,
): HomeFeedSnapshot {
  return { lane: JSON.stringify(laneKey), reading, pageCount: pageCount ?? 0, postIds: items.map((item) => item.id) };
}

/**
 * Whether the open thread's post left the feed's data: deleted or no longer
 * public, hidden, its creator blocked, or its media found gone. Each of those
 * takes posts out of the pages the lane holds, in place, and adds none
 * (`applyShowcaseFeedLaneChange`, Home's own removals).
 *
 * A read's answer is not the post leaving, though it may leave the post out: a
 * refresh trims the lane to its first page and reads that page afresh, ranked
 * anew, which can come back as the same posts less some (owner's brief: "Pull
 * to refresh keeps it open unless the post is gone"). A read always shows as
 * under way at a render before its answer does, so a change after a snapshot
 * taken while one was under way is read as its answer. Nor is another lane the
 * post leaving, loading or read before (the cache answers a chip in the same
 * render, empty or holding only posts this lane held), nor a page loaded. A
 * post the lane never held, as a thread brought back from sign-in may be, never
 * leaves it. A removal made while a read is under way is not seen, and the
 * thread stays open: the side to be wrong on.
 */
export function homeThreadPostLeftFeed(
  before: HomeFeedSnapshot | null,
  after: HomeFeedSnapshot,
  postId: string,
): boolean {
  if (!before || before.lane !== after.lane || before.reading) return false;
  if (before.pageCount !== after.pageCount) return false;
  if (!before.postIds.includes(postId) || after.postIds.includes(postId)) return false;
  const held = new Set(before.postIds);
  return after.postIds.every((id) => held.has(id));
}
