import { expect, test, type BrowserContext, type Locator, type Page, type Route } from '@playwright/test';

import linkOnlyPost from './fixtures/link-only-post.json';
import linkOnlyRecipePost from './fixtures/link-only-post-paid-recipe.json';

// "Anyone with the link" (owner, 2026-12-02; stored `unlisted`): a post in no feed, search or
// profile, which whoever holds its link opens, and may remix while its creator allows remixes.
//
// Three places draw it on the web. Studio gives a creation with no post a one-press "Share link",
// which makes such a post and copies its link. A post's visibility menu has it as the middle of
// three choices. And the post page opens for a visitor who was sent the link, says what it is, and
// offers its Remix, which names the post, since the link is what lets someone in.
//
// A paid recipe on such a post is on offer from the link (decision D5, 2026-12-04): the page of
// fixtures/link-only-post-paid-recipe.json offers its unlock as a public post's does, and sends
// nobody the prompt it sells.
//
// Studio and the Post Library read their data from the browser, so page.route answers them. The
// post page reads Supabase on the server: the dev server answers its reads for the post in
// fixtures/link-only-post.json (support/supabase-server-stub.cjs).

const COLD_PAGE = { timeout: 45_000 };
test.describe.configure({ timeout: 180_000 });

const LINK_ONLY_HINT = 'Not in Explore or the feed. People with the link can view and remix it.';

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

const READY_PROFILE = {
  id: 'workflow-user',
  username: 'maya-k',
  suggestedUsername: 'maya-k',
  displayName: 'Maya K',
  bio: null,
  avatarUrl: null,
  coverUrl: null,
  websiteUrl: null,
  twitterHandle: null,
  instagramHandle: null,
  tiktokHandle: null,
  location: null,
};

