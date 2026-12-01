import { expect, test } from '@playwright/test';

const BASE_TIMESTAMP = '2026-03-30T04:00:00.000Z';
const UPDATED_TIMESTAMP = '2026-03-30T04:01:00.000Z';

function createStarterCanvas() {
  const promptId = 'text-input-1';
  const imageInputId = 'image-input-1';
  const imageGeneratorId = 'image-generate-1';
  const videoGeneratorId = 'video-generate-1';
  const motionControlId = 'motion-generate-1';
  const noteId = 'note-1';

  return {
    id: 'canvas-1',
    title: 'Workflow canvas',
    created_at: BASE_TIMESTAMP,
    updated_at: BASE_TIMESTAMP,
    revision: 0,
    graph: {
      version: 1,
      viewport: {
        x: 0,
        y: 0,
        zoom: 0.85,
      },
      nodes: [
        {
          id: promptId,
          type: 'text-input',
          position: { x: 120, y: 140 },
          draggable: true,
          data: {
            title: 'Prompt',
            subtitle: 'Text input',
            text: 'UGC creator in a warmly lit room introducing the product and landing a strong CTA.',
            runState: {
              status: 'idle',
              generationId: null,
              outputUrl: null,
              error: null,
              cost: null,
              updatedAt: null,
            },
          },
        },
        {
          id: imageInputId,
          type: 'image-input',
          position: { x: 120, y: 360 },
          draggable: true,
          data: {
            title: 'Image input',
            subtitle: 'Upload or connect image',
            imageUrl: null,
            storagePath: null,
            runState: {
              status: 'idle',
              generationId: null,
              outputUrl: null,
              error: null,
              cost: null,
              updatedAt: null,
            },
          },
        },
        {
          id: videoGeneratorId,
          type: 'video-generate',
          position: { x: 460, y: 320 },
          draggable: true,
          data: {
            title: 'Video generator',
            subtitle: 'Kling / Seedance / Veo',
            model: 'kling-3.0-video',
            aspectRatio: '9:16',
            duration: 5,
            mode: 'std',
            sound: false,
            resolution: '720p',
            fixedLens: false,
            runState: {
              status: 'idle',
              generationId: null,
              outputUrl: null,
              error: null,
              cost: null,
              updatedAt: null,
            },
          },
        },
        {
          id: imageGeneratorId,
          type: 'image-generate',
          position: { x: 460, y: 120 },
          draggable: true,
          data: {
            title: 'Image generator',
            subtitle: 'Nano Banana',
            model: 'nano-banana-2',
            aspectRatio: '9:16',
            resolution: '1K',
            outputFormat: 'jpg',
            googleSearch: false,
            runState: {
              status: 'idle',
              generationId: null,
              outputUrl: null,
              error: null,
              cost: null,
              updatedAt: null,
            },
          },
        },
        {
          id: motionControlId,
          type: 'motion-generate',
          position: { x: 840, y: 320 },
          draggable: true,
          data: {
            title: 'Motion control',
            subtitle: 'Character motion transfer',
            model: 'kling-3.0',
            mode: '720p',
            characterOrientation: 'video',
            runState: {
              status: 'idle',
              generationId: null,
              outputUrl: null,
              error: null,
              cost: null,
              updatedAt: null,
            },
          },
        },
        {
          id: noteId,
          type: 'note',
          position: { x: 120, y: 580 },
          draggable: true,
          data: {
            title: 'Note',
            subtitle: 'Canvas note',
            text: 'Starter template: prompt can branch into image and video generation. Image output can feed the video generator for first-frame setups.',
            runState: {
              status: 'idle',
              generationId: null,
              outputUrl: null,
              error: null,
              cost: null,
              updatedAt: null,
            },
          },
        },
      ],
      edges: [
        {
          id: `${promptId}:text->${imageGeneratorId}:prompt`,
          source: promptId,
          target: imageGeneratorId,
          sourceHandle: 'text',
          targetHandle: 'prompt',
        },
        {
          id: `${promptId}:text->${videoGeneratorId}:prompt`,
          source: promptId,
          target: videoGeneratorId,
          sourceHandle: 'text',
          targetHandle: 'prompt',
        },
        {
          id: `${imageInputId}:image->${videoGeneratorId}:reference-image`,
          source: imageInputId,
          target: videoGeneratorId,
          sourceHandle: 'image',
          targetHandle: 'reference-image',
        },
        {
          id: `${videoGeneratorId}:video->${motionControlId}:reference-video`,
          source: videoGeneratorId,
          target: motionControlId,
          sourceHandle: 'video',
          targetHandle: 'reference-video',
        },
        {
          id: `${imageInputId}:image->${motionControlId}:reference-image`,
          source: imageInputId,
          target: motionControlId,
          sourceHandle: 'image',
          targetHandle: 'reference-image',
        },
      ],
    },
  };
}

