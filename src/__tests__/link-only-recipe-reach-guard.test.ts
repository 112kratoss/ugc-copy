import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A recipe on a post shared by link (decision D5; owner, 2026-12-02 and
 * 2026-12-04) is unlockable from the link and listed nowhere: not in the
 * marketplace, search, a storefront others see, a feed or the sitemap.
 *
 * Two things keep it out of every list, and this pins both.
 *
 * In the database a recipe's `published` now means "on offer from its post",
 * and each list asks for a public post itself
 * (`link-only-recipes-migration.test.ts`, `link_only_recipes.test.sql`).
 *
 * In the app the recipe's post is read public-only everywhere but one place:
 * `getPostResourceBundleDetailByPostId`, for a caller that says its own request
 * named the post (`reachedByPostId`). A link-only post answers only to its post
 * id, and so does its recipe. This file names the callers that may say so, and
 * holds the one read that takes an unlisted post to that one caller, so a list
 * cannot gain a link-only recipe by copying an option. What the read answers is
 * `post-resource-bundles-server.test.ts`'s ("a recipe on a post shared by link").
 */

const SRC = path.join(process.cwd(), 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === '__tests__' || name === 'node_modules') return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });
}

const withoutComments = (source: string) => source
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

const read = (file: string) => withoutComments(readFileSync(path.join(SRC, file), 'utf8'));