test.describe('Studio and the Post Library', () => {
  test.beforeEach(async ({ context, page }) => {
    await context.addCookies([
      // The bypass only accepts this exact value (see src/lib/e2e-auth.ts).
      { name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' },
    ]);
    await page.route('**/api/profile', (route) => json(route, READY_PROFILE));
  });

  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('Share link on a creation with no post makes a link-only post and copies its link', async ({ page, context }, testInfo) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://127.0.0.1:3100' });
    const CREATION = {
      id: 'gen-e2e-share-link',
      output_url: 'https://cdn.example.com/e2e/lantern.png',
      status: 'succeeded',
      created_at: '2026-12-01T10:00:00.000Z',
      completed_at: '2026-12-01T10:00:30.000Z',
      duration: 30,
      cost: 1,
      category: 'image',
      model: 'nano-banana-2',
      title: 'Lantern at dusk',
      description: '',
      prompt: 'A paper lantern at dusk, soft glow, 50mm',
      origin: 'creation',
      input_media: [],
      paywallPrefill: null,
      linked_post_id: null,
      archived_at: null,
    };
    const published: Array<Record<string, unknown>> = [];
    await page.route('**/api/posts?**', (route) => json(route, { posts: [] }));
    // The creation, and once its post is made, the creation with that post.
    await page.route('**/api/generations?**', (route) => json(route, {
      generations: [published.length === 0 ? CREATION : {
        ...CREATION,
        linked_post_id: 'post-e2e-share-link',
        linked_post_title: 'Lantern at dusk',
        linked_post_visibility: 'unlisted',
        linked_post_archived_at: null,
      }],
    }));
    await page.route('**/api/showcase/publish', (route) => {
      published.push(route.request().postDataJSON());
      return json(route, {
        success: true,
        postId: 'post-e2e-share-link',
        showcasePath: '/showcase/post-e2e-share-link',
        ownerPath: '/post/post-e2e-share-link/edit',
        resourceBundlePath: null,
        visibility: 'unlisted',
        resourceBundleStatus: null,
      });
    });

    await page.goto('/creations');
    const card = page.getByTestId(`creation-card-${CREATION.id}`);
    // Publish is the page's own script's sign: the card is drawn from the browser's read.
    await expect(card.getByRole('link', { name: 'Publish' })).toBeVisible(COLD_PAGE);
    // The menu closes at any scroll, as a fixed menu must (useAnchoredMenu), and the card sits
    // below the fold: a click that scrolls it into view is followed by that scroll's event, which
    // would close the menu the click opened. So the scroll is over before the press.
    const more = card.getByRole('button', { name: 'More actions for Lantern at dusk' });
    await more.scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await more.click();
    const menu = page.getByRole('menu', { name: 'More actions for Lantern at dusk' });
    await expect(menu.getByRole('menuitem', { name: 'Share link' })).toBeVisible();
    for (const item of await menu.getByRole('menuitem').all()) await expect(item).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath('studio-share-link-menu.png') });
    await menu.getByRole('menuitem', { name: 'Share link' }).click();

    await expect(page.getByText('Link copied. Anyone with the link can view and remix it.')).toBeVisible();
    // One request, for a link-only post under the creation's own title, with none of its inputs,
    // and never over a post the creation already has.
    expect(published).toEqual([{
      generationId: CREATION.id,
      visibility: 'unlisted',
      title: 'Lantern at dusk',
      shareInputMediaForRemix: false,
      onlyIfUnposted: true,
    }]);
    const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    expect(copied.pathname).toBe('/showcase/post-e2e-share-link');
    // The card is a posted creation's now, and says which kind.
    // Its badge and its visibility control both say so.
    await expect(card.getByText('Link only', { exact: true })).toHaveCount(2);
    // Its visibility control fits the card's linked-post box (owner, 2026-12-03): spelled out,
    // "Anyone with the link" was wider than the box and lay over the box's label and title.
    const trigger = card.getByRole('button', { name: 'Visibility of Lantern at dusk: Link only (Anyone with the link)' });
    // Measured on the narrowest card the grid makes (its tracks are 16rem at least), where the box is tightest.
    await card.evaluate((element) => { (element as HTMLElement).style.width = '16rem'; });
    const triggerBox = (await trigger.boundingBox())!;
    const textBox = (locator: Locator) => locator.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const { left, right, top, bottom } = range.getBoundingClientRect();
      return { left, right, top, bottom };
    });
    const linkedPostLabel = await textBox(card.getByText('Linked post', { exact: true }));
    expect(linkedPostLabel.right, 'the label ends before the control begins').toBeLessThanOrEqual(triggerBox.x);
    const linkedPostTitle = (await card.getByRole('link', { name: 'Open post' }).getByText('Lantern at dusk').boundingBox())!;
    expect(linkedPostTitle.width, 'the post title has room to be read').toBeGreaterThan(40);
    // Under its short name; its accessible name, above, adds the whole one, which the menu keeps.
    await expect(trigger).toHaveText('Link only');
    await page.screenshot({ path: testInfo.outputPath('studio-shared-by-link.png') });
  });

  test('a post’s visibility menu offers the three choices, and sets one shared by link', async ({ page }, testInfo) => {
    const POST = {
      id: 'post-e2e-link-menu',
      generationId: null,
      visibility: 'private',
      archivedAt: null,
      mediaUrl: null,
      mediaKind: null,
      mediaItems: [],
      title: 'Window light study',
      description: '',
      prompt: '',
      body: 'A note on window light, for the people I send it to.',
      category: 'text',
      postFormat: 'text',
      sourceKind: 'manual',
      sourceTool: null,
      sourceLabel: 'Magicbooklet',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      publicPath: null,
      ownerPath: '/post/post-e2e-link-menu/edit',
      resourcePath: null,
      canShare: false,
      bundle: null,
    };
    const changes: Array<Record<string, unknown>> = [];
    await page.route('**/api/generations?**', (route) => json(route, { generations: [], pagination: { hasMore: false, nextCursor: null } }));
    await page.route('**/api/posts?**', (route) => json(route, { posts: [POST], pageInfo: { hasMore: false, nextOffset: null } }));
    await page.route(`**/api/posts/${POST.id}`, (route) => {
      changes.push(route.request().postDataJSON());
      return json(route, {
        success: true,
        postId: POST.id,
        visibility: 'unlisted',
        ownerPath: POST.ownerPath,
        showcasePath: `/showcase/${POST.id}`,
        resourceBundleStatus: null,
      });
    });

    await page.goto('/creations?view=posts');
    await page.getByRole('button', { name: 'Visibility of Window light study: Private' }).click(COLD_PAGE);
    const choices = page.getByRole('menuitemradio');
    await expect(choices).toHaveCount(3);
    await expect(choices.nth(0)).toContainText('Public');
    await expect(choices.nth(1)).toContainText('Anyone with the link');
    await expect(choices.nth(1)).toContainText(LINK_ONLY_HINT);
    await expect(choices.nth(2)).toContainText('Private');
    // The card sits low in this window and the menu cannot be scrolled to (a scroll closes it),
    // so it opens above its trigger: every choice is in the window.
    for (const index of [0, 1, 2]) await expect(choices.nth(index)).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath('visibility-menu-three-choices.png') });
    await choices.nth(1).click();

    await expect(page.getByText('Anyone with the link can see this post.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Visibility of Window light study: Anyone with the link' })).toBeVisible();
    expect(changes).toEqual([expect.objectContaining({ visibility: 'unlisted' })]);
  });
});

