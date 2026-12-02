import { describe, expect, it, vi } from 'vitest';

import {
  findNodesToMeasureAgain,
  restoreDroppedHandleBounds,
  type HandleBoundsStore,
} from '@/app/create-workflow/workflowCanvasHandleBounds';

type HandleBoundsState = ReturnType<HandleBoundsStore['getState']>;
type NodeLookup = HandleBoundsState['nodeLookup'];
type NodeUpdates = Parameters<HandleBoundsState['updateNodeInternals']>[0];

type FakeNode = {
  id: string;
  hidden?: boolean;
  measured?: { width?: number; height?: number };
  internals: { handleBounds?: { source: null; target: null } };
};

/** Drawn, with its handle bounds: what React Flow holds after measuring a card. */
const measured = (id: string): FakeNode => ({
  id,
  measured: { width: 240, height: 120 },
  internals: { handleBounds: { source: null, target: null } },
});
/** Drawn without handle bounds: React Flow dropped them and then took in a measured copy. */
const drawnWithoutBounds = (id: string): FakeNode => ({ id, measured: { width: 240, height: 120 }, internals: {} });
/** Held without a size: a card React Flow has not measured, or one it took in unmeasured again. */
const unmeasured = (id: string): FakeNode => ({ id, measured: { width: undefined, height: undefined }, internals: {} });

function lookupOf(nodes: FakeNode[]): NodeLookup {
  return new Map(nodes.map((node) => [node.id, node])) as unknown as NodeLookup;
}

function stateOf(nodes: FakeNode[], fitViewQueued = false): HandleBoundsState {
  return { nodeLookup: lookupOf(nodes), fitViewQueued } as unknown as HandleBoundsState;
}

/** A stand-in for React Flow's store, with a card element for each id in `elementIds`. */
function fakeFlow(nodes: FakeNode[], elementIds = nodes.map((node) => node.id)) {
  const domNode = document.createElement('div');
  for (const id of elementIds) {
    const element = document.createElement('div');
    element.className = 'react-flow__node';
    element.dataset.id = id;
    domNode.append(element);
  }
  const listeners = new Set<(state: HandleBoundsState) => void>();
  const emit = () => listeners.forEach((listener) => listener(state));
  // React Flow measures each card it is asked to: a size and handle bounds.
  const updateNodeInternals = vi.fn((updates: NodeUpdates) => {
    for (const id of updates.keys()) {
      const node = state.nodeLookup.get(id) as unknown as FakeNode | undefined;
      if (node) {
        node.measured = { width: 240, height: 120 };
        node.internals.handleBounds = { source: null, target: null };
      }
    }
    emit();
  });
  let state = {
    nodeLookup: lookupOf(nodes),
    domNode,
    fitViewQueued: false,
    updateNodeInternals,
  } as unknown as HandleBoundsState;
  const store: HandleBoundsStore = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  /** React Flow takes in new cards (and may have a fit of the view waiting). */
  const takeIn = (next: FakeNode[], fitViewQueued = false) => {
    state = { ...state, nodeLookup: lookupOf(next), fitViewQueued };
    emit();
  };
  return { domNode, store, takeIn, updateNodeInternals };
}

function manualSchedule() {
  const tasks: Array<() => void> = [];
  return {
    schedule: (task: () => void) => tasks.push(task),
    run: () => tasks.splice(0).forEach((task) => task()),
    get pending() {
      return tasks.length;
    },
  };
}

describe('findNodesToMeasureAgain', () => {
  it('names the cards React Flow draws without handle bounds, and the ones it measured before and holds without a size', () => {
    const state = stateOf([
      drawnWithoutBounds('video-input-1'),
      measured('image-input-1'),
      unmeasured('video-generate-1'),
      unmeasured('new-card'),
      { ...drawnWithoutBounds('note-1'), hidden: true },
      { ...unmeasured('hidden-before'), hidden: true },
      { id: 'half-measured', measured: { width: 240 }, internals: {} },
    ]);
    const measuredBefore = new Set(['video-generate-1', 'hidden-before', 'image-input-1']);

    expect(findNodesToMeasureAgain(state, measuredBefore)).toEqual(['video-input-1', 'video-generate-1']);
  });

  it('leaves cards it measured before to React Flow while a fit of the view waits for them', () => {
    const state = stateOf([drawnWithoutBounds('video-input-1'), unmeasured('video-generate-1')], true);

    expect(findNodesToMeasureAgain(state, new Set(['video-generate-1']))).toEqual(['video-input-1']);
  });
});

