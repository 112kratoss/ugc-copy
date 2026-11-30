import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * A one-tap template's page (docs/plans/one-tap-templates-plan-2026-11-30.md): its demo, a box per
 * file it takes, the price, and the run, for /templates/e2e-one-tap, whose preset row and live
 * version the dev server's Supabase stub answers (tests/e2e/fixtures/one-tap-template.json). The
 * page is drawn by the server from those rows and prices the run with the code catalog, as the E2E
 * server's catalog is: Gemini Omni Video with a clip, 168 credits whatever its length.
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
  await expect(page.getByText('168 credits', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in to generate' })).toBeVisible();
  await expect(page.getByAltText('Example result')).toBeVisible();

  const html = await page.content();
  expect(html).not.toContain('E2E PLACEHOLDER PROMPT');
  expect(html).not.toContain('gemini-omni-video');
  expect(html).not.toContain('imageReferences');
});

test('a clip shorter than the template takes holds Generate, and a fitting one starts the run and shows the result', async ({ page, context }) => {
  await signIn(context);
  const started: Array<{ body: unknown; key: string | undefined }> = [];
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    if (pathname === '/api/uploads/media/sign') {
      const name = (request.postDataJSON() as { fileName: string }).fileName;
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
      started.push({ body: request.postDataJSON(), key: request.headers()['idempotency-key'] });
      return route.fulfill({
        json: {
          success: true,
          predictionId: 'kie-task-e2e',
          generationId: 'e2e00009-0000-4000-8000-0000000000a9',
          status: 'processing',
          remainingCredits: 332,
          cost: 168,
          catalogRevision: 'code',
          modelId: 'gemini-omni-video',
          preset: { slug: SLUG, version: 3 },
          statusPath: '/api/generate-video',
        },
      });
    }
    if (pathname === '/api/generate-video' && search === '?id=kie-task-e2e') {
      return route.fulfill({ json: { status: 'succeeded', output: 'https://example.supabase.co/storage/v1/object/public/generated/result.png' } });
    }
    const headers = { ...request.headers() };
    delete headers.authorization;
    return route.continue({ headers });
  });

  await openTemplate(page);
  const generate = page.getByRole('button', { name: 'Generate · 168 credits' });
  await expect(generate).toBeDisabled(COLD_PAGE);

  await page.locator('#template-input-photo').setInputFiles(PHOTO);
  await page.locator('#template-input-clip').setInputFiles(SHORT_CLIP);
  await expect(page.getByText('Use a clip of at least 4 seconds.')).toBeVisible();
  await expect(generate).toBeDisabled();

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
    expectedCostCredits: 168,
  });
});
