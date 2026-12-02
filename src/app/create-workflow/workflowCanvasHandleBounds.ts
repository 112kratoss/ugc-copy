import type { ReactFlowState } from '@xyflow/react';

/*
 * React Flow keeps each card's measured size and its points' positions (handle bounds) in its store,
 * and takes in the cards it is handed in an effect that runs after the commit that handed them. When
 * its ResizeObserver measures the cards between that commit and that effect, the effect drops the
 * handle bounds just measured, because the cards it was handed carry no measured size. React Flow
 * measures a card again only once it has drawn the card measured, which it never did here, so:
 * - when the app then hands back a measured copy, the card is drawn while a drag from one of its
 *   points, or onto one, does nothing (#1004's and #1009's E2E runs on CI, 2026-12-02, where the
 *   catalog's answers landed in that gap right after a canvas loaded);
 * - when it does not, as on a read-only canvas, which takes in no size change, the card stays hidden.
 * Either lasts until the card changes size.
 */

type HandleBoundsState = Pick<ReactFlowState, 'domNode' | 'fitViewQueued' | 'nodeLookup' | 'updateNodeInternals'>;

export type HandleBoundsStore = {
  getState(): HandleBoundsState;
  subscribe(listener: (state: HandleBoundsState) => void): () => void;
};

/**
 * The cards to measure again: the ones React Flow draws (holds measured) without handle bounds, and
 * the ones it has measured before and now holds without a size. React Flow measures the latter again
 * itself only when it drew them measured in between, so measuring them here is at worst the same
 * measurement made earlier. They are left alone while React Flow waits to fit the view to the cards,
 * which it does with all of them measured at once.
 */
export function findNodesToMeasureAgain(state: HandleBoundsState, measuredBefore: ReadonlySet<string>): string[] {
  const ids: string[] = [];
  for (const node of state.nodeLookup.values()) {
    if (node.hidden || node.internals.handleBounds) {
      continue;
    }
    const drawn = node.measured?.width !== undefined && node.measured?.height !== undefined;
    if (drawn || (measuredBefore.has(node.id) && !state.fitViewQueued)) {
      ids.push(node.id);
    }
  }
  return ids;
}

/**
 * Measures those cards again as soon as React Flow holds one: in the microtask after the update that
 * left it so, before any press can reach the card. Returns the function that stops watching.
 */
export function restoreDroppedHandleBounds(
  store: HandleBoundsStore,
  schedule: (task: () => void) => void = queueMicrotask,
): () => void {
  const measuredBefore = new Set<string>();
  let queued = false;

  const remember = ({ nodeLookup }: HandleBoundsState) => {
    for (const id of measuredBefore) {
      if (!nodeLookup.has(id)) {
        measuredBefore.delete(id);
      }
    }
    for (const node of nodeLookup.values()) {
      if (node.internals.handleBounds) {
        measuredBefore.add(node.id);
      }
    }
  };

  const restore = () => {
    queued = false;
    const state = store.getState();
    const updates: Parameters<HandleBoundsState['updateNodeInternals']>[0] = new Map();
    for (const id of findNodesToMeasureAgain(state, measuredBefore)) {
      // As React Flow's own useUpdateNodeInternals finds a card.
      const nodeElement = state.domNode?.querySelector<HTMLDivElement>(`.react-flow__node[data-id="${id}"]`);
      if (nodeElement) {
        updates.set(id, { id, nodeElement, force: true });
      }
    }
    if (updates.size > 0) {
      state.updateNodeInternals(updates);
    }
  };

  const check = (state: HandleBoundsState) => {
    remember(state);
    if (queued || findNodesToMeasureAgain(state, measuredBefore).length === 0) {
      return;
    }
    queued = true;
    schedule(restore);
  };

  check(store.getState());
  return store.subscribe(check);
}
