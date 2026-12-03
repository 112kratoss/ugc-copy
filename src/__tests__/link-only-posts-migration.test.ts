import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function readMigration(name: string) {
  return readFileSync(path.join(process.cwd(), 'supabase/migrations', name), 'utf8');
}

function functionText(sql: string, start: string) {
  const from = sql.indexOf(start);
  expect(from, `${start} is in the migration`).toBeGreaterThanOrEqual(0);
  return sql.slice(from, sql.indexOf('$$;', from) + 3);
}

const withoutComments = (sql: string) => sql.replace(/^\s*--.*$/gm, '');

/**
 * Link-only posts (owner, 2026-12-02): `unlisted` is stored as asked again, and a
 * remix of a link-only post is credited and counted. The behaviour is asserted by
 * pgTAP (link_only_posts.test.sql); this pins the migration's shape, and that the
 * two functions it replaces differ from their last definitions by the visibility
 * test alone.
 */
describe('link-only posts', () => {
  const sql = readMigration('20261202162302_link_only_posts.sql');
  const body = withoutComments(sql);

  it('runs in a transaction of its own that gives up on a lock', () => {
    expect(body.trim().startsWith("BEGIN;\nSET LOCAL lock_timeout = '5s';")).toBe(true);
    expect(body.trim().endsWith('COMMIT;')).toBe(true);
  });

  it('takes away the rule that stored a requested unlisted as private', () => {
    expect(sql).toContain('DROP TRIGGER IF EXISTS a_posts_store_unlisted_as_private ON public.posts;');
    expect(sql).toContain('DROP FUNCTION IF EXISTS public.store_unlisted_post_as_private();');
    expect(sql.indexOf('DROP TRIGGER IF EXISTS a_posts_store_unlisted_as_private'))
      .toBeLessThan(sql.indexOf('DROP FUNCTION IF EXISTS public.store_unlisted_post_as_private()'));
  });

  it('says what the trigger drop locks, as the earlier drop of a posts trigger does', () => {
    expect(sql).toMatch(/-- Locks: ACCESS EXCLUSIVE on posts for the DROP TRIGGER/);
    expect(sql).toMatch(/-- Deployment: applies before the code that writes unlisted/);
  });

  it('rewrites no stored row and leaves the CHECK alone', () => {
    expect(body).not.toMatch(/\bUPDATE public\.posts\s+SET visibility/i);
    expect(body).not.toMatch(/ALTER TABLE/i);
    expect(body).not.toMatch(/CONSTRAINT/i);
  });

  it('leaves a link-only creation out of everything that lists public creations', () => {
    // The exposure sync asks for 'public' before it sets generations.is_public, and
    // this migration does not touch it: the remix gate reads the post instead.
    expect(body).not.toContain('sync_generation_exposure_with_post');
    expect(body).not.toContain('is_public');
  });

  it('credits a remix of a link-only post as one of a public post, and changes nothing else', () => {
    const before = functionText(
      readMigration('20261105175340_remix_posts_carry_their_credit.sql'),
      'CREATE OR REPLACE FUNCTION public.remix_credit_from_source_post(',
    );
    const after = functionText(sql, 'CREATE OR REPLACE FUNCTION public.remix_credit_from_source_post(');
    expect(before).toContain("AND p.visibility = 'public'");
    expect(after).toBe(before.replace("AND p.visibility = 'public'", "AND p.visibility IN ('public', 'unlisted')"));
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.remix_credit_from_source_post(uuid) FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.remix_credit_from_source_post(uuid) TO service_role;');
  });

  it('counts a finished remix of a link-only post, and changes nothing else', () => {
    const before = functionText(
      readMigration('20261105123244_remix_runs_record_their_recipe_terms.sql'),
      'CREATE OR REPLACE FUNCTION public.record_completed_post_remix()',
    );
    const after = functionText(sql, 'CREATE OR REPLACE FUNCTION public.record_completed_post_remix()');
    expect(before).toContain("AND p.visibility = 'public'");
    expect(after).toBe(before.replace("AND p.visibility = 'public'", "AND p.visibility IN ('public', 'unlisted')"));
    // Still nobody's own remix, and still not callable by clients.
    expect(after).toContain('AND NEW.user_id NOT IN (SELECT public.linked_account_ids(p.user_id));');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.record_completed_post_remix() FROM PUBLIC, anon, authenticated;');
  });
});