describe('restoreDroppedHandleBounds', () => {
  it('measures a card drawn without handle bounds again, once, in the task after the update', () => {
    const flow = fakeFlow([measured('image-input-1'), unmeasured('video-input-1')]);
    const tasks = manualSchedule();
    restoreDroppedHandleBounds(flow.store, tasks.schedule);
    expect(tasks.pending).toBe(0);

    // React Flow took in a measured copy after it dropped the bounds it had just measured.
    flow.takeIn([measured('image-input-1'), drawnWithoutBounds('video-input-1')]);
    flow.takeIn([measured('image-input-1'), drawnWithoutBounds('video-input-1')]);
    expect(tasks.pending).toBe(1);
    expect(flow.updateNodeInternals).not.toHaveBeenCalled();

    tasks.run();
    expect(flow.updateNodeInternals).toHaveBeenCalledTimes(1);
    const updates = flow.updateNodeInternals.mock.calls[0]![0];
    expect([...updates.keys()]).toEqual(['video-input-1']);
    expect(updates.get('video-input-1')).toEqual({
      id: 'video-input-1',
      nodeElement: flow.domNode.querySelector('[data-id="video-input-1"]'),
      force: true,
    });
    // Measured again, the card has its bounds, so nothing more is scheduled.
    expect(tasks.pending).toBe(0);
  });

  it('measures a card React Flow measured, then took in without a size, again', () => {
    const flow = fakeFlow([unmeasured('video-input-1')]);
    const tasks = manualSchedule();
    restoreDroppedHandleBounds(flow.store, tasks.schedule);

    flow.takeIn([measured('video-input-1')]);
    // The copy taken in after that measurement carries no size, and nothing hands back a measured one.
    flow.takeIn([unmeasured('video-input-1')]);
    expect(tasks.pending).toBe(1);

    tasks.run();
    expect(flow.updateNodeInternals).toHaveBeenCalledTimes(1);
    expect([...flow.updateNodeInternals.mock.calls[0]![0].keys()]).toEqual(['video-input-1']);
  });

  it('leaves a card it has not measured yet, a hidden card, and a fit of the view in waiting, to React Flow', () => {
    const flow = fakeFlow([unmeasured('video-input-1'), { ...drawnWithoutBounds('note-1'), hidden: true }]);
    const tasks = manualSchedule();
    restoreDroppedHandleBounds(flow.store, tasks.schedule);
    flow.takeIn([unmeasured('video-input-1'), { ...drawnWithoutBounds('note-1'), hidden: true }]);

    flow.takeIn([measured('video-input-1')]);
    flow.takeIn([unmeasured('video-input-1')], true);

    expect(tasks.pending).toBe(0);
    expect(flow.updateNodeInternals).not.toHaveBeenCalled();
  });

  it('forgets a card that left the canvas, so a new card of the same id is React Flow’s to measure first', () => {
    const flow = fakeFlow([measured('video-input-1')]);
    const tasks = manualSchedule();
    restoreDroppedHandleBounds(flow.store, tasks.schedule);

    flow.takeIn([]);
    flow.takeIn([unmeasured('video-input-1')]);
    expect(tasks.pending).toBe(0);
  });

  it('restores a card already drawn without handle bounds when it starts watching', () => {
    const flow = fakeFlow([drawnWithoutBounds('video-input-1')]);
    const tasks = manualSchedule();
    restoreDroppedHandleBounds(flow.store, tasks.schedule);

    tasks.run();
    expect(flow.updateNodeInternals).toHaveBeenCalledTimes(1);
  });

  it('asks nothing of React Flow for a card that is not on the canvas', () => {
    const flow = fakeFlow([drawnWithoutBounds('video-input-1')], []);
    const tasks = manualSchedule();
    restoreDroppedHandleBounds(flow.store, tasks.schedule);

    tasks.run();
    expect(flow.updateNodeInternals).not.toHaveBeenCalled();
  });

  it('stops watching when told to', () => {
    const flow = fakeFlow([measured('video-input-1')]);
    const tasks = manualSchedule();
    const stop = restoreDroppedHandleBounds(flow.store, tasks.schedule);
    stop();

    flow.takeIn([drawnWithoutBounds('video-input-1')]);
    expect(tasks.pending).toBe(0);
  });
});