describe('a link-only recipe is reached by its post id alone', () => {
  const files = sourceFiles(SRC).map((file) => path.relative(SRC, file));
  const naming = files.filter((file) => read(file).includes('reachedByPostId')).sort();

  it('only the reads of a post someone named say so', () => {
    expect(naming).toEqual([
      // The three buy routes, `/api/posts/<id>/resource-bundle/{order,unlock-free,unlock-with-credits}`:
      // the check every one of them runs before it sells.
      'lib/marketplace-viewer-filter.ts',
      // `GET /api/posts/<id>/resource-bundle`: a reader's own read of the recipe, the app's included.
      'lib/post-resource-bundle-route-service.ts',
      // The detail read itself, which takes the option.
      'lib/post-resource-bundles-server.ts',
      // The post page, whose row is found by the post's own id when it is shared by link.
      'lib/public-posts.ts',
    ]);
  });

  it('each of them hands the detail read the post id its own request carried', () => {
    const callOf = (file: string) => {
      const source = read(file);
      const at = source.indexOf('reachedByPostId: true');
      expect(at, `${file} sets it`).toBeGreaterThan(0);
      expect(source.indexOf('reachedByPostId', at + 1), `${file} sets it once`).toBe(-1);
      // From the call that the option belongs to: its first argument is the post.
      const call = source.slice(source.lastIndexOf('(', source.lastIndexOf('{', at)) - 60, at);
      return call.replace(/\s+/g, ' ');
    };
    // The route's own `postId` parameter, passed straight through.
    expect(callOf('lib/post-resource-bundle-route-service.ts')).toContain('getDetailByPostId(postId, {');
    // The buy route's own post id, the `postId` this check is called with.
    expect(callOf('lib/marketplace-viewer-filter.ts')).toMatch(/getPostResourceBundleDetailByPostId\)\(\s*postId,\s*\{/);
    // The row `fetchPublicPostRow` read: a link-only one only ever by its own id
    // (`link-only-posts-stay-out-of-lists.test.ts`).
    expect(callOf('lib/public-posts.ts')).toContain('getPostResourceBundleDetailByPostId(row.id, {');
  });

  // The readers that reach a recipe some other way, and so must never say it:
  // the marketplace's detail (by a recipe or asset id), the buyer library, the
  // owner's views, an agent's read. A link-only recipe is none to each of them
  // unless the reader owns or bought it.
  it('no list, storefront, library or agent read says so', () => {
    for (const file of [
      'lib/marketplace-resource-detail-route-adapter-service.ts',
      'lib/viewer-unlock-detail.ts',
      'lib/owner-posts.ts',
      'lib/agent-post-read.ts',
      'lib/mcp-server-service.ts',
      'lib/showcase-feed.ts',
      'lib/creator-profile.ts',
    ]) {
      expect(files, file).toContain(file);
      expect(naming, file).not.toContain(file);
    }
    expect(naming.filter((file) => file.startsWith('app/'))).toEqual([]);
  });

  describe('inside the recipe module', () => {
    const source = read('lib/post-resource-bundles-server.ts');

    it('the option is off unless a caller sets it', () => {
      expect(source).toContain('reachedByPostId = false,');
    });

    it('only the detail read makes the link scope, and only from that option', () => {
      const made = [...source.matchAll(/\?\s*'link'/g)];
      expect(made).toHaveLength(1);
      const around = source.slice(made[0].index - 200, made[0].index + 40).replace(/\s+/g, ' ');
      expect(around).toContain(
        "const postScope: LinkedPostScope = viewerIsOwner ? 'owner' : viewerHasPurchased ? 'entitled' : reachedByPostId ? 'link' : 'public';",
      );
      // And nothing passes the scope as a literal: every other read's is 'public', 'entitled' or 'owner'.
      expect(source).not.toMatch(/postScope:\s*'link'/);
      expect(source).not.toMatch(/loadLinkedPostMap\([^)]*'link'/);
    });

    it('the link scope reads one post, the one named, through the one read that takes an unlisted post', () => {
      // Defined once, called once, from the loader's first read.
      expect(source.split('readPostOnShowByLink(')).toHaveLength(3);
      expect(source.replace(/\s+/g, ' ')).toContain(
        "let result: LinkedPostQueryResult = requestedScope === 'link' ? await readPostOnShowByLink(adminSupabase, uniquePostIds[0]) : await buildPostQuery(true);",
      );
      // Never a page of posts.
      expect(source.replace(/\s+/g, ' ')).toContain(
        "if (requestedScope === 'link' && uniquePostIds.length !== 1) { return new Map<string, LinkedPostRead>(); }",
      );
      // Its post is on show: public or shared by link, live, visible in review.
      const reader = source.slice(source.indexOf('function readPostOnShowByLink('));
      expect(reader.slice(0, reader.indexOf('\n}\n')).replace(/\s+/g, ' ')).toContain(
        ".eq('id', postId) .in('visibility', ['public', 'unlisted']) .is('archived_at', null) .eq('review_status', 'visible')",
      );
      // Every fallback read under it is the public one.
      expect(source).toContain("const scope: Exclude<LinkedPostScope, 'link'> = requestedScope === 'link' ? 'public' : requestedScope;");
      // And that is the module's only query for an unlisted post. Its three
      // other mentions of one are checks on a row already read: the saved-inputs
      // gate's two (the post's own eligibility and its link-only branch) and the
      // publish transaction's answer.
      expect(source.match(/'unlisted'/g)).toHaveLength(4);
      expect(source.match(/\.(?:in|eq|or)\([^)]*unlisted[^)]*\)/g)).toEqual([
        ".in('visibility', ['public', 'unlisted'])",
      ]);
    });

    it('what a link holder is shown is the public presentation, never the owner’s', () => {
      expect(source.replace(/\s+/g, ' ')).toContain(
        "hydrateBundleRows([row], countryCode, viewerIsOwner ? 'owner' : 'public', false, { postScope,",
      );
    });
  });

  // An agent is told of a recipe only on a public post (the plan's choice 9, D7).
  it('an agent’s read tells of a recipe on a public post alone', () => {
    const source = read('lib/agent-post-read.ts').replace(/\s+/g, ' ');
    expect(source).toContain("toAgentPostResource(resource, row.user_id === viewerUserId, agentPostVisibility(row.visibility) === 'public')");
  });

  // A link-only recipe's answer names a post that is in no list: never stored
  // by a shared cache, for a visitor either.
  it('the recipe route never lets a shared cache keep a link-only recipe', () => {
    const service = read('lib/post-resource-bundle-route-service.ts').replace(/\s+/g, ' ');
    expect(service).toContain("detail.post?.visibility === 'unlisted'");
    expect(service).toContain('sharedByLink: true');
    const adapter = read('lib/post-resource-bundle-route-adapter-service.ts').replace(/\s+/g, ' ');
    expect(adapter).toContain('getViewerAwareApiCacheControl(hasAuthorizationHeader || result.sharedByLink === true)');
  });
});
