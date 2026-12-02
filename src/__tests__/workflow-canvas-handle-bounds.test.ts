import { describe, expect, it, vi } from 'vitest';

import {
  findDrawnNodesWithoutHandleBounds,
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

const drawn = (id: string): FakeNode => ({ id, measured: { width: 240, height: 120 }, internals: {} });
const drawnWithBounds = (id: string): FakeNode => ({
  id,
  measured: { width: 240, height: 120 },
  internals: { handleBounds: { source: null, target: null } },
});
const unmeasured = (id: string): FakeNode => ({ id, measured: { width: undefined, height: undefined }, internals: {} });

function lookupOf(nodes: FakeNode[]): NodeLookup {
  return new Map(nodes.map((node) => [node.id, node])) as unknown as NodeLookup;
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
  // React Flow measures each card it is asked to and keeps its handle bounds.
  const updateNodeInternals = vi.fn((updates: NodeUpdates) => {
    for (const id of updates.keys()) {
      const node = state.nodeLookup.get(id) as unknown as FakeNode | undefined;
      if (node) node.internals.handleBounds = { source: null, target: null };
    }
    emit();
  });
  let state = { nodeLookup: lookupOf(nodes), domNode, updateNodeInternals } as unknown as HandleBoundsState;
  const store: HandleBoundsStore = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const takeIn = (next: FakeNode[]) => {
    state = { ...state, nodeLookup: lookupOf(next) };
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

describe('findDrawnNodesWithoutHandleBounds', () => {
  it('names the cards React Flow draws while it holds none of their handle bounds', () => {
    const lookup = lookupOf([
      drawn('video-input-1'),
      drawnWithBounds('image-input-1'),
      unmeasured('video-generate-1'),
      { ...drawn('note-1'), hidden: true },
      { id: 'half-measured', measured: { width: 240 }, internals: {} },
      { id: 'never-measured', internals: {} },
    ]);

    expect(findDrawnNodesWithoutHandleBounds(lookup)).toEqual(['video-input-1']);
  });
});

describe('restoreDroppedHandleBounds', () => {
  it('measures a card drawn without handle bounds again, once, in the task after the update', () => {
    const flow = fakeFlow([drawnWithBounds('image-input-1'), unmeasured('video-input-1')]);
    const tasks = manualSchedule();
    restoreDroppedHandleBounds(flow.store, tasks.schedule);
    expect(tasks.pending).toBe(0);

    // React Flow takes in a measured copy after it dropped the bounds it had just measured.
    flow.takeIn([drawnWithBounds('image-input-1'), drawn('video-input-1')]);
    flow.takeIn([drawnWithBounds('image-input-1'), drawn('video-input-1')]);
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
    expect(findDrawnNodesWithoutHandleBounds(flow.store.getState().nodeLookup)).toEqual([]);
    expect(tasks.pending).toBe(0);
  });

  it('restores a card already drawn without handle bounds when it starts watching', () => {
    const flow = fakeFlow([drawn('video-input-1')]);
    const tasks = manualSchedule();
    restoreDroppedHandleBounds(flow.store, tasks.schedule);

    tasks.run();
    expect(flow.updateNodeInternals).toHaveBeenCalledTimes(1);
  });

  it('leaves cards React Flow is still measuring for the first time, and hidden cards, to React Flow', () => {
    const flow = fakeFlow([unmeasured('video-input-1'), { ...drawn('note-1'), hidden: true }]);
    const tasks = manualSchedule();
    restoreDroppedHandleBounds(flow.store, tasks.schedule);
    flow.takeIn([unmeasured('video-input-1'), { ...drawn('note-1'), hidden: true }]);

    expect(tasks.pending).toBe(0);
    expect(flow.updateNodeInternals).not.toHaveBeenCalled();
  });

  it('asks nothing of React Flow for a card that is not on the canvas', () => {
    const flow = fakeFlow([drawn('video-input-1')], []);
    const tasks = manualSchedule();
    restoreDroppedHandleBounds(flow.store, tasks.schedule);

    tasks.run();
    expect(flow.updateNodeInternals).not.toHaveBeenCalled();
  });

  it('stops watching when told to', () => {
    const flow = fakeFlow([drawnWithBounds('video-input-1')]);
    const tasks = manualSchedule();
    const stop = restoreDroppedHandleBounds(flow.store, tasks.schedule);
    stop();

    flow.takeIn([drawn('video-input-1')]);
    expect(tasks.pending).toBe(0);
  });
});