test.describe('workflow builder smoke tests', () => {
  test('serves the real version endpoint without caching it', async ({ request }) => {
    const response = await request.get('/api/app-version');

    expect(response.ok()).toBe(true);
    expect(response.headers()['cache-control']).toContain('no-store');
    await expect(response.json()).resolves.toMatchObject({
      buildId: expect.any(String),
    });
  });

  test('redirects unauthenticated visitors to login', async ({ page }) => {
    // `next dev` compiles /login when it is first asked for, and again after
    // dropping it for a minute unused, so the redirect's load of /login could
    // wait out a compile inside the 10-second toHaveURL below; on CI's runner it
    // did (Quality run 39339854631). Asking for the page right before the wait
    // compiles it first; earlier (beforeAll, globalSetup) it may be dropped again.
    // `page.request` keeps the page's trace and cookies; `timeout: 0` leaves the
    // compile to the test's own timeout. See .claude/rules/e2e.md.
    await page.request.get('/login', { timeout: 0 });
    await page.goto('/create-workflow');
    await expect(page).toHaveURL(/\/login\?returnUrl=%2Fcreate-workflow/);
  });

  test('loads a legacy workflow, normalizes it, and saves title edits', async ({ context, page }) => {
    const canvas = createStarterCanvas();
    const savePayloads: Array<{ title?: string }> = [];
    let listRequestCount = 0;
    let detailRequestCount = 0;

    await context.addCookies([
      {
        name: 'e2e-auth',
        value: 'workflow-user',
        url: 'http://127.0.0.1:3100',
      },
    ]);

    await page.route('**/api/workflow-canvases', async (route) => {
      const method = route.request().method();

      if (method === 'GET') {
        listRequestCount += 1;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            canvases: [{
              id: canvas.id,
              title: canvas.title,
              updated_at: canvas.updated_at,
              revision: canvas.revision,
            }],
          }),
        });
        return;
      }

      if (method === 'POST') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ canvas }),
        });
        return;
      }

      await route.continue();
    });

    await page.route('**/api/workflow-canvases/*', async (route) => {
      const method = route.request().method();

      if (method === 'GET') {
        detailRequestCount += 1;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ canvas }),
        });
        return;
      }

      if (method === 'PATCH') {
        const payload = route.request().postDataJSON() as { title?: string };
        savePayloads.push(payload);
        canvas.title = payload.title ?? canvas.title;
        canvas.updated_at = UPDATED_TIMESTAMP;
        canvas.revision += 1;

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ canvas }),
        });
        return;
      }

      await route.continue();
    });

    await page.goto(`/create-workflow?canvas=${canvas.id}`);
    await expect.poll(() => listRequestCount).toBe(1);
    await expect.poll(() => detailRequestCount).toBeGreaterThan(0);

    const videoGeneratorNode = page.getByText('Video generator', { exact: true }).first();

    await expect(page.getByText('Workflow Canvas', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('textbox').first()).toHaveValue('Workflow canvas');
    await expect(videoGeneratorNode).toBeVisible();
    await expect(page.getByText('Fixed asset', { exact: true })).toBeVisible();

    const siteNavbarBox = await page.getByRole('banner').boundingBox();
    const workflowHeaderBox = await page.getByTestId('workflow-canvas-header').boundingBox();
    expect(siteNavbarBox).not.toBeNull();
    expect(workflowHeaderBox).not.toBeNull();
    expect(Math.abs((siteNavbarBox?.y ?? 0) + (siteNavbarBox?.height ?? 0) - (workflowHeaderBox?.y ?? 0))).toBeLessThan(2);

    const titleInput = page.getByRole('textbox').first();
    await titleInput.fill('Updated workflow canvas');
    await page.getByRole('button', { name: /^save$/i }).click();

    await expect.poll(() => savePayloads.length).toBe(1);
    await expect.poll(() => savePayloads[0]?.title).toBe('Updated workflow canvas');

    await videoGeneratorNode.click();
    await expect(page.getByRole('button', { name: 'Run node' })).toBeVisible();
  });

  // Until 2026-11-30 a video step drew Prompt, Start and End only, and a Seedance 2 step, whose
  // frames the canvas then refused, could take nothing else: a video dropped on it was "not supported".
  test('connects a picture and a video to a Seedance 2 step on its reference points, and saves them', async ({ context, page }) => {
    const idle = { status: 'idle', generationId: null, outputUrl: null, error: null, cost: null, updatedAt: null };
    const canvas = {
      id: 'canvas-seedance-references',
      title: 'Cosplay transition test',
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
    const savedGraphs: Array<{ edges: Array<{ source: string; target: string; targetHandle: string | null }> }> = [];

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
      const method = route.request().method();
      if (method === 'PATCH') {
        const payload = route.request().postDataJSON() as { graph?: (typeof savedGraphs)[number] };
        if (payload.graph) savedGraphs.push(payload.graph);
        canvas.updated_at = UPDATED_TIMESTAMP;
        canvas.revision += 1;
      } else if (method !== 'GET') {
        await route.continue();
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ canvas }) });
    });

    await page.goto(`/create-workflow?canvas=${canvas.id}`);

    const point = (nodeId: string, handleId: string) => page.locator(
      `.react-flow__node[data-id="${nodeId}"] .react-flow__handle[data-handleid="${handleId}"]`,
    );
    const connect = async (from: ReturnType<typeof point>, to: ReturnType<typeof point>) => {
      const start = await from.boundingBox();
      const end = await to.boundingBox();
      expect(start).not.toBeNull();
      expect(end).not.toBeNull();
      await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
      await page.mouse.down();
      await page.mouse.move(end!.x + end!.width / 2, end!.y + end!.height / 2, { steps: 12 });
      await page.mouse.up();
    };

    // The step is drawn by the page's script alone, so its points are there only once it has hydrated.
    const step = page.locator('.react-flow__node[data-id="video-generate-1"]');
    await expect(step.getByText('IMAGES', { exact: true })).toBeVisible();
    await expect(step.getByText('VIDEOS', { exact: true })).toBeVisible();
    await expect(step.getByText('AUDIO', { exact: true })).toBeVisible();
    await expect(point('video-generate-1', 'image-reference')).toHaveCSS('opacity', '1');
    await expect(point('video-generate-1', 'reference-video')).toHaveCSS('opacity', '1');

    await connect(point('video-input-1', 'video'), point('video-generate-1', 'reference-video'));
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from video-input-1 to video-generate-1"]')).toHaveCount(1);
    await connect(point('image-input-1', 'image'), point('video-generate-1', 'image-reference'));
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from image-input-1 to video-generate-1"]')).toHaveCount(1);
    await expect(page.getByText('That connection is not supported', { exact: false })).toHaveCount(0);

    await page.getByRole('button', { name: /^save$/i }).click();
    await expect.poll(() => savedGraphs.length).toBe(1);
    expect(savedGraphs[0]?.edges.map(({ source, target, targetHandle }) => ({ source, target, targetHandle }))).toEqual(
      expect.arrayContaining([
        { source: 'video-input-1', target: 'video-generate-1', targetHandle: 'reference-video' },
        { source: 'image-input-1', target: 'video-generate-1', targetHandle: 'image-reference' },
      ]),
    );
  });

  // The frames a step draws follow its model, as the video creator offers them: the Seedance 2
  // family takes a frame pair (until 2026-11-30 the canvas drew it none), and Hailuo 2.3 takes a
  // start image only (the canvas drew it an End its start refused).
  test('connects a frame pair to a Seedance 2 step, and draws Hailuo 2.3 no end frame', async ({ context, page }) => {
    const idle = { status: 'idle', generationId: null, outputUrl: null, error: null, cost: null, updatedAt: null };
    const videoStep = (id: string, model: string, x: number, y: number, extra: Record<string, unknown> = {}) => ({
      id,
      type: 'video-generate',
      position: { x, y },
      draggable: true,
      data: {
        title: model === 'hailuo-2.3' ? 'Hailuo step' : 'Seedance step',
        subtitle: model,
        model,
        aspectRatio: '9:16',
        duration: 6,
        resolution: model === 'hailuo-2.3' ? '768P' : '480p',
        sound: false,
        runState: idle,
        ...extra,
      },
    });
    const canvas = {
      id: 'canvas-video-frames',
      title: 'Frames per model',
      created_at: BASE_TIMESTAMP,
      updated_at: BASE_TIMESTAMP,
      revision: 0,
      graph: {
        version: 1,
        viewport: { x: 0, y: 0, zoom: 0.7 },
        nodes: [
          {
            id: 'image-input-start',
            type: 'image-input',
            position: { x: 40, y: 20 },
            draggable: true,
            data: { title: 'Before', subtitle: 'Upload or connect image', imageUrl: null, storagePath: null, runState: idle },
          },
          {
            id: 'image-input-end',
            type: 'image-input',
            position: { x: 40, y: 300 },
            draggable: true,
            data: { title: 'After', subtitle: 'Upload or connect image', imageUrl: null, storagePath: null, runState: idle },
          },
          videoStep('video-generate-seedance', 'seedance-2', 480, 20),
          videoStep('video-generate-hailuo', 'hailuo-2.3', 480, 420, { mode: 'standard' }),
        ],
        edges: [],
      },
    };
    const savedGraphs: Array<{ edges: Array<{ source: string; target: string; targetHandle: string | null }> }> = [];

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
      const method = route.request().method();
      if (method === 'PATCH') {
        const payload = route.request().postDataJSON() as { graph?: (typeof savedGraphs)[number] };
        if (payload.graph) savedGraphs.push(payload.graph);
        canvas.updated_at = UPDATED_TIMESTAMP;
        canvas.revision += 1;
      } else if (method !== 'GET') {
        await route.continue();
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ canvas }) });
    });

    await page.goto(`/create-workflow?canvas=${canvas.id}`);

    const point = (nodeId: string, handleId: string) => page.locator(
      `.react-flow__node[data-id="${nodeId}"] .react-flow__handle[data-handleid="${handleId}"]`,
    );
    const connect = async (from: ReturnType<typeof point>, to: ReturnType<typeof point>) => {
      const start = await from.boundingBox();
      const end = await to.boundingBox();
      expect(start).not.toBeNull();
      expect(end).not.toBeNull();
      await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
      await page.mouse.down();
      await page.mouse.move(end!.x + end!.width / 2, end!.y + end!.height / 2, { steps: 12 });
      await page.mouse.up();
    };

    // The steps are drawn by the page's script alone, so their points are there only once it has hydrated.
    const seedance = page.locator('.react-flow__node[data-id="video-generate-seedance"]');
    const hailuo = page.locator('.react-flow__node[data-id="video-generate-hailuo"]');
    await expect(seedance.getByText('START', { exact: true })).toBeVisible();
    await expect(seedance.getByText('END', { exact: true })).toBeVisible();
    await expect(seedance.getByText('VIDEOS', { exact: true })).toBeVisible();
    await expect(hailuo.getByText('START', { exact: true })).toBeVisible();
    await expect(hailuo.getByText('END', { exact: true })).toHaveCount(0);
    await expect(point('video-generate-hailuo', 'end-frame')).toHaveCSS('opacity', '0');

    await connect(point('image-input-start', 'image'), point('video-generate-seedance', 'start-frame'));
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from image-input-start to video-generate-seedance"]')).toHaveCount(1);
    await connect(point('image-input-end', 'image'), point('video-generate-seedance', 'end-frame'));
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from image-input-end to video-generate-seedance"]')).toHaveCount(1);
    await expect(page.getByText('That connection is not supported', { exact: false })).toHaveCount(0);

    await page.getByRole('button', { name: /^save$/i }).click();
    await expect.poll(() => savedGraphs.length).toBe(1);
    expect(savedGraphs[0]?.edges.map(({ source, target, targetHandle }) => ({ source, target, targetHandle }))).toEqual(
      expect.arrayContaining([
        { source: 'image-input-start', target: 'video-generate-seedance', targetHandle: 'start-frame' },
        { source: 'image-input-end', target: 'video-generate-seedance', targetHandle: 'end-frame' },
      ]),
    );
  });

  // A Voiceover step is priced before it runs, by the canvas's audio quote, from the prompt it
  // is connected to. Until 2026-12-01 an audio step said it was priced when it started.
  test('prices a voiceover step from its prompt before it runs', async ({ context, page }) => {
    const idle = { status: 'idle', generationId: null, outputUrl: null, error: null, cost: null, updatedAt: null };
    const promptText = 'A calm narrator welcomes everyone to the studio.';
    const canvas = {
      id: 'canvas-audio-price',
      title: 'Audio price',
      created_at: BASE_TIMESTAMP,
      updated_at: BASE_TIMESTAMP,
      revision: 0,
      graph: {
        version: 1,
        viewport: { x: 0, y: 0, zoom: 0.8 },
        nodes: [
          {
            id: 'text-input-1',
            type: 'text-input',
            position: { x: 40, y: 40 },
            draggable: true,
            data: { title: 'Script', subtitle: 'Prompt', text: promptText, runState: idle },
          },
          {
            id: 'voiceover-1',
            type: 'voiceover-generate',
            position: { x: 480, y: 40 },
            draggable: true,
            data: {
              title: 'Narration',
              subtitle: 'ElevenLabs speech',
              model: 'text-to-speech-turbo-2-5',
              voice: 'Rachel',
              languageCode: 'en',
              stability: 0.4,
              similarityBoost: 0.8,
              style: 0,
              speed: 1,
              timestamps: false,
              runState: idle,
            },
          },
        ],
        edges: [{ id: 'prompt-edge', source: 'text-input-1', target: 'voiceover-1', sourceHandle: 'text', targetHandle: 'prompt' }],
      },
    };
    const audioQuotes: Array<Record<string, unknown>> = [];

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
    // Registered last, so it answers before the canvas routes above (the newest route is tried first).
    await page.route('**/api/workflow-canvases/audio-quote', async (route) => {
      audioQuotes.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ costCredits: 7 }) });
    });

    await page.goto(`/create-workflow?canvas=${canvas.id}`);

    // The card is drawn by the page's script alone, so it is there only once the page has hydrated.
    const narration = page.locator('.react-flow__node[data-id="voiceover-1"]');
    await expect(narration.getByText('Narration', { exact: true })).toBeVisible();
    await narration.getByText('Narration', { exact: true }).click();
    await page.getByRole('button', { name: 'Run node' }).click();

    await expect(page.getByRole('button', { name: 'Run this step · 7 credits' })).toBeVisible();
    await expect.poll(() => audioQuotes.length).toBeGreaterThan(0);
    expect(audioQuotes[0]).toEqual({ kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: promptText.length });
  });

  // Kling O3's named subjects: pictures whose sources share an @handle, on the step's SUBJECTS
  // point, make one subject the prompt names by its handle (step 7 of the canvas plan).
  test('connects two pictures of one subject to a Kling O3 step, and reads them as a named subject', async ({ context, page }) => {
    const idle = { status: 'idle', generationId: null, outputUrl: null, error: null, cost: null, updatedAt: null };
    const picture = (id: string, title: string, y: number) => ({
      id,
      type: 'image-input',
      position: { x: 40, y },
      draggable: true,
      data: {
        title,
        subtitle: 'Upload or connect image',
        imageUrl: null,
        storagePath: null,
        referenceHandle: 'maya',
        runState: idle,
      },
    });
    const canvas = {
      id: 'canvas-kling-subjects',
      title: 'Named subjects',
      created_at: BASE_TIMESTAMP,
      updated_at: BASE_TIMESTAMP,
      revision: 0,
      graph: {
        version: 1,
        viewport: { x: 0, y: 0, zoom: 0.7 },
        nodes: [
          picture('maya-front', 'Maya front', 20),
          picture('maya-side', 'Maya side', 320),
          {
            id: 'video-generate-o3',
            type: 'video-generate',
            position: { x: 520, y: 40 },
            draggable: true,
            data: {
              title: 'Kling O3 step',
              subtitle: 'kling-o3',
              model: 'kling-o3',
              aspectRatio: '9:16',
              duration: 5,
              resolution: '720p',
              sound: false,
              runState: idle,
            },
          },
        ],
        edges: [],
      },
    };
    const savedGraphs: Array<{ edges: Array<{ source: string; target: string; targetHandle: string | null }> }> = [];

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
      const method = route.request().method();
      if (method === 'PATCH') {
        const payload = route.request().postDataJSON() as { graph?: (typeof savedGraphs)[number] };
        if (payload.graph) savedGraphs.push(payload.graph);
        canvas.updated_at = UPDATED_TIMESTAMP;
        canvas.revision += 1;
      } else if (method !== 'GET') {
        await route.continue();
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ canvas }) });
    });

    await page.goto(`/create-workflow?canvas=${canvas.id}`);

    const point = (nodeId: string, handleId: string) => page.locator(
      `.react-flow__node[data-id="${nodeId}"] .react-flow__handle[data-handleid="${handleId}"]`,
    );
    const connect = async (from: ReturnType<typeof point>, to: ReturnType<typeof point>) => {
      const start = await from.boundingBox();
      const end = await to.boundingBox();
      expect(start).not.toBeNull();
      expect(end).not.toBeNull();
      await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
      await page.mouse.down();
      await page.mouse.move(end!.x + end!.width / 2, end!.y + end!.height / 2, { steps: 12 });
      await page.mouse.up();
    };

    // The step is drawn by the page's script alone, so its points are there only once it has hydrated.
    const step = page.locator('.react-flow__node[data-id="video-generate-o3"]');
    await expect(step.getByText('SUBJECTS', { exact: true })).toBeVisible();

    await connect(point('maya-front', 'image'), point('video-generate-o3', 'subject-image'));
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from maya-front to video-generate-o3"]')).toHaveCount(1);
    await connect(point('maya-side', 'image'), point('video-generate-o3', 'subject-image'));
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from maya-side to video-generate-o3"]')).toHaveCount(1);
    await expect(page.getByText('That connection is not supported', { exact: false })).toHaveCount(0);
    await expect(step.getByText('Subjects 1 • 2 pictures', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: /^save$/i }).click();
    await expect.poll(() => savedGraphs.length).toBe(1);
    expect(savedGraphs[0]?.edges.map(({ source, target, targetHandle }) => ({ source, target, targetHandle }))).toEqual(
      expect.arrayContaining([
        { source: 'maya-front', target: 'video-generate-o3', targetHandle: 'subject-image' },
        { source: 'maya-side', target: 'video-generate-o3', targetHandle: 'subject-image' },
      ]),
    );
  });

  // A Trim step (step 4 of the canvas plan): it takes one clip, is free, runs on the server, and
  // its result stays on the canvas with a download.
  test('connects a clip to a trim, runs it free, and offers what it made for download', async ({ context, page }) => {
    const idle = { status: 'idle', generationId: null, outputUrl: null, error: null, cost: null, updatedAt: null };
    const TRIM_OUTPUT = 'generated_videos/workflow-user/workflow-output-run-trim-1-video-trim-1.mp4';
    const canvas = {
      id: 'canvas-trim',
      title: 'Trim a clip',
      created_at: BASE_TIMESTAMP,
      updated_at: BASE_TIMESTAMP,
      revision: 0,
      graph: {
        version: 1,
        viewport: { x: 0, y: 0, zoom: 0.8 },
        nodes: [
          {
            id: 'video-input-1',
            type: 'video-input',
            position: { x: 40, y: 40 },
            draggable: true,
            data: {
              title: 'Walk-in',
              subtitle: 'Upload or connect video',
              videoUrl: 'https://example.supabase.co/storage/v1/object/sign/generated_videos/workflow-user/workflow-input-1-walk.mp4?token=t',
              storagePath: 'generated_videos/workflow-user/workflow-input-1-walk.mp4',
              durationSeconds: 8,
              runState: idle,
            },
          },
          {
            id: 'video-trim-1',
            type: 'video-trim',
            position: { x: 480, y: 40 },
            draggable: true,
            data: { title: 'Trim', subtitle: 'Keep part of a clip', startSeconds: 0, endSeconds: null, runState: idle },
          },
        ],
        edges: [] as Array<Record<string, unknown>>,
      },
    };
    const runRequests: Array<Record<string, unknown>> = [];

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
      const method = route.request().method();
      if (method === 'PATCH') {
        const payload = route.request().postDataJSON() as { graph?: typeof canvas.graph };
        if (payload.graph) canvas.graph = payload.graph;
        canvas.updated_at = UPDATED_TIMESTAMP;
        canvas.revision += 1;
      } else if (method !== 'GET') {
        await route.continue();
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ canvas }) });
    });
    // The run worker's own half (the cut, the stored file) is workflow-utility-steps.test.ts's;
    // here the run answers as the worker leaves it.
    await page.route('**/api/workflow-canvases/*/run', async (route) => {
      runRequests.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runId: 'run-trim-1', status: 'processing' }) });
    });
    await page.route('**/api/workflow-canvases/*/runs/*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          run: {
            id: 'run-trim-1',
            canvas_id: canvas.id,
            start_node_id: 'video-trim-1',
            mode: 'node',
            status: 'succeeded',
            created_at: UPDATED_TIMESTAMP,
            finished_at: UPDATED_TIMESTAMP,
            steps: [{
              id: 'step-trim-1',
              node_id: 'video-trim-1',
              status: 'succeeded',
              generation_id: null,
              input_snapshot: { sourceNodeId: 'video-input-1', startSeconds: 0, endSeconds: null },
              output_snapshot: { outputUrl: TRIM_OUTPUT, outputKind: 'video', durationSeconds: 8 },
              error_message: null,
              started_at: UPDATED_TIMESTAMP,
              finished_at: UPDATED_TIMESTAMP,
            }],
          },
        }),
      });
    });

    await page.goto(`/create-workflow?canvas=${canvas.id}`);

    // A trim takes a clip in and puts one out, so its two points share the name `video`.
    const point = (nodeId: string, side: 'source' | 'target', handleId: string) => page.locator(
      `.react-flow__node[data-id="${nodeId}"] .react-flow__handle.${side}[data-handleid="${handleId}"]`,
    );
    // The card is drawn by the page's script alone, so it is there only once the page has hydrated.
    const trim = page.locator('.react-flow__node[data-id="video-trim-1"]');
    await expect(trim.getByText('CLIP', { exact: true })).toBeVisible();
    await expect(trim.getByText('Free • clips up to 60 s')).toBeVisible();
    await expect(trim.getByText('The whole clip')).toBeVisible();

    const start = await point('video-input-1', 'source', 'video').boundingBox();
    const end = await point('video-trim-1', 'target', 'video').boundingBox();
    expect(start).not.toBeNull();
    expect(end).not.toBeNull();
    await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
    await page.mouse.down();
    await page.mouse.move(end!.x + end!.width / 2, end!.y + end!.height / 2, { steps: 12 });
    await page.mouse.up();
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from video-input-1 to video-trim-1"]')).toHaveCount(1);
    await expect(page.getByText('That connection is not supported', { exact: false })).toHaveCount(0);

    await trim.getByText('Trim', { exact: true }).click();
    await trim.getByRole('button', { name: 'Run node' }).click();
    const runStep = page.getByRole('button', { name: 'Run this step · Free' });
    await expect(runStep).toBeVisible();
    await runStep.click();

    await expect.poll(() => runRequests.length).toBe(1);
    expect(runRequests[0]).toMatchObject({ startNodeId: 'video-trim-1', mode: 'node' });
    const download = trim.getByRole('link', { name: 'Download the trimmed clip' });
    await expect(download).toBeVisible();
    await expect(download).toHaveAttribute(
      'href',
      '/api/media?bucket=generated_videos&path=workflow-user%2Fworkflow-output-run-trim-1-video-trim-1.mp4&download=1&filename=trim.mp4',
    );

    // Its settings open on a double click, and say what it costs and takes.
    await trim.getByText('Trim', { exact: true }).dblclick();
    await expect(page.getByRole('checkbox', { name: 'Keep to the end of the clip' })).toBeChecked();
    await expect(page.getByText(/^Free\. Works on clips of up to 60 s\./)).toBeVisible();
  });

  // Join and Add audio (step 5 of the canvas plan): a join takes two to four clips on its CLIP
  // points, in the order they play; Add audio a clip and a track, each on its own point.
  test('joins two clips free, puts a track on the result, and says what a point takes', async ({ context, page }) => {
    const idle = { status: 'idle', generationId: null, outputUrl: null, error: null, cost: null, updatedAt: null };
    const JOIN_OUTPUT = 'generated_videos/workflow-user/workflow-output-run-join-1-video-join-1.mp4';
    const clip = (id: string, title: string, y: number) => ({
      id,
      type: 'video-input',
      position: { x: 40, y },
      draggable: true,
      data: {
        title,
        subtitle: 'Upload or connect video',
        videoUrl: `https://example.supabase.co/storage/v1/object/sign/generated_videos/workflow-user/workflow-input-1-${id}.mp4?token=t`,
        storagePath: `generated_videos/workflow-user/workflow-input-1-${id}.mp4`,
        durationSeconds: 5,
        runState: idle,
      },
    });
    const canvas = {
      id: 'canvas-join',
      title: 'Join clips',
      created_at: BASE_TIMESTAMP,
      updated_at: BASE_TIMESTAMP,
      revision: 0,
      graph: {
        version: 1,
        viewport: { x: 0, y: 0, zoom: 0.7 },
        nodes: [
          clip('clip-a', 'Opening', 20),
          clip('clip-b', 'Closing', 260),
          {
            id: 'audio-input-1',
            type: 'audio-input',
            position: { x: 40, y: 500 },
            draggable: true,
            data: {
              title: 'Song',
              subtitle: 'Upload audio',
              audioUrl: 'https://example.supabase.co/storage/v1/object/sign/generated_audio/workflow-user/workflow-input-1-song.mp3?token=t',
              storagePath: 'generated_audio/workflow-user/workflow-input-1-song.mp3',
              runState: idle,
            },
          },
          {
            id: 'video-join-1',
            type: 'video-join',
            position: { x: 480, y: 20 },
            draggable: true,
            data: { title: 'Join clips', subtitle: 'One after another', fit: 'fit', runState: idle },
          },
          {
            id: 'video-audio-1',
            type: 'video-audio',
            position: { x: 920, y: 20 },
            draggable: true,
            data: { title: 'Add audio', subtitle: 'A track on a clip', mode: 'replace', loop: false, trackVolume: 1, runState: idle },
          },
        ],
        edges: [] as Array<Record<string, unknown>>,
      },
    };
    const runRequests: Array<Record<string, unknown>> = [];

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
      const method = route.request().method();
      if (method === 'PATCH') {
        const payload = route.request().postDataJSON() as { graph?: typeof canvas.graph };
        if (payload.graph) canvas.graph = payload.graph;
        canvas.updated_at = UPDATED_TIMESTAMP;
        canvas.revision += 1;
      } else if (method !== 'GET') {
        await route.continue();
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ canvas }) });
    });
    // The worker's half (the join itself, the stored file) is workflow-utility-steps.test.ts's.
    await page.route('**/api/workflow-canvases/*/run', async (route) => {
      runRequests.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runId: 'run-join-1', status: 'processing' }) });
    });
    await page.route('**/api/workflow-canvases/*/runs/*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          run: {
            id: 'run-join-1',
            canvas_id: canvas.id,
            start_node_id: 'video-join-1',
            mode: 'node',
            status: 'succeeded',
            created_at: UPDATED_TIMESTAMP,
            finished_at: UPDATED_TIMESTAMP,
            steps: [{
              id: 'step-join-1',
              node_id: 'video-join-1',
              status: 'succeeded',
              generation_id: null,
              input_snapshot: { sourceNodeIds: ['clip-a', 'clip-b'], fit: 'fit' },
              output_snapshot: { outputUrl: JOIN_OUTPUT, outputKind: 'video', clipSeconds: [5, 5], durationSeconds: 10 },
              error_message: null,
              started_at: UPDATED_TIMESTAMP,
              finished_at: UPDATED_TIMESTAMP,
            }],
          },
        }),
      });
    });

    await page.goto(`/create-workflow?canvas=${canvas.id}`);

    const point = (nodeId: string, side: 'source' | 'target', handleId: string) => page.locator(
      `.react-flow__node[data-id="${nodeId}"] .react-flow__handle.${side}[data-handleid="${handleId}"]`,
    );
    const drag = async (from: ReturnType<typeof point>, to: ReturnType<typeof point>) => {
      const start = await from.boundingBox();
      const end = await to.boundingBox();
      expect(start).not.toBeNull();
      expect(end).not.toBeNull();
      await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
      await page.mouse.down();
      await page.mouse.move(end!.x + end!.width / 2, end!.y + end!.height / 2, { steps: 12 });
      await page.mouse.up();
    };
    // The cards are drawn by the page's script alone, so they are there only once it has hydrated.
    const join = page.locator('.react-flow__node[data-id="video-join-1"]');
    const audio = page.locator('.react-flow__node[data-id="video-audio-1"]');
    await expect(join.getByText('CLIP 4', { exact: true })).toBeVisible();
    await expect(join.getByText('Free • 2 to 4 clips, each up to 60 s')).toBeVisible();
    await expect(audio.getByText('AUDIO', { exact: true })).toBeVisible();

    // Closing goes on CLIP 2 first and Opening on CLIP 1: the points, not the order, say what plays first.
    await drag(point('clip-b', 'source', 'video'), point('video-join-1', 'target', 'clip-2'));
    await drag(point('clip-a', 'source', 'video'), point('video-join-1', 'target', 'clip-1'));
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from clip-b to video-join-1"]')).toHaveCount(1);
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from clip-a to video-join-1"]')).toHaveCount(1);
    await expect(page.getByText('That connection is not supported', { exact: false })).toHaveCount(0);

    // The join's clip and the song go on their own points.
    await drag(point('video-join-1', 'source', 'video'), point('video-audio-1', 'target', 'video'));
    await drag(point('audio-input-1', 'source', 'audio'), point('video-audio-1', 'target', 'audio'));
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from video-join-1 to video-audio-1"]')).toHaveCount(1);
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from audio-input-1 to video-audio-1"]')).toHaveCount(1);

    await join.getByText('Join clips', { exact: true }).click();
    await join.getByRole('button', { name: 'Run node' }).click();
    const runStep = page.getByRole('button', { name: 'Run this step · Free' });
    await expect(runStep).toBeVisible();
    await runStep.click();

    await expect.poll(() => runRequests.length).toBe(1);
    expect(runRequests[0]).toMatchObject({ startNodeId: 'video-join-1', mode: 'node' });
    const download = join.getByRole('link', { name: 'Download the joined clip' });
    await expect(download).toBeVisible();
    await expect(download).toHaveAttribute(
      'href',
      '/api/media?bucket=generated_videos&path=workflow-user%2Fworkflow-output-run-join-1-video-join-1.mp4&download=1&filename=joined.mp4',
    );

    // Its settings open on a double click, and say what it costs and joins.
    await join.getByText('Join clips', { exact: true }).dblclick();
    await expect(page.getByRole('combobox', { name: 'Clips of another shape' })).toHaveValue('fit');
    await expect(page.getByText(/^Free\. Joins 2 to 4 clips of up to 60 s each\./)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('combobox', { name: 'Clips of another shape' })).toHaveCount(0);

    // Last, as the canvas keeps a refused connection's words over its corner until a run starts:
    // a clip offered to Add audio's AUDIO point is refused in the step's own words.
    await drag(point('clip-b', 'source', 'video'), point('video-audio-1', 'target', 'audio'));
    await expect(page.getByText('Add audio takes a track on its AUDIO point. Connect an audio output to it.')).toBeVisible();
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from clip-b to video-audio-1"]')).toHaveCount(0);
  });

  // Split at the cut (step 6 of the canvas plan): one clip in, the part before the cut on BEFORE
  // and the rest on AFTER, which feeds the next step like any clip.
  test('splits a clip free, hands its AFTER part to a trim, and offers both parts for download', async ({ context, page }) => {
    const idle = { status: 'idle', generationId: null, outputUrl: null, error: null, cost: null, updatedAt: null };
    const BEFORE = 'generated_videos/workflow-user/workflow-output-run-split-1-video-split-1.mp4';
    const AFTER = 'generated_videos/workflow-user/workflow-output-run-split-1-video-split-1-after.mp4';
    const canvas = {
      id: 'canvas-split',
      title: 'Before and after',
      created_at: BASE_TIMESTAMP,
      updated_at: BASE_TIMESTAMP,
      revision: 0,
      graph: {
        version: 1,
        viewport: { x: 0, y: 0, zoom: 0.8 },
        nodes: [
          {
            id: 'video-input-1',
            type: 'video-input',
            position: { x: 40, y: 120 },
            draggable: true,
            data: {
              title: 'Transformation',
              subtitle: 'Upload or connect video',
              videoUrl: 'https://example.supabase.co/storage/v1/object/sign/generated_videos/workflow-user/workflow-input-1-cosplay.mp4?token=t',
              storagePath: 'generated_videos/workflow-user/workflow-input-1-cosplay.mp4',
              durationSeconds: 8,
              runState: idle,
            },
          },
          {
            id: 'video-split-1',
            type: 'video-split',
            position: { x: 480, y: 120 },
            draggable: true,
            data: { title: 'Split at the cut', subtitle: 'Before and after', cutAt: 'scene', atSeconds: null, runState: idle },
          },
          {
            id: 'video-trim-1',
            type: 'video-trim',
            position: { x: 920, y: 120 },
            draggable: true,
            data: { title: 'Trim', subtitle: 'Part of a clip', startSeconds: 0, endSeconds: null, runState: idle },
          },
        ],
        edges: [] as Array<Record<string, unknown>>,
      },
    };
    const runRequests: Array<Record<string, unknown>> = [];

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
      const method = route.request().method();
      if (method === 'PATCH') {
        const payload = route.request().postDataJSON() as { graph?: typeof canvas.graph };
        if (payload.graph) canvas.graph = payload.graph;
        canvas.updated_at = UPDATED_TIMESTAMP;
        canvas.revision += 1;
      } else if (method !== 'GET') {
        await route.continue();
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ canvas }) });
    });
    // The worker's half (finding the cut, both files) is workflow-utility-steps.test.ts's.
    await page.route('**/api/workflow-canvases/*/run', async (route) => {
      runRequests.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runId: 'run-split-1', status: 'processing' }) });
    });
    await page.route('**/api/workflow-canvases/*/runs/*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          run: {
            id: 'run-split-1',
            canvas_id: canvas.id,
            start_node_id: 'video-split-1',
            mode: 'node',
            status: 'succeeded',
            created_at: UPDATED_TIMESTAMP,
            finished_at: UPDATED_TIMESTAMP,
            steps: [{
              id: 'step-split-1',
              node_id: 'video-split-1',
              status: 'succeeded',
              generation_id: null,
              input_snapshot: { sourceNodeId: 'video-input-1', cutAt: 'scene', atSeconds: null },
              output_snapshot: { outputUrl: BEFORE, outputKind: 'video', outputs: { 'video-after': AFTER }, cutSeconds: 3.2, cutFoundBy: 'scene' },
              error_message: null,
              started_at: UPDATED_TIMESTAMP,
              finished_at: UPDATED_TIMESTAMP,
            }],
          },
        }),
      });
    });

    await page.goto(`/create-workflow?canvas=${canvas.id}`);

    const point = (nodeId: string, side: 'source' | 'target', handleId: string) => page.locator(
      `.react-flow__node[data-id="${nodeId}"] .react-flow__handle.${side}[data-handleid="${handleId}"]`,
    );
    const drag = async (from: ReturnType<typeof point>, to: ReturnType<typeof point>) => {
      const start = await from.boundingBox();
      const end = await to.boundingBox();
      expect(start).not.toBeNull();
      expect(end).not.toBeNull();
      await page.mouse.move(start!.x + start!.width / 2, start!.y + start!.height / 2);
      await page.mouse.down();
      await page.mouse.move(end!.x + end!.width / 2, end!.y + end!.height / 2, { steps: 12 });
      await page.mouse.up();
    };
    // The card is drawn by the page's script alone, so it is there only once the page has hydrated.
    const split = page.locator('.react-flow__node[data-id="video-split-1"]');
    await expect(split.getByText('AFTER', { exact: true })).toBeVisible();
    await expect(split.getByText('At the scene change')).toBeVisible();

    await drag(point('video-input-1', 'source', 'video'), point('video-split-1', 'target', 'video'));
    await drag(point('video-split-1', 'source', 'video-after'), point('video-trim-1', 'target', 'video'));
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from video-input-1 to video-split-1"]')).toHaveCount(1);
    await expect(page.locator('.react-flow__edge[aria-label^="Edge from video-split-1 to video-trim-1"]')).toHaveCount(1);
    await expect(page.getByText('That connection is not supported', { exact: false })).toHaveCount(0);

    await split.getByText('Split at the cut', { exact: true }).click();
    await split.getByRole('button', { name: 'Run node' }).click();
    const runStep = page.getByRole('button', { name: 'Run this step · Free' });
    await expect(runStep).toBeVisible();
    await runStep.click();

    await expect.poll(() => runRequests.length).toBe(1);
    expect(runRequests[0]).toMatchObject({ startNodeId: 'video-split-1', mode: 'node' });
    await expect(split.getByRole('link', { name: 'Download the part before the cut' })).toHaveAttribute(
      'href',
      '/api/media?bucket=generated_videos&path=workflow-user%2Fworkflow-output-run-split-1-video-split-1.mp4&download=1&filename=before.mp4',
    );
    await expect(split.getByRole('link', { name: 'Download the part after the cut' })).toHaveAttribute(
      'href',
      '/api/media?bucket=generated_videos&path=workflow-user%2Fworkflow-output-run-split-1-video-split-1-after.mp4&download=1&filename=after.mp4',
    );
    // The saved canvas keeps the trim on the AFTER point.
    await page.getByRole('button', { name: /^save$/i }).click();
    await expect.poll(() => (canvas.graph.edges as Array<{ target?: string; sourceHandle?: string }>).find((edge) => edge.target === 'video-trim-1')?.sourceHandle).toBe('video-after');
  });
});
