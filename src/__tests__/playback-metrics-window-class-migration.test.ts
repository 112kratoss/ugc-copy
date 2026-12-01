import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync('supabase/migrations/20261201214956_playback_metrics_window_class.sql', 'utf8');
const statements = sql.replace(/--[^\n]*\n/g, '').trim();

describe('playback metrics window class migration (20261201214956)', () => {
  it('runs as one transaction that waits five seconds at most for the table', () => {
    // The CLI opens no transaction for a file, so SET LOCAL needs the explicit BEGIN.
    expect(statements).toMatch(/^BEGIN;\s+SET LOCAL lock_timeout = '5s';\s+ALTER TABLE public\.playback_metrics\b/);
    expect(statements.endsWith('COMMIT;')).toBe(true);
    expect(statements.match(/\bCOMMIT;/g)).toHaveLength(1);
  });

  it('adds both columns nullable and without a default, so older builds\' rows stay valid and no row is rewritten', () => {
    expect(statements).toMatch(
      /ALTER TABLE public\.playback_metrics\s+ADD COLUMN IF NOT EXISTS window_class text,\s+ADD COLUMN IF NOT EXISTS window_changed boolean;/,
    );
    expect(statements).not.toMatch(/\bNOT NULL\b|\bDEFAULT\b/);
  });

  it('holds the class to the three the app sent when it was written', () => {
    // An applied migration never changes, so this pins its own list; a fourth
    // class would come with a migration of its own.
    expect(statements).toMatch(
      /ADD CONSTRAINT playback_metrics_window_class_check\s+CHECK \(window_class IS NULL OR window_class IN \('compact', 'medium', 'expanded'\)\)/,
    );
  });

  it('stores the two together or neither', () => {
    expect(statements).toMatch(
      /ADD CONSTRAINT playback_metrics_window_reported_together\s+CHECK \(\(window_class IS NULL\) = \(window_changed IS NULL\)\);/,
    );
  });

  it('can run a second time: every check it adds is dropped first if it exists', () => {
    for (const name of ['playback_metrics_window_class_check', 'playback_metrics_window_reported_together']) {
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
