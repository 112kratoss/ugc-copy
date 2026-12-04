import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import operations from '../../contracts/mobile-api-operations-v1.json';
import {
  parsePlaybackMetricsReport,
  postMobilePlaybackMetricsRouteResponse,
} from '@/lib/mobile-playback-metrics-route-adapter-service';

const operation = operations.operations.reportPlaybackMetrics;

async function send(body: unknown) {
  const insert = vi.fn<(rows: Array<Record<string, unknown>>) => Promise<{ error: null }>>(async () => ({ error: null }));
  const response = await postMobilePlaybackMetricsRouteResponse({
    request: new Request('http://audit.local' + operation.path, {
      method: operation.method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    dependencies: {
      createServiceClient: () => ({ from: () => ({ insert }) }) as unknown as SupabaseClient,
      enforceBackendRateLimit: async () => ({ allowed: true, limit: 30, remaining: 29, retryAfterSeconds: 0, resetAt: '2026-12-02T00:00:00.000Z' }),
      getRateLimitKey: () => '203.0.113.10',
    },
  });
  return { response, rows: insert.mock.calls[0]?.[0] ?? [] };
}

describe('playback metrics window fields, as the operations contract pins them', () => {
  it.each([
    ['a report with the window fields', operation.windowReport],
    ['a report from a build before them', operation.reportWithoutWindow],
  ])('stores %s on every row', async (_label, fixture) => {
    const { response, rows } = await send(fixture.request);

    expect(response.status).toBe(fixture.status);
    expect(rows).toHaveLength(fixture.request.buckets.length);
    for (const row of rows) {
      expect(row).toEqual(expect.objectContaining(fixture.stored));
    }
  });

  it('accepts exactly the window classes the contract lists', () => {
    const accepted = (windowClass: string) =>
      parsePlaybackMetricsReport({ ...operation.windowReport.request, windowClass }) !== null;

    for (const windowClass of operation.windowClasses) {
      expect(accepted(windowClass)).toBe(true);
    }
    for (const windowClass of ['large', 'extra-large', 'unknown', '']) {
      expect(accepted(windowClass)).toBe(false);
    }
  });
});

describe('playback metrics failure counts, as the operations contract pins them', () => {
  const fixture = operation.failureReport;
  const failureColumns = Object.keys(fixture.stored[0]);

  it('stores each bucket\'s failure counts on its own row, a bucket of failures alone included', async () => {
    const { response, rows } = await send(fixture.request);

    expect(response.status).toBe(fixture.status);
    expect(rows).toHaveLength(fixture.request.buckets.length);
    rows.forEach((row, index) => {
      expect(row).toEqual(expect.objectContaining(fixture.stored[index]));
    });
    expect(fixture.request.buckets.some((bucket) => bucket.starts === 0 && bucket.stalls === 0)).toBe(true);
  });

  it('stores the counts empty for a build from before them', async () => {
    const { rows } = await send(operation.reportWithoutWindow.request);

    expect(rows).toHaveLength(1);
    for (const column of failureColumns) {
      expect(rows[0]).toHaveProperty(column, null);
    }
  });

  it('reads exactly the causes the contract lists, then recovered and shown', () => {
    const counts = fixture.request.buckets[0].failures;
    expect(Object.keys(counts)).toEqual([...operation.failureCauses, 'recovered', 'shown']);

    for (const key of Object.keys(counts)) {
      const { [key as keyof typeof counts]: _left, ...missingOne } = counts;
      const report = { ...fixture.request, buckets: [{ ...fixture.request.buckets[0], failures: missingOne }] };
      expect(parsePlaybackMetricsReport(report)).toBeNull();
    }
  });
});
