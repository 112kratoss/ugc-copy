import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * A one-tap template's page (docs/plans/one-tap-templates-plan-2026-11-30.md): its demo, a box per
 * file it takes, the price, and the run, for /templates/e2e-one-tap, whose preset row and live
 * version the dev server's Supabase stub answers (tests/e2e/fixtures/one-tap-template.json). The
 * page is drawn by the server from those rows and prices the run with the code catalog, as the E2E
 * server's catalog is: Seedance 2 Mini at 480p, priced by the clip ("About 48 credits for a 10-second
 * clip"). The page asks the quote of the person's clip, answered here: 24 credits unless a spec says
 * otherwise, under the E2E session's 25, since a balance known to be short of the run is sold credits
 * in Generate's place (owner, 2026-11-02).
 *
 * The run's requests are the browser's, answered here: the upload's sign, put, finalize and read
 * link, the template's start, and the status route the start names.
 */

const COLD_PAGE = { timeout: 45_000 };
const SLUG = 'e2e-one-tap';
const PHOTO = { name: 'me.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(__dirname, 'fixtures/blue.png')) };
// Two seconds, under the template's four-second floor (the shortest output Gemini Omni Video makes).
const SHORT_CLIP = { name: 'clip-2s.mov', mimeType: 'video/quicktime', buffer: fs.readFileSync(path.join(__dirname, 'fixtures/clip-2s.mov')) };
// Five seconds of ffmpeg's test pattern, H.264 in an MP4, 64x36.
const CLIP = { name: 'clip-5s.mp4', mimeType: 'video/mp4', buffer: fs.readFileSync(path.join(__dirname, 'fixtures/clip-5s.mp4')) };
const PICTURE = fs.readFileSync(path.join(__dirname, 'fixtures/red.png'));

test.describe.configure({ timeout: 120_000 });

function base64url(value: string) {
  return Buffer.from(value).toString('base64url');
}

const user = {
  id: 'workflow-user',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'e2e@example.test',
  is_anonymous: false,
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: {},
  identities: [],
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};
const EXPIRES_AT = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
const session = {
  access_token: [
    base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
    base64url(JSON.stringify({ sub: user.id, aud: 'authenticated', role: 'authenticated', exp: EXPIRES_AT, email: user.email, is_anonymous: false, session_id: 'e2e-session' })),
    'e2e-signature',
  ].join('.'),
  token_type: 'bearer',
  expires_in: 365 * 24 * 3600,
  expires_at: EXPIRES_AT,
  refresh_token: 'e2e-refresh-token',
  user,
};

/** The demo's pictures, from the public bucket's links the page is given. */
async function answerDemoMedia(context: BrowserContext) {
  await context.route('https://example.supabase.co/storage/v1/object/public/**', (route) => route.fulfill({ contentType: 'image/png', body: PICTURE }));
}

/** Signs the browser in with a made-up session, as the creator specs do, with credits to spend. */
async function signIn(context: BrowserContext) {
  await context.addCookies([{ name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' }]);
  const cookie = `sb-example-auth-token=base64-${base64url(JSON.stringify(session))}`;
  await context.addInitScript((value) => {
    document.cookie = `${value}; path=/; SameSite=Lax`;
  }, cookie);
  await context.route('https://example.supabase.co/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.startsWith('/storage/v1/object/public/')) return route.fulfill({ contentType: 'image/png', body: PICTURE });
    if (pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (pathname === '/auth/v1/token') return route.fulfill({ json: session });
    // The upload's put, to the signed link the sign step gave.
    if (pathname.startsWith('/storage/v1/object/upload/sign/')) return route.fulfill({ json: { Key: 'uploads/ok' } });
    if (pathname === '/rest/v1/profiles') {
      const row = { display_name: 'E2E Creator', avatar_url: null, credits: 500 };
      const single = (route.request().headers().accept ?? '').includes('vnd.pgrst.object');
      return route.fulfill({ json: single ? row : [row] });
    }
    if (pathname.startsWith('/rest/v1/')) {
      const single = (route.request().headers().accept ?? '').includes('vnd.pgrst.object');
      return route.fulfill(single ? { status: 406, json: {} } : { json: [] });
    }
    return route.fulfill({ status: 404, json: {} });
  });
}

async function openTemplate(page: Page) {
  await page.goto(`/templates/${SLUG}`, COLD_PAGE);
  await expect(page.getByRole('heading', { level: 1, name: 'E2E transition' })).toBeVisible(COLD_PAGE);
}

test('a visitor sees the template, its price and its boxes, and nothing of how it runs', async ({ page, context }) => {
  await answerDemoMedia(context);
  await openTemplate(page);

  await expect(page.getByText('Your face in any transition video')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your photo' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Transition video' })).toBeVisible();
  await expect(page.getByText('Use a photo of yourself, or of someone who agreed.')).toBeVisible();
  await expect(page.getByText('About 48 credits for a 10-second clip', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in to generate' })).toBeVisible();
  await expect(page.getByAltText('Example result')).toBeVisible();

  const html = await page.content();
  expect(html).not.toContain('E2E PLACEHOLDER PROMPT');
  expect(html).not.toContain('seedance-2-mini');
  expect(html).not.toContain('imageReferences');
});

type Answer = { status?: number; json?: unknown; body?: string; contentType?: string };

const STARTED = (cost: number) => ({
  json: {
    success: true,
    predictionId: 'kie-task-e2e',
    generationId: 'e2e00009-0000-4000-8000-0000000000a9',
    status: 'processing',
    remainingCredits: 500 - cost,
    cost,
    preset: { slug: SLUG, version: 3 },
    statusPath: '/api/generate-video',
  },
});

/**
 * Answers the run's requests: the upload's sign, finalize and read link, the template's start
 * (`runs`, by how many starts came before) and quote (`quote`), and the status route the start
 * names. Every start and quote the page sent is kept, with its key.
 */
async function answerRun(page: Page, { runs, quote }: { runs: (count: number) => Answer; quote?: (count: number) => Answer }) {
  const started: Array<{ body: Record<string, unknown>; key: string | undefined }> = [];
  const quoted: unknown[] = [];
  const signed: string[] = [];
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    if (pathname === '/api/uploads/media/sign') {
      const name = (request.postDataJSON() as { fileName: string }).fileName;
      signed.push(name);
      return route.fulfill({
        json: {
          success: true,
          uploadId: `upload-${name}`,
          bucket: 'uploads',
          path: `workflow-user/${name}`,
          storagePath: `workflow-user/${name}`,
          token: 't',
          signedUploadUrl: `https://example.supabase.co/storage/v1/object/upload/sign/uploads/workflow-user/${name}?token=t`,
          expiresInSeconds: 600,
        },
      });
    }
    if (pathname === '/api/uploads/finalize') {
      const uploadId = (request.postDataJSON() as { uploadId: string }).uploadId;
      const name = uploadId.replace(/^upload-/, '');
      return route.fulfill({ json: { bucket: 'uploads', path: `workflow-user/${name}`, storagePath: `workflow-user/${name}`, contentType: 'application/octet-stream', sizeBytes: 100 } });
    }
    if (pathname === '/api/uploads/media/read-url') {
      const storagePath = (request.postDataJSON() as { storagePath: string }).storagePath;
      return route.fulfill({ json: { success: true, signedUrl: `https://example.supabase.co/storage/v1/object/sign/uploads/${storagePath}?token=read`, expiresInSeconds: 600 } });
    }
    if (pathname === `/api/presets/${SLUG}/runs`) {
      started.push({ body: request.postDataJSON() as Record<string, unknown>, key: request.headers()['idempotency-key'] });
      return route.fulfill(runs(started.length));
    }
    if (pathname === `/api/presets/${SLUG}/quote`) {
      quoted.push(request.postDataJSON());
      return route.fulfill((quote ?? (() => ({ json: { version: 3, costCredits: 24 } })))(quoted.length));
    }
    if (pathname === '/api/generate-video' && search === '?id=kie-task-e2e') {
      return route.fulfill({ json: { status: 'succeeded', output: 'https://example.supabase.co/storage/v1/object/public/generated/result.png' } });
    }
    const headers = { ...request.headers() };
    delete headers.authorization;
    return route.continue({ headers });
  });
  return { started, quoted, signed };
}

async function fillBoxes(page: Page) {
  await page.locator('#template-input-photo').setInputFiles(PHOTO);
  await page.locator('#template-input-clip').setInputFiles(CLIP);
}

test('a clip shorter than the template takes holds Generate, and a fitting one starts the run and shows the result', async ({ page, context }) => {
  await signIn(context);
  const { started } = await answerRun(page, { runs: () => STARTED(24) });

  await openTemplate(page);
  // Priced by the clip: no figure on Generate until the person's clip is quoted.
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled(COLD_PAGE);
  const generate = page.getByRole('button', { name: 'Generate · 24 credits' });

  await page.locator('#template-input-photo').setInputFiles(PHOTO);
  await page.locator('#template-input-clip').setInputFiles(SHORT_CLIP);
  await expect(page.getByText('Use a clip of at least 4 seconds.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();

  await page.locator('#template-input-clip').setInputFiles(CLIP);
  await expect(page.getByText('Use a clip of at least 4 seconds.')).toBeHidden();
  await expect(generate).toBeEnabled();
  await generate.click();

  await expect(page.getByRole('link', { name: 'Post' })).toBeVisible(COLD_PAGE);
  await expect(page.getByRole('link', { name: 'Post' })).toHaveAttribute('href', '/post/new?generationId=e2e00009-0000-4000-8000-0000000000a9');
  await expect(page.getByLabel('Your result')).toBeVisible();

  expect(started).toHaveLength(1);
  expect(started[0].key).toMatch(/\S{8,}/);
  expect(started[0].body).toEqual({
    version: 3,
    inputs: [
      { box: 'photo', url: 'https://example.supabase.co/storage/v1/object/sign/uploads/workflow-user/me.png?token=read', storagePath: 'workflow-user/me.png' },
      {
        box: 'clip',
        url: 'https://example.supabase.co/storage/v1/object/sign/uploads/workflow-user/clip-5s.mp4?token=read',
        storagePath: 'workflow-user/clip-5s.mp4',
        durationSeconds: expect.closeTo(5, 1) as unknown as number,
      },
    ],
    expectedCostCredits: 24,
  });
});

// #992's review: after a lost answer Generate came back, and its press sent a new key, a second paid run.
test('a start whose answer is lost is asked again under the same key and body, through a reload too', async ({ page, context }) => {
  await signIn(context);
  const { started } = await answerRun(page, {
    runs: (count) => (count === 1 ? { status: 504, contentType: 'text/html', body: '<html><body>Gateway Timeout</body></html>' } : STARTED(24)),
  });

  await openTemplate(page);
  await fillBoxes(page);
  await page.getByRole('button', { name: 'Generate · 24 credits' }).click();

  const checkAgain = page.getByRole('button', { name: 'Check again' });
  await expect(page.getByText('Did it start?')).toBeVisible(COLD_PAGE);
  await expect(checkAgain).toBeVisible();
  await expect(page.getByRole('button', { name: /^Generate/ })).toHaveCount(0);
  await expect(page.locator('#template-input-clip')).toBeDisabled();

  // The tab keeps the start: a reload still asks again with it, and never offers Generate.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible(COLD_PAGE);
  await page.getByRole('button', { name: 'Check again' }).click();

  await expect(page.getByRole('link', { name: 'Post' })).toBeVisible(COLD_PAGE);
  expect(started).toHaveLength(2);
  expect(started[1].key).toBe(started[0].key);
  expect(started[1].body).toEqual(started[0].body);
  await expect(page.getByRole('button', { name: 'Check again' })).toHaveCount(0);
});

// #992's review: a refusal for a price that rose was answered with the same old price on every press.
test('a price that rose since the page drew it is asked again, and the next press starts at the new price', async ({ page, context }) => {
  await signIn(context);
  const { started, quoted } = await answerRun(page, {
    runs: (count) => (count === 1
      ? { status: 409, json: { code: 'cost_changed', error: 'The price of this run changed. Check the updated cost and generate again.' } }
      : STARTED(25)),
    // The clip's quote, then the same files priced again after the refusal.
    quote: (count) => ({ json: { version: 3, costCredits: count === 1 ? 24 : 25 } }),
  });

  await openTemplate(page);
  await fillBoxes(page);
  await page.getByRole('button', { name: 'Generate · 24 credits' }).click();

  await expect(page.getByText('The price changed')).toBeVisible(COLD_PAGE);
  const generate = page.getByRole('button', { name: 'Generate · 25 credits' });
  await expect(generate).toBeEnabled(COLD_PAGE);
  expect(quoted).toHaveLength(2);
  await generate.click();

  await expect(page.getByRole('link', { name: 'Post' })).toBeVisible(COLD_PAGE);
  expect(started).toHaveLength(2);
  expect(started[1].body.expectedCostCredits).toBe(25);
  // The refused start held nothing, so the next press is a run of its own.
  expect(started[1].key).not.toBe(started[0].key);
});

test('a short balance opens the Top Up sheet on the page, and charges nothing', async ({ page, context }) => {
  await signIn(context);
  await answerRun(page, { runs: () => ({ status: 402, json: { code: 'insufficient_credits', error: 'Insufficient credits.' } }) });

  await openTemplate(page);
  await fillBoxes(page);
  await page.getByRole('button', { name: 'Generate · 24 credits' }).click();

  await expect(page.getByRole('dialog', { name: 'Top up credits' })).toBeVisible(COLD_PAGE);
  await expect(page).toHaveURL(new RegExp(`/templates/${SLUG}$`));
  await expect(page.getByText('Not enough credits for this run')).toBeVisible();
});

// #988's recheck: a Check again refused before the server looks its key up said nothing of the
// first attempt, and the page dropped it; a person can still give it up, as on the creators.
test('a Check again refused before its key is looked up keeps the start, and Start a new run gives it up', async ({ page, context }) => {
  await signIn(context);
  const { started } = await answerRun(page, {
    runs: (count) => (count === 1
      ? { status: 504, contentType: 'text/html', body: '<html><body>Gateway Timeout</body></html>' }
      : { status: 409, json: { code: 'PRESET_CHANGED', error: 'This template was just updated. Check it again, then generate.' } }),
  });

  await openTemplate(page);
  await fillBoxes(page);
  await page.getByRole('button', { name: 'Generate · 24 credits' }).click();
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible(COLD_PAGE);

  await page.getByRole('button', { name: 'Check again' }).click();
  // Words for the check, never the first start's "Check it again, then generate".
  await expect(page.getByText(/Check again cannot tell whether this run started/)).toBeVisible(COLD_PAGE);
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
  expect(started).toHaveLength(2);
  expect(started[1].key).toBe(started[0].key);

  await page.getByRole('button', { name: 'Start a new run' }).click();
  await expect(page.getByRole('button', { name: 'Generate · 24 credits' })).toBeEnabled(COLD_PAGE);
  await expect(page.getByText('Did it start?')).toHaveCount(0);
});

// Owner, 2026-11-02: a balance known to be short of the run is sold credits in Generate's place,
// before any file goes up.
test('a balance the page knows is short of the clip\'s price offers Top Up Credits in Generate\'s place', async ({ page, context }) => {
  await signIn(context);
  const { started, signed } = await answerRun(page, {
    runs: () => STARTED(60),
    quote: () => ({ json: { version: 3, costCredits: 60 } }),
  });

  await openTemplate(page);
  await fillBoxes(page);
  await page.getByRole('button', { name: 'Top Up Credits' }).click();
  await expect(page.getByRole('dialog', { name: 'Top up credits' })).toBeVisible(COLD_PAGE);
  // Nothing was sent: no start, and no file went up.
  expect(started).toHaveLength(0);
  expect(signed).toHaveLength(0);
});
