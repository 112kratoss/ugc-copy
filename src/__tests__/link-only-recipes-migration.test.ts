import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATIONS = path.join(process.cwd(), 'supabase/migrations');
const MIGRATION = '20261203195625_link_only_recipes.sql';

function readMigration(name: string) {
  return readFileSync(path.join(MIGRATIONS, name), 'utf8');
}

function functionText(sql: string, start: string) {
  const from = sql.indexOf(start);
  expect(from, `${start} is in the migration`).toBeGreaterThanOrEqual(0);
  return sql.slice(from, sql.indexOf('$$;', from) + 3);
}

const withoutComments = (sql: string) => sql.replace(/^\s*--.*$/gm, '');
const squeezed = (sql: string) => withoutComments(sql).replace(/\s+/g, ' ').trim();

/**
 * A recipe on a link-only post (decision D5; owner, 2026-12-02 and 2026-12-04): on
 * offer from the link, in no list. The behaviour is asserted by pgTAP
 * (link_only_recipes.test.sql); this pins the migration's shape: that each function
 * it replaces differs from its last definition by the link-only rule alone, and
 * that nothing which takes money or builds a list is touched.
 */
describe('link-only recipes', () => {
  const sql = readMigration(MIGRATION);
  const body = withoutComments(sql);

  it('runs in a transaction of its own that gives up on a lock', () => {
    expect(body.trim().startsWith("BEGIN;\nSET LOCAL lock_timeout = '5s';")).toBe(true);
    expect(body.trim().endsWith('COMMIT;')).toBe(true);
  });

  it('says how it deploys and what it locks', () => {
    expect(sql).toMatch(/-- Deployment: applies before the code that reads a link-only recipe/);
    expect(sql).toMatch(/-- Locks: none on a table/);
  });

  it('is the newest definition of the three functions it replaces', () => {
    const later = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql') && name > MIGRATION);
    for (const name of later) {
      const other = readMigration(name);
      expect(other, name).not.toMatch(/FUNCTION public\.validate_post_resource_bundle_write\(/);
      expect(other, name).not.toMatch(/FUNCTION public\.sync_post_resource_bundle_exposure\(/);
      expect(other, name).not.toMatch(/FUNCTION public\.apply_post_resource_bundle_mutation\(/);
    }
  });

  it('lets a recipe be published on a public or a link-only post, and changes nothing else of the write rule', () => {
    const before = functionText(
      readMigration('20260901175000_allow_deletion_cascade_through_content_freeze.sql'),
      'CREATE OR REPLACE FUNCTION public.validate_post_resource_bundle_write()',
    );
    const after = functionText(sql, 'CREATE OR REPLACE FUNCTION public.validate_post_resource_bundle_write()');

    const oldRule = "IF NEW.status = 'published' AND v_post.visibility IS DISTINCT FROM 'public' THEN "
      + "RAISE EXCEPTION 'Only public posts can publish resource bundles'; END IF;";
    const newRule = "IF NEW.status = 'published' AND coalesce(v_post.visibility, '') NOT IN ('public', 'unlisted') THEN "
      + "RAISE EXCEPTION 'Only public or link-only posts can publish resource bundles'; END IF;";
    expect(squeezed(before)).toContain(oldRule);
    expect(squeezed(after)).toBe(squeezed(before).replace(oldRule, newRule));
  });

  describe('the exposure sync', () => {
    const before = functionText(
      readMigration('20261027172920_sold_recipes_can_be_corrected.sql'),
      'CREATE OR REPLACE FUNCTION public.sync_post_resource_bundle_exposure()',
    );
    const after = functionText(sql, 'CREATE OR REPLACE FUNCTION public.sync_post_resource_bundle_exposure()');
    const text = squeezed(after);

    it('reads three states of a post: listed, on show by link, neither', () => {
      expect(text).toContain("v_listed boolean := NEW.visibility = 'public' AND NEW.archived_at IS NULL;");
      expect(text).toContain("v_by_link boolean := NEW.visibility = 'unlisted' AND NEW.archived_at IS NULL;");
      expect(text).toMatch(/IF v_listed THEN .* ELSIF v_by_link THEN .* ELSE .* END IF;/);
    });

    it('keeps the public branch and the private branch as they were', () => {
      const old = squeezed(before);
      // The promotion of a draft that passes the listing check, word for word.
      const promote = old.slice(old.indexOf('UPDATE public.post_resource_bundles AS bundles SET status = \'published\''), old.indexOf('ELSE'));
      expect(promote).toContain('public.post_resource_bundle_quality_issue_for(bundles.id) IS NULL');
      expect(text).toContain(promote.trim());
      // Everything from ELSE on (the demotion, the asset's unlisting, the sold
      // asset's return) with the one variable renamed.
      const tail = old.slice(old.indexOf('ELSE')).replace('IF v_exposed AND', 'IF v_listed AND');
      expect(text.endsWith(tail)).toBe(true);
    });

    it('puts a recipe on offer by link without the listing check, never a retired one or a hidden post', () => {
      const byLink = text.slice(text.indexOf('ELSIF v_by_link THEN'), text.indexOf('ELSE UPDATE'));
      expect(byLink).toContain("SET status = 'published'");
      expect(byLink).toContain('AND bundles.retired_at IS NULL');
      expect(byLink).toContain("AND coalesce(NEW.review_status, 'visible') <> 'hidden'");
      expect(byLink).not.toContain('post_resource_bundle_quality_issue_for');
    });

    it('keeps the linked marketplace asset unlisted off a public post', () => {
      const byLink = text.slice(text.indexOf('ELSIF v_by_link THEN'), text.indexOf('ELSE UPDATE'));
      expect(byLink).toContain("UPDATE public.marketplace_assets AS assets SET status = 'unlisted'");
      // The one statement that lists an asset again asks for a public post.
      const activations = text.split("SET status = 'active'");
      expect(activations).toHaveLength(2);
      expect(activations[0].trimEnd().endsWith("IF v_listed AND coalesce(NEW.review_status, 'visible') = 'visible' THEN UPDATE public.marketplace_assets AS assets")).toBe(true);
    });

    it('grades a recipe that arrives on public from a link-only post, and only then', () => {
      const listed = text.slice(text.indexOf('IF v_listed THEN'), text.indexOf('ELSIF v_by_link THEN'));
      expect(listed).toContain(
        "IF OLD.visibility = 'unlisted' THEN UPDATE public.post_resource_bundles AS bundles SET status = 'draft', "
        + "updated_at = timezone('utc'::text, now()) WHERE bundles.post_id = NEW.id AND bundles.owner_user_id = NEW.user_id "
        + "AND bundles.status = 'published' AND public.post_resource_bundle_quality_issue_for(bundles.id) IS NOT NULL; END IF;",
      );
    });

    it('stays out of reach of the Data API roles', () => {
      expect(squeezed(sql)).toContain(
        'REVOKE ALL ON FUNCTION public.sync_post_resource_bundle_exposure() FROM PUBLIC, anon, authenticated;',
      );
    });
  });

  describe('the recipe save', () => {
    const before = functionText(
      readMigration('20261027172920_sold_recipes_can_be_corrected.sql'),
      'CREATE OR REPLACE FUNCTION public.apply_post_resource_bundle_mutation(',
    );
    const after = functionText(sql, 'CREATE OR REPLACE FUNCTION public.apply_post_resource_bundle_mutation(');

    it('is the last definition with one step added before its answer', () => {
      const old = squeezed(before);
      const now = squeezed(after);
      const answer = 'RETURN QUERY SELECT v_bundle_id, v_bundle_status; END; $$;';
      expect(old.endsWith(answer)).toBe(true);
      expect(now.endsWith(answer)).toBe(true);
      expect(now.startsWith(old.slice(0, old.length - answer.length))).toBe(true);
    });

    it('puts a saved recipe on offer only when the stored post is on show by link', () => {
      const step = squeezed(after).slice(squeezed(after).indexOf("IF v_bundle_id IS NOT NULL AND p_post_visibility = 'unlisted' THEN"));
      expect(step).toContain("AND posts.visibility = 'unlisted'");
      expect(step).toContain('AND posts.archived_at IS NULL');
      expect(step).toContain("AND coalesce(posts.review_status, 'visible') <> 'hidden'");
      // The answer is the stored status, read after the step.
      expect(step).toContain('SELECT bundles.status INTO v_bundle_status FROM public.post_resource_bundles AS bundles WHERE bundles.id = v_bundle_id;');
    });

    it('leaves the long save under it alone, and stays the service role’s', () => {
      expect(body).not.toMatch(/FUNCTION public\.apply_post_resource_bundle_mutation_unlocked_20260806\(/);
      expect(squeezed(sql)).toContain(
        'REVOKE ALL ON FUNCTION public.apply_post_resource_bundle_mutation(uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;',
      );
      expect(squeezed(sql)).toContain(
        'GRANT EXECUTE ON FUNCTION public.apply_post_resource_bundle_mutation(uuid, uuid, text, text, jsonb) TO service_role;',
      );
    });
  });

  it('writes no stored row: a recipe goes on offer at its post\u2019s next save or visibility change', () => {
    // Outside the three function bodies there is no statement that writes a table
    // (composer-prompt-boilerplate.test.ts refuses a migration that rewrites recipes).
    const outside = body.replace(/CREATE OR REPLACE FUNCTION[\s\S]*?\$\$;/g, '');
    expect(outside).not.toMatch(/\b(UPDATE|INSERT INTO|DELETE FROM)\b/i);
    expect(outside).not.toMatch(/\bDO \$\$/);
  });

  it('touches no function that takes money, records a sale or builds a list', () => {
    const defined = [...body.matchAll(/CREATE OR REPLACE FUNCTION public\.([a-z0-9_]+)\(/g)].map((match) => match[1]);
    expect(defined.sort()).toEqual([
      'apply_post_resource_bundle_mutation',
      'sync_post_resource_bundle_exposure',
      'validate_post_resource_bundle_write',
    ]);
    for (const untouched of [
      'unlock_post_resource_bundle_with_credits',
      'unlock_free_post_resource_bundle',
      'get_post_resource_bundle_cash_quote',
      'record_post_resource_bundle_cash_order',
      'create_mobile_purchase_intent',
      'complete_mobile_post_resource_purchase',
      'complete_mobile_purchase',
      'refresh_marketplace_bundle_listings',
      'list_marketplace_resource_bundles',
      'list_showcase_top_sales_post_ids',
      'get_creator_profile_stats',
      'refresh_post_search_documents',
    ]) {
      expect(body, untouched).not.toContain(untouched);
    }
    expect(body).not.toMatch(/ALTER TABLE|CREATE POLICY|GRANT [A-Z, ]+ ON (TABLE )?public\./i);
  });

  it('leaves every list asking for a public post', () => {
    // The newest definition of each list still names the public post it needs. A
    // migration that redefines one must keep the test or move this pin with it.
    const newest = (signature: string) => {
      const names = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort().reverse();
      for (const name of names) {
        const text = readMigration(name);
        const from = text.lastIndexOf(signature);
        if (from < 0) continue;
        // To the statement after it: every one of these is followed by its REVOKE.
        const end = text.indexOf('\nREVOKE ', from);
        return squeezed(text.slice(from, end < 0 ? undefined : end));
      }
      throw new Error(`${signature} is defined nowhere`);
    };
    expect(newest('CREATE OR REPLACE FUNCTION public.refresh_marketplace_bundle_listings(')).toContain("posts.visibility = 'public'");
    expect(newest('CREATE OR REPLACE FUNCTION public.list_showcase_top_sales_post_ids(')).toContain("posts.visibility = 'public'");
    expect(newest('CREATE OR REPLACE FUNCTION public.refresh_post_search_documents(')).toContain("posts.visibility = 'public'");
    expect(newest('CREATE OR REPLACE FUNCTION public.get_creator_profile_stats(')).toContain("visibility = 'public'");
    expect(newest('CREATE OR REPLACE FUNCTION public.list_marketplace_resource_bundles(')).toContain('listings.listable');
  });
});
