import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync('supabase/migrations/20261130190651_generation_presets.sql', 'utf8');
const original = readFileSync('supabase/migrations/20260621232658_atomic_media_generation_start.sql', 'utf8');

/** A function's body between its dollar quotes, as written. */
function functionBody(source: string, header: RegExp): string {
  const start = source.search(header);
  expect(start).toBeGreaterThanOrEqual(0);
  const open = source.indexOf('AS $$', start);
  const close = source.indexOf('$$;', open + 5);
  return source.slice(open + 5, close);
}

describe('one-tap templates migration (20261130190651)', () => {
  it('runs as one transaction that locks generations before anything else', () => {
    const statements = sql.replace(/--[^\n]*\n/g, '').trim();
    // The CLI opens no transaction for a file: a LOCK outside one fails the replay (25P01).
    // The lock waits five seconds at most (#988's review), as the repo's other locks of generations do.
    expect(statements).toMatch(/^BEGIN;\s+SET LOCAL lock_timeout = '5s';\s+LOCK TABLE public\.generations IN ACCESS EXCLUSIVE MODE;/);
    expect(statements.endsWith('COMMIT;')).toBe(true);
    expect(statements.match(/\bCOMMIT;/g)).toHaveLength(1);
  });

  it('keeps both tables the server\'s alone', () => {
    for (const table of ['generation_presets', 'generation_preset_versions']) {
      expect(sql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`REVOKE ALL ON TABLE public.${table} FROM PUBLIC, anon, authenticated;`);
      expect(sql).not.toMatch(new RegExp(`GRANT [A-Z, ]+ ON TABLE public\\.${table} TO (anon|authenticated)`));
    }
  });

  it('never changes or removes a staged version, and disables a preset rather than deleting it', () => {
    expect(sql).toContain('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.generation_preset_versions FROM service_role;');
    expect(sql).toContain('REVOKE DELETE, TRUNCATE ON TABLE public.generation_presets FROM service_role;');
    expect(sql).toContain('CONSTRAINT generation_preset_versions_number_unique UNIQUE (preset_id, version)');
  });

  it('holds a preset\'s live version to one of its own, and a live preset to having one', () => {
    expect(sql).toMatch(/FOREIGN KEY \(id, live_version_id\)\s+REFERENCES public\.generation_preset_versions \(preset_id, id\)/);
    expect(sql).toContain("CHECK (status <> 'live' OR live_version_id IS NOT NULL)");
  });

  it('records the version a run ran on generations, reading none of its rows under the lock', () => {
    const statements = sql.replace(/--[^\n]*\n/g, '');
    // Declared with the column, which has no default, the key is valid with no check of existing rows.
    expect(statements).toMatch(/ADD COLUMN preset_version_id uuid\s+CONSTRAINT generations_preset_version_fk\s+REFERENCES public\.generation_preset_versions \(id\)\s+ON DELETE RESTRICT;/);
    // Neither a validation nor an index build, each a scan of all of generations under the lock.
    expect(statements).not.toMatch(/VALIDATE CONSTRAINT|NOT VALID/);
    expect(statements).not.toMatch(/CREATE (UNIQUE )?INDEX[^;]+ON public\.generations\b/);
  });

  it('keeps the demo media in a public bucket of pictures and mp4 clips', () => {
    expect(sql).toMatch(/VALUES \(\s+'preset_media',\s+'preset_media',\s+true,\s+52428800,\s+ARRAY\['image\/jpeg', 'image\/png', 'image\/webp', 'video\/mp4'\]::text\[\]\s+\)/);
  });

  it('replaces start_generation with one more argument, defaulted, and no overload left behind', () => {
    expect(sql).toContain('DROP FUNCTION public.start_generation(uuid, integer, text, text, text, integer, text, uuid, jsonb, text);');
    expect(sql).toContain('p_preset_version_id uuid DEFAULT NULL');
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION public\.start_generation/);
    const signature = 'public.start_generation(uuid, integer, text, text, text, integer, text, uuid, jsonb, text, uuid)';
    expect(sql).toContain(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC;`);
    expect(sql).toContain(`REVOKE ALL ON FUNCTION ${signature} FROM anon;`);
    expect(sql).toContain(`REVOKE ALL ON FUNCTION ${signature} FROM authenticated;`);
    expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO service_role;`);
  });

  it('changes nothing in the start but the column it writes: the hold, the checks and the replay stay as they were', () => {
    const before = functionBody(original, /CREATE OR REPLACE FUNCTION public\.start_generation\(/);
    const after = functionBody(sql, /CREATE FUNCTION public\.start_generation\(/);
    const withoutPreset = after
      .split('\n')
      .filter((line) => !/preset_version_id/.test(line))
      .join('\n');
    expect(withoutPreset).toBe(before);
    expect(after).toMatch(/workflow_settings,\n\s+preset_version_id,\n\s+prediction_id,/);
    expect(after).toMatch(/coalesce\(p_workflow_settings, '\{\}'::jsonb\),\n\s+p_preset_version_id,\n\s+null,/);
  });
});
