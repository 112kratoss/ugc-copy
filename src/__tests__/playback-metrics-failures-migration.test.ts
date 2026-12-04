import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync('supabase/migrations/20261204140424_playback_metrics_failures.sql', 'utf8');
const statements = sql.replace(/--[^\n]*\n/g, '').trim();

const COLUMNS = [
  'failed_timeout',
  'failed_network',
  'failed_response',
  'failed_deadline',
  'failed_other',
  'failures_recovered',
  'failures_shown',
];

describe('playback metrics failures migration (20261204140424)', () => {
  it('runs as one transaction that waits five seconds at most for the table', () => {
    // The CLI opens no transaction for a file, so SET LOCAL needs the explicit BEGIN.
    expect(statements).toMatch(/^BEGIN;\s+SET LOCAL lock_timeout = '5s';\s+ALTER TABLE public\.playback_metrics\b/);
    expect(statements.endsWith('COMMIT;')).toBe(true);
    expect(statements.match(/\bCOMMIT;/g)).toHaveLength(1);
  });

  it('adds the seven counts as nullable integers without a default, so older builds\' rows stay valid and no row is rewritten', () => {
    for (const column of COLUMNS) {
      expect(statements).toMatch(new RegExp(`ADD COLUMN IF NOT EXISTS ${column} integer[,;]`));
    }
    expect(statements.match(/ADD COLUMN/g)).toHaveLength(COLUMNS.length);
    expect(statements).not.toMatch(/\bNOT NULL\b|\bDEFAULT\b/);
  });

  it('refuses a negative count in any of them', () => {
    const check = statements.match(/ADD CONSTRAINT playback_metrics_failure_counts_check\s+CHECK \(([\s\S]*?)\),\s+ADD CONSTRAINT/)?.[1] ?? '';
    for (const column of COLUMNS) {
      expect(check).toContain(`coalesce(${column}, 0) >= 0`);
    }
  });

  it('stores the seven together or none', () => {
    const check = statements.match(/ADD CONSTRAINT playback_metrics_failures_reported_together\s+CHECK \(([\s\S]*?)\);/)?.[1] ?? '';
    for (const column of COLUMNS.slice(1)) {
      expect(check).toContain(`(failed_timeout IS NULL) = (${column} IS NULL)`);
    }
  });

  it('can run a second time: every check it adds is dropped first if it exists', () => {
    for (const name of ['playback_metrics_failure_counts_check', 'playback_metrics_failures_reported_together']) {
      const dropped = statements.indexOf(`DROP CONSTRAINT IF EXISTS ${name}`);
      const added = statements.indexOf(`ADD CONSTRAINT ${name}`);
      expect(dropped).toBeGreaterThanOrEqual(0);
      expect(added).toBeGreaterThan(dropped);
    }
    expect(statements.match(/ADD CONSTRAINT/g)).toHaveLength(2);
    expect(statements).not.toMatch(/ADD COLUMN (?!IF NOT EXISTS)/);
  });

  it('leaves the grants, the daily view, its rollup and the retention function as they are', () => {
    expect(statements).not.toMatch(/\b(GRANT|REVOKE)\b/);
    expect(statements).not.toMatch(/playback_metrics_daily|prune_operational_backend_data|\bVIEW\b|\bFUNCTION\b/);
  });
});
