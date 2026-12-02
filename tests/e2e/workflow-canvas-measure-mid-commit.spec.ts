import { expect, test } from '@playwright/test';

/*
 * React Flow takes in the cards it is handed in an effect that runs after the commit that handed
 * them. When its ResizeObserver measures the cards between that commit and that effect, the effect
 * drops the handle positions just measured, because the cards it was handed carry no measured size.
 * The next copy brings the size back but not the handle positions, and React Flow only measures a
 * card again when the card goes from measured to unmeasured, which it never did. So the cards are
 * drawn, and a drag from one of their points does nothing, until a card changes size.
 *
 * On CI the catalog's answers landed in that gap right after a canvas loaded: #1004's run failed
 * workflow-builder.spec.ts's Seedance 2 drag this way, and #1009's its Kling O3 one (2026-12-02).
 * This spec puts the measurement in the gap on purpose. It holds React Flow's first measurement of
 * the canvas's cards and hands it over in the microtask after the next commit that gives React
 * Flow new cards, which runs before that commit's effects.
 */

const BASE_TIMESTAMP = '2026-03-30T04:00:00.000Z';

// The canvas editor is a chunk only the browser asks for, so the first wait for the canvas also
// covers the dev server compiling it on a cold runner (workflow-run-catalog-revision.spec.ts).
const COLD_EDITOR = { timeout: 45_000 };

type RaceState = 'waiting' | 'held' | 'handed-over-mid-commit';
type Race = { state: RaceState; boundsDropped: boolean };

/** Runs in the page before its scripts. */
function holdFirstCardMeasurementUntilMidCommit() {
  type Fiber = {
    memoizedProps?: Record<string, unknown> | null;
    return: Fiber | null;
    child: Fiber | null;
    sibling: Fiber | null;
  };
  type FlowState = {
    nodes: unknown;
    nodeLookup: Map<string, { id: string; hidden?: boolean; internals?: { handleBounds?: unknown } }>;
  };
  type FlowStore = { getState: () => FlowState; subscribe: (listener: (state: FlowState) => void) => () => void };

  const race: Race = { state: 'waiting', boundsDropped: false };
  (window as unknown as { __canvasMeasureRace: Race }).__canvasMeasureRace = race;
  let heldMeasurement: (() => void) | null = null;

  // Holds the first measurement that includes the canvas's cards; every other one goes through.
  const NativeResizeObserver = window.ResizeObserver;
  window.ResizeObserver = class extends NativeResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      super((entries, observer) => {
        const measuresCards = entries.some((entry) => (entry.target as HTMLElement).dataset?.id === 'video-input-1');
        if (race.state === 'waiting' && measuresCards) {
          heldMeasurement = () => callback(entries, observer);
          race.state = 'held';
          return;
        }
        callback(entries, observer);
      });
    }
  };

  const fiberOf = (element: Element | null): Fiber | null => {
    if (!element) return null;
    const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$'));
    return key ? (element as unknown as Record<string, Fiber>)[key] : null;
  };
  // React Flow's store, from the context its provider gives everything inside the canvas.
  const flowStore = (): FlowStore | null => {
    for (let fiber = fiberOf(document.querySelector('.react-flow__renderer')); fiber; fiber = fiber.return) {
      const value = fiber.memoizedProps?.value as FlowStore | undefined;
      if (value && typeof value.getState === 'function' && value.getState().nodeLookup instanceof Map) return value;
    }
    return null;
  };
  // The nodes a committed tree hands React Flow: the props of the element given both nodes and nodeTypes.
  const handedNodes = (root: Fiber): unknown => {
    const stack: Fiber[] = [root];
    while (stack.length > 0) {
      const fiber = stack.pop()!;
      const props = fiber.memoizedProps;
      if (props && Array.isArray(props.nodes) && props.nodeTypes) return props.nodes;
      if (fiber.sibling) stack.push(fiber.sibling);
      if (fiber.child) stack.push(fiber.child);
    }
    return null;
  };

  // A stand-in for React DevTools' hook. React calls onCommitFiberRoot inside each commit, after
  // the page has changed and before the effects, which run later in a task of their own.
  const renderers = new Map<number, unknown>();
  (window as unknown as { __REACT_DEVTOOLS_GLOBAL_HOOK__: unknown }).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    isDisabled: false,
    supportsFiber: true,
    renderers,
    inject(renderer: unknown) {
      const id = renderers.size + 1;
      renderers.set(id, renderer);
      return id;
    },
    onCommitFiberRoot(_rendererId: number, root: { current: Fiber }) {
      if (race.state !== 'held' || !heldMeasurement) return;
      const store = flowStore();
      const handed = handedNodes(root.current);
      // Only a commit that gives React Flow cards it has not taken in yet.
      if (!store || !handed || handed === store.getState().nodes) return;
      const handOver = heldMeasurement;
      heldMeasurement = null;
      race.state = 'handed-over-mid-commit';
      // Records that the race happened: React Flow took the measurement in, then dropped the
      // handle bounds it gave a card while still drawing it.
      const hadBounds = new Set<string>();
      store.subscribe((state) => {
        for (const node of state.nodeLookup.values()) {
          if (node.internals?.handleBounds) hadBounds.add(node.id);
          else if (hadBounds.has(node.id) && !node.hidden) race.boundsDropped = true;
        }
      });
      queueMicrotask(handOver);
    },
    onPostCommitFiberRoot() {},
    onCommitFiberUnmount() {},
    onScheduleFiberRoot() {},
    checkDCE() {},
  };
}