function base64url(value: string) {
  return Buffer.from(value).toString('base64url');
}

// The E2E user (src/lib/e2e-auth.ts) as Supabase's auth describes them to the browser.
const user = {
  id: 'workflow-user',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'workflow-user@example.com',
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
    base64url(JSON.stringify({
      sub: user.id, aud: 'authenticated', role: 'authenticated', exp: EXPIRES_AT,
      email: user.email, is_anonymous: false, session_id: 'e2e-session',
    })),
    'e2e-signature',
  ].join('.'),
  token_type: 'bearer',
  expires_in: 365 * 24 * 3600,
  expires_at: EXPIRES_AT,
  refresh_token: 'e2e-refresh-token',
  user,
};

/** Signed in as the E2E user, who is not the post's creator: someone the link was sent to. */
async function signInAsLinkHolder(context: BrowserContext) {
  await context.addCookies([{ name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' }]);
  const cookie = `sb-example-auth-token=base64-${base64url(JSON.stringify(session))}`;
  await context.addInitScript((value) => {
    document.cookie = `${value}; path=/; SameSite=Lax`;
  }, cookie);
  await context.route('https://example.supabase.co/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (pathname === '/auth/v1/token') return route.fulfill({ json: session });
    const single = (route.request().headers().accept ?? '').includes('vnd.pgrst.object');
    if (pathname === '/rest/v1/profiles') {
      const row = { display_name: 'E2E Creator', avatar_url: null, credits: 25 };
      return route.fulfill({ json: single ? row : [row] });
    }
    if (pathname.startsWith('/rest/v1/')) return route.fulfill(single ? { status: 406, json: {} } : { json: [] });
    return route.fulfill({ status: 404, json: {} });
  });
}

async function answerNothingElse(page: Page) {
  await page.route('**/api/**', (route) => route.fulfill({ status: 503, json: { error: 'Not answered offline' } }));
}

test.describe('the page of a post shared by link', () => {
  const POST_PAGE = `/showcase/${linkOnlyPost.post.id}`;

  test('opens for a visitor who holds the link, says what it is, and stays out of search engines', async ({ page, context }, testInfo) => {
    await context.route('https://example.supabase.co/**', (route) => route.fulfill({ status: 401, json: {} }));
    await answerNothingElse(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(POST_PAGE);

    const head = page.getByTestId('canonical-post-head');
    await expect(head.getByRole('heading', { level: 1, name: linkOnlyPost.post.title })).toBeVisible(COLD_PAGE);
    const mark = head.getByText('Link only', { exact: true });
    await expect(mark).toBeVisible();
    await expect(mark).toHaveAttribute('title', 'Anyone with the link');
    await expect(page.getByRole('button', { name: 'Remix', exact: true })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    await page.screenshot({ path: testInfo.outputPath('link-only-post-page.png') });
  });

  test('its Remix, pressed by someone signed in, names the post the link is of', async ({ page, context }) => {
    const REMIX_PAGE = `/create-image?remix=${linkOnlyPost.post.generation_id}&remixPost=${linkOnlyPost.post.id}`;
    const calls: string[] = [];
    await signInAsLinkHolder(context);
    await answerNothingElse(page);
    await page.route('**/api/showcase/remix', (route) => {
      calls.push(`${route.request().method()} remix ${route.request().postData() ?? ''}`);
      return route.fulfill({ json: { success: true, redirectTo: REMIX_PAGE } });
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(POST_PAGE);

    await expect(page.getByRole('heading', { level: 1, name: linkOnlyPost.post.title })).toBeVisible(COLD_PAGE);
    const remix = page.getByRole('button', { name: 'Remix', exact: true });
    await expect(remix).toBeVisible();
    // The session reaches the page after its script runs: until then a Remix pressed leads to /login.
    await expect(page.getByRole('link', { name: /^Sign in/ })).toHaveCount(0, COLD_PAGE);
    // A press before the page's script has taken the row over is dropped (the fifth gotcha in
    // .claude/rules/e2e.md), so the click is repeated until the page answers it.
    await expect(async () => {
      if (calls.length === 0) await remix.click({ timeout: 2_000 });
      expect(calls.length).toBeGreaterThan(0);
    }).toPass({ timeout: 45_000 });

    // The remix page compiles on this first request for it.
    await page.waitForURL((url) => `${url.pathname}${url.search}` === REMIX_PAGE, { timeout: 90_000, waitUntil: 'commit' });
    expect(calls).toEqual([`POST remix ${JSON.stringify({ postId: linkOnlyPost.post.id })}`]);
  });

  // Owner, 2026-12-03: the run the remix starts names the post as well as the creation, since the
  // server starts from an original shared by link for its post id alone.
  test('the run that Remix starts names the post beside its creation', async ({ page, context }) => {
    const GENERATION = linkOnlyPost.post.generation_id;
    const POST = linkOnlyPost.post.id;
    const REMIX_PAGE = `/create-image?remix=${GENERATION}&remixPost=${POST}`;
    const PROMPT = 'A harbour at first light, fishing boats, mist over still water.';
    type Run = { kind?: string; modelId?: string; catalogRevision?: string; settings?: Record<string, unknown> };
    const quote = (run: Run) => ({
      modelId: run.modelId ?? 'unknown',
      catalogRevision: run.catalogRevision ?? 'unknown',
      normalizedSettings: run.settings ?? {},
      costCredits: 8,
    });
    const starts: Array<Record<string, unknown>> = [];
    let remixPressed = false;
    await signInAsLinkHolder(context);
    // Anything not answered here goes on to the dev server without the made-up session's token
    // (the model catalog, which the creator needs).
    await page.route('**/api/**', (route) => {
      const headers = { ...route.request().headers() };
      delete headers.authorization;
      return route.continue({ headers });
    });
    await page.route('**/api/generation-models/quote', (route) => route.fulfill({ json: quote(route.request().postDataJSON() as Run) }));
    await page.route('**/api/generation-models/quotes', (route) => {
      const { quotes } = route.request().postDataJSON() as { quotes: Run[] };
      return route.fulfill({ json: { quotes: quotes.map((run) => ({ ok: true, quote: quote(run) })) } });
    });
    await page.route('**/api/showcase/remix', (route) => {
      remixPressed = true;
      return route.fulfill({ json: { success: true, redirectTo: REMIX_PAGE } });
    });
    await page.route('**/api/remix-source?**', (route) => route.fulfill({
      json: {
        generation: { id: GENERATION, title: linkOnlyPost.post.title, prompt: PROMPT, category: 'image', model: 'nano-banana-2' },
        result: { mediaType: 'image', url: null },
        inputs: {},
        workflowSettings: { model: 'nano-banana-2', aspectRatio: '1:1', resolution: '1K' },
        restoreIssues: [],
      },
    }));
    await page.route(`**/api/showcase/posts/${POST}`, (route) => route.fulfill({
      json: {
        success: true,
        item: { id: POST, title: linkOnlyPost.post.title, creator: { id: 'creator-harbour', username: 'harbour', name: 'Harbour', avatar: null } },
      },
    }));
    await page.route('**/api/generations**', (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { generations: [] } });
      starts.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({
        json: {
          success: true,
          predictionId: 'pred-e2e',
          generationId: 'gen-e2e',
          status: 'processing',
          remainingCredits: 17,
          cost: 8,
          catalogRevision: 'e2e',
          modelId: 'nano-banana-2',
        },
      });
    });
    await page.route('**/api/generate-image?id=**', (route) => route.fulfill({ json: { status: 'processing', timing: null } }));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(POST_PAGE);

    await expect(page.getByRole('heading', { level: 1, name: linkOnlyPost.post.title })).toBeVisible(COLD_PAGE);
    const remix = page.getByRole('button', { name: 'Remix', exact: true });
    await expect(page.getByRole('link', { name: /^Sign in/ })).toHaveCount(0, COLD_PAGE);
    // A press before the page's script has taken the row over is dropped: repeated until answered.
    await expect(async () => {
      if (!remixPressed) await remix.click({ timeout: 2_000 });
      expect(remixPressed).toBe(true);
    }).toPass({ timeout: 45_000 });
    await page.waitForURL((url) => `${url.pathname}${url.search}` === REMIX_PAGE, { timeout: 90_000, waitUntil: 'commit' });

    // The original's prompt is on the form, so the remix was read; Generate is the page's own
    // script's sign, enabled once its quote is in.
    await expect(page.getByRole('textbox', { name: 'Prompt' })).toHaveValue(PROMPT, { timeout: 90_000 });
    const generate = page.getByRole('button', { name: 'Generate · 8 credits' });
    await expect(generate).toBeEnabled(COLD_PAGE);
    await generate.click();

    await expect.poll(() => starts.length, COLD_PAGE).toBe(1);
    expect(starts[0]).toMatchObject({ kind: 'image', sourceGenerationId: GENERATION, sourcePostId: POST });
  });
});

// Decision D5 (owner, 2026-12-02 and 2026-12-04): a paid recipe on a post shared by link is
// unlockable from the link, and listed nowhere. The page is the one place it is offered.
test.describe('the page of a post shared by link that has a paid recipe', () => {
  const POST_PAGE = `/showcase/${linkOnlyRecipePost.post.id}`;
  const PROMPT = linkOnlyRecipePost.bundle.prompt_text;

  test('offers the unlock to a visitor who holds the link, and sends the prompt to nobody', async ({ page, context }, testInfo) => {
    await context.route('https://example.supabase.co/**', (route) => route.fulfill({ status: 401, json: {} }));
    await answerNothingElse(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    const response = await page.goto(POST_PAGE);
    // What the server sent: the recipe's offer, and none of what it sells.
    const html = await response!.text();
    expect(html).not.toContain(PROMPT);
    expect(html).not.toContain('E2E-LINK-ONLY-PAID-PROMPT');

    const head = page.getByTestId('canonical-post-head');
    await expect(head.getByRole('heading', { level: 1, name: linkOnlyRecipePost.post.title })).toBeVisible(COLD_PAGE);
    await expect(head.getByText('Link only', { exact: true })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);

    // The recipe's panel, at its price, as a public post's reads to a visitor.
    const recipe = page.getByTestId('canonical-post-recipe');
    await expect(recipe).toBeVisible();
    await expect(recipe).toContainText('900 credits');
    await expect(recipe).not.toContainText('E2E-LINK-ONLY-PAID-PROMPT');
    // Its Remix is the recipe's: locked at the price, not open and not gone.
    const lockedRemix = page.getByRole('link', {
      name: `Unlock the recipe to remix ${linkOnlyRecipePost.post.title}, 900 credits`,
    }).first();
    await expect(lockedRemix).toBeVisible();
    await expect(lockedRemix).toContainText('Remix · 900 credits');
    await expect(lockedRemix).toHaveAttribute('href', '#recipe');
    // And the unlock itself, in the recipe's panel: at its price, in credits.
    await expect(recipe.getByRole('button', { name: /Use 900 credits/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remix', exact: true })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('E2E-LINK-ONLY-PAID-PROMPT');
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    await page.screenshot({ path: testInfo.outputPath('link-only-post-paid-recipe.png'), fullPage: true });
  });

  // The route a reader's own recipe read and the app both ask: a link holder is answered the
  // locked recipe, never stored by a cache, with nothing of what it sells.
  test('its recipe route answers a link holder the locked recipe, uncached', async ({ request }) => {
    const response = await request.get(`/api/posts/${linkOnlyRecipePost.post.id}/resource-bundle`);
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('private, no-store');
    const body = await response.json();
    expect(body.bundle).toMatchObject({
      id: linkOnlyRecipePost.bundle.id,
      accessMode: 'paid',
      priceUsdCents: 900,
      viewerCanAccess: false,
      resources: null,
    });
    expect(JSON.stringify(body)).not.toContain('E2E-LINK-ONLY-PAID-PROMPT');
  });
});
