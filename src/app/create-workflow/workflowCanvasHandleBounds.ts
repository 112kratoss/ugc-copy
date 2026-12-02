import type { ReactFlowState } from '@xyflow/react';

/*
 * React Flow keeps each card's measured size and its points' positions (handle bounds) in its store,
 * and takes in the cards it is handed in an effect that runs after the commit that handed them. When
 * its ResizeObserver measures the cards between that commit and that effect, the effect drops the
 * handle bounds just measured, because the cards it was handed carry no measured size, and the next
 * copy brings the size back without them. React Flow measures a card again only when the card goes
 * from measured to unmeasured, which it never did, so the card stays drawn while a drag from one of
 * its points, or onto one, does nothing until the card changes size. On CI the catalog's answers
 * landed in that gap right after a canvas loaded (#1004's and #1009's E2E runs, 2026-12-02).
 */

type HandleBoundsState = Pick<ReactFlowState, 'nodeLookup' | 'domNode' | 'updateNodeInternals'>;

export type HandleBoundsStore = {
  getState(): HandleBoundsState;
  subscribe(listener: (state: HandleBoundsState) => void): () => void;
};

/** The cards React Flow holds as measured, so draws, while it holds none of their handle bounds. */
export function findDrawnNodesWithoutHandleBounds(nodeLookup: HandleBoundsState['nodeLookup']): string[] {
  const ids: string[] = [];
  for (const node of nodeLookup.values()) {
    if (node.hidden || node.measured?.width === undefined || node.measured?.height === undefined) {
      continue;
    }
    if (!node.internals.handleBounds) {
      ids.push(node.id);
    }
  }
  return ids;
}

/**
 * Measures such a card again as soon as React Flow holds one: in the microtask after the update that
 * left it so, before any press can reach the card. Returns the function that stops watching.
 */
export function restoreDroppedHandleBounds(
  store: HandleBoundsStore,
  schedule: (task: () => void) => void = queueMicrotask,
): () => void {
  let queued = false;

  const restore = () => {
    queued = false;
    const { domNode, nodeLookup, updateNodeInternals } = store.getState();
    const updates: Parameters<HandleBoundsState['updateNodeInternals']>[0] = new Map();
    for (const id of findDrawnNodesWithoutHandleBounds(nodeLookup)) {
      // As React Flow's own useUpdateNodeInternals finds a card.
      const nodeElement = domNode?.querySelector<HTMLDivElement>(`.react-flow__node[data-id="${id}"]`);
      if (nodeElement) {
        updates.set(id, { id, nodeElement, force: true });
      }
    }
    if (updates.size > 0) {
      updateNodeInternals(updates);
    }
  };

  const check = (state: HandleBoundsState) => {
    if (queued || findDrawnNodesWithoutHandleBounds(state.nodeLookup).length === 0) {
      return;
    }
    queued = true;
    schedule(restore);
  };

  check(store.getState());
  return store.subscribe(check);
}
