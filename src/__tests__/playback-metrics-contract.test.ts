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