test('a card measured between a commit and React Flow taking it in still connects from its point', async ({ context, page }) => {
  // Room for the cold editor's wait above the config's 60 s per test: with the suite sharded by
  // test, this can be the first in its shard to open the canvas.
  test.setTimeout(120_000);
  const idle = { status: 'idle', generationId: null, outputUrl: null, error: null, cost: null, updatedAt: null };
  const canvas = {
    id: 'canvas-measure-mid-commit',
    title: 'Measured mid-commit',
    created_at: BASE_TIMESTAMP,
    updated_at: BASE_TIMESTAMP,
    revision: 0,
    graph: {
      version: 1,
      viewport: { x: 0, y: 0, zoom: 0.85 },
      nodes: [
        {
          id: 'image-input-1',
          type: 'image-input',
          position: { x: 80, y: 40 },
          draggable: true,
          data: { title: 'Your photo', subtitle: 'Upload or connect image', imageUrl: null, storagePath: null, runState: idle },
        },
        {
          id: 'video-input-1',
          type: 'video-input',
          position: { x: 80, y: 320 },
          draggable: true,
          data: { title: 'Transition video', subtitle: 'Upload or connect video', videoUrl: null, storagePath: null, runState: idle },
        },
        {
          id: 'video-generate-1',
          type: 'video-generate',
          position: { x: 520, y: 120 },
          draggable: true,
          data: {
            title: 'Video generator',
            subtitle: 'Seedance 2',
            model: 'seedance-2',
            aspectRatio: '9:16',
            duration: 5,
            resolution: '480p',
            sound: false,
            runState: idle,
          },
        },
      ],
      edges: [],
    },
  };

  await context.addCookies([{ name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' }]);
  await page.route('**/api/workflow-canvases', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        canvases: [{ id: canvas.id, title: canvas.title, updated_at: canvas.updated_at, revision: canvas.revision }],
      }),
    });
  });
  await page.route('**/api/workflow-canvases/*', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ canvas }) });
  });
  // The catalog's answers re-hand the cards to React Flow. They wait until the cards' first
  // measurement is held, so that a commit giving React Flow new cards comes while it is.
  let releaseCatalog = () => {};
  const catalogReleased = new Promise<void>((resolve) => {
    releaseCatalog = resolve;
  });
  await page.route('**/api/model-catalog/v1/**', async (route) => {
    await catalogReleased;
    await route.continue();
  });
  await page.addInitScript(holdFirstCardMeasurementUntilMidCommit);
  // Compiles the catalog's routes before they are timed: `page.request` is not routed through the
  // hold above, and a request that does not name a revision is enough to compile its route.
  for (const path of ['current', 'models', 'details']) {
    await page.request.get(`/api/model-catalog/v1/${path}?platform=web`, { timeout: 0 });
  }

  await page.goto(`/create-workflow?canvas=${canvas.id}`);

  const race = () => page.evaluate(() => (
    (window as unknown as { __canvasMeasureRace?: Race }).__canvasMeasureRace ?? null
  ));
  await expect.poll(async () => (await race())?.state, COLD_EDITOR).not.toBe('waiting');
  releaseCatalog();
  await expect.poll(async () => (await race())?.state, COLD_EDITOR).toBe('handed-over-mid-commit');
  // The race happened in this run: without it the drag below proves nothing.
  await expect.poll(async () => (await race())?.boundsDropped, COLD_EDITOR).toBe(true);

  const step = page.locator('.react-flow__node[data-id="video-generate-1"]');
  const point = (nodeId: string, handleId: string) => page.locator(
    `.react-flow__node[data-id="${nodeId}"] .react-flow__handle[data-handleid="${handleId}"]`,
  );
  await expect(step.getByText('VIDEOS', { exact: true })).toBeVisible();
  await expect(point('video-generate-1', 'reference-video')).toHaveCSS('opacity', '1');

  const start = await point('video-input-1', 'video').boundingBox();
  const end = await point('video-generate-1', 'reference-video').boundingBox();
  expect(start).not.toBeNull();
  expect(end).not.toBeNull();
  await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
  await page.mouse.down();
  await page.mouse.move(end!.x + end!.width / 2, end!.y + end!.height / 2, { steps: 12 });
  await page.mouse.up();

  await expect(page.locator('.react-flow__edge[aria-label^="Edge from video-input-1 to video-generate-1"]')).toHaveCount(1);
});
