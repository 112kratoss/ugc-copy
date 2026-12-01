import { beforeEach, describe, expect, it, vi } from 'vitest';

type LockMockResult =
  | { acquired: true; value: unknown }
  | { acquired: false; reason: 'already_running' };

const stalledReapSummary = {
  providerSync: { eligible: 1, reconciled: 1, stillActive: 0, abandoned: 0, skipped: 0, failed: 0, deferred: 0 },
  startFailures: { eligible: 1, settled: 1, skipped: 0, failed: 0, deferred: 0 },
};

const queuedStartsSummary = { sent: 1, queued: 2, gone: 0, expired: 1, failed: 0 };

const importRetriesSummary = { eligible: 1, reopened: 0, abandoned: 1, skipped: 0, failed: 0, deferred: 0 };
const aiUsageRefundsSummary = { eligible: 1, refunded: 1, skipped: 0, failed: 0, deferred: 0 };

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  hasQueuedProviderSubmissions: vi.fn(async (_client: unknown) => {
    void _client;
    return false;
  }),
  driveQueuedSubmissions: vi.fn(),
  hasStalledGenerationWork: vi.fn(async (_client: unknown, _options?: unknown) => {
    void _client;
    void _options;
    return false;
  }),
  reapStalledGenerations: vi.fn(),
  finishBackendJobRun: vi.fn(async (_client: unknown, _run: unknown, _options: unknown) => {
    void _client;
    void _run;
    void _options;
  }),
  pruneBackendJobRuns: vi.fn(async (_client: unknown, _options?: unknown) => {
    void _client;
    void _options;
    return 0;
  }),
  maybePruneGenerationCompletionJobs: vi.fn(async (_client: unknown, _options?: unknown) => {
    void _client;
    void _options;
    return 3;
  }),
  hasDueGenerationCompletionJobs: vi.fn(async (_client: unknown, _options?: unknown) => {
    void _client;
    void _options;
    return true;
  }),
  processGenerationCompletionJobs: vi.fn(),
  processGenerationOutputImportJobs: vi.fn(),
  hasDueGenerationOutputImportRetries: vi.fn(),
  retryOrAbandonExhaustedGenerationOutputImports: vi.fn(),
  hasStaleAiUsageCharges: vi.fn(),
  refundStaleAiUsageCharges: vi.fn(),
  processTemplateRunJobs: vi.fn(),
  processWorkflowRunStepJobs: vi.fn(),
  hasDueGenerationOutputImportJobs: vi.fn(),
  pruneGenerationCompletionJobs: vi.fn(),
  startBackendJobRun: vi.fn(async (_client, options: {
    name: string;
    route: string;
    requestId: string;
    lockOwner: string;
    startedAtMs: number;
  }) => ({
    id: 'run-1',
    ...options,
  })),
  withBackendJobLock: vi.fn(async (_client, _options, task: () => Promise<unknown>): Promise<LockMockResult> => ({
    acquired: true,
    value: await task(),
  })),
}));

vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: (...args: unknown[]) => mocks.createServiceClient(...args),
}));

vi.mock('@/lib/backend-job-lock', () => ({
  withBackendJobLock: (client: unknown, options: unknown, task: () => Promise<unknown>) => (
    mocks.withBackendJobLock(client, options, task)
  ),
}));

vi.mock('@/lib/backend-job-runs', () => ({
  finishBackendJobRun: (client: unknown, run: unknown, options: unknown) => (
    mocks.finishBackendJobRun(client, run, options)
  ),
  maybePruneBackendJobRuns: (client: unknown, options: unknown) => mocks.pruneBackendJobRuns(client, options),
  startBackendJobRun: (client: unknown, options: unknown) => mocks.startBackendJobRun(
    client,
    options as {
      name: string;
      route: string;
      requestId: string;
      lockOwner: string;
      startedAtMs: number;
    },
  ),
}));

vi.mock('@/lib/generation-submission-queue', () => ({
  driveQueuedSubmissions: (...args: unknown[]) => mocks.driveQueuedSubmissions(...args),
}));

vi.mock('@/lib/generation-submission-queue-store', () => ({
  hasQueuedProviderSubmissions: (client: unknown) => mocks.hasQueuedProviderSubmissions(client),
}));

vi.mock('@/lib/stalled-generation-reaper', () => ({
  hasStalledGenerationWork: (client: unknown, options?: unknown) => (
    mocks.hasStalledGenerationWork(client, options)
  ),
  reapStalledGenerations: (...args: unknown[]) => mocks.reapStalledGenerations(...args),
}));

vi.mock('@/lib/generation-completion-jobs', async () => {
  const actual = await vi.importActual<typeof import('@/lib/generation-completion-jobs')>(
    '@/lib/generation-completion-jobs',
  );
  return {
    ...actual,
    hasDueGenerationCompletionJobs: (client: unknown, options?: unknown) => (
      mocks.hasDueGenerationCompletionJobs(client, options)
    ),
    maybePruneGenerationCompletionJobs: (client: unknown, options?: unknown) => (
      mocks.maybePruneGenerationCompletionJobs(client, options)
    ),
    processGenerationCompletionJobs: (...args: unknown[]) => mocks.processGenerationCompletionJobs(...args),
    pruneGenerationCompletionJobs: (...args: unknown[]) => mocks.pruneGenerationCompletionJobs(...args),
  };
});

vi.mock('@/lib/workflow-run-jobs-processor', () => ({
  WORKFLOW_RUN_STEP_BATCH_LIMIT: 10,
  processWorkflowRunStepJobs: (...args: unknown[]) => mocks.processWorkflowRunStepJobs(...args),
}));

vi.mock('@/lib/template-run-jobs-processor', () => ({
  TEMPLATE_RUN_JOB_BATCH_LIMIT: 10,
  processTemplateRunJobs: (...args: unknown[]) => mocks.processTemplateRunJobs(...args),
}));

vi.mock('@/lib/generation-output-import-jobs', () => ({
  hasDueGenerationOutputImportJobs: (...args: unknown[]) => (
    mocks.hasDueGenerationOutputImportJobs(...args)
  ),
}));

vi.mock('@/lib/generation-output-import-jobs-processor', () => ({
  GENERATION_OUTPUT_IMPORT_BATCH_LIMIT: 4,
  processGenerationOutputImportJobs: (...args: unknown[]) => (
    mocks.processGenerationOutputImportJobs(...args)
  ),
}));

vi.mock('@/lib/generation-output-import-retries', () => ({
  hasDueGenerationOutputImportRetries: (...args: unknown[]) => mocks.hasDueGenerationOutputImportRetries(...args),
  retryOrAbandonExhaustedGenerationOutputImports: (...args: unknown[]) => (
    mocks.retryOrAbandonExhaustedGenerationOutputImports(...args)
  ),
}));

vi.mock('@/lib/stale-ai-usage-refunds', () => ({
  hasStaleAiUsageCharges: (...args: unknown[]) => mocks.hasStaleAiUsageCharges(...args),
  refundStaleAiUsageCharges: (...args: unknown[]) => mocks.refundStaleAiUsageCharges(...args),
}));

describe('/api/cron/generation-completions route', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.createServiceClient.mockReset();
    mocks.finishBackendJobRun.mockClear();
    mocks.hasDueGenerationCompletionJobs.mockReset();
    mocks.pruneBackendJobRuns.mockClear();
    mocks.maybePruneGenerationCompletionJobs.mockReset();
    mocks.processGenerationCompletionJobs.mockReset();
    mocks.processGenerationOutputImportJobs.mockReset();
    mocks.processTemplateRunJobs.mockReset();
    mocks.hasDueGenerationOutputImportJobs.mockReset();
    mocks.processWorkflowRunStepJobs.mockReset();
    mocks.pruneGenerationCompletionJobs.mockReset();
    mocks.startBackendJobRun.mockClear();
    mocks.withBackendJobLock.mockReset();
    mocks.hasStalledGenerationWork.mockReset();
    mocks.reapStalledGenerations.mockReset();
    mocks.createServiceClient.mockReturnValue({ service: 'supabase' });
    mocks.processGenerationCompletionJobs.mockResolvedValue({
      claimed: 2,
      completed: 1,
      retried: 1,
      failed: 0,
    });
    mocks.hasDueGenerationOutputImportJobs.mockResolvedValue(false);
    mocks.processGenerationOutputImportJobs.mockResolvedValue({
      claimed: 1,
      completed: 1,
      retried: 0,
      exhausted: 0,
    });
    mocks.processWorkflowRunStepJobs.mockResolvedValue({
      claimed: 1,
      advanced: 1,
      deferred: 0,
      retried: 0,
      exhausted: 0,
      failed: 0,
      adopted: 0,
    });
    mocks.processTemplateRunJobs.mockResolvedValue({
      claimed: 1,
      completed: 1,
      deferred: 0,
      retried: 0,
      exhausted: 0,
      leaseLost: 0,
    });
    mocks.hasStalledGenerationWork.mockResolvedValue(false);
    mocks.reapStalledGenerations.mockResolvedValue(stalledReapSummary);
    mocks.hasDueGenerationOutputImportRetries.mockReset().mockResolvedValue(false);
    mocks.retryOrAbandonExhaustedGenerationOutputImports.mockReset().mockResolvedValue(importRetriesSummary);
    mocks.hasStaleAiUsageCharges.mockReset().mockResolvedValue(false);
    mocks.refundStaleAiUsageCharges.mockReset().mockResolvedValue(aiUsageRefundsSummary);
    mocks.hasQueuedProviderSubmissions.mockReset();
    mocks.hasQueuedProviderSubmissions.mockResolvedValue(false);
    mocks.driveQueuedSubmissions.mockReset();
    mocks.driveQueuedSubmissions.mockResolvedValue(queuedStartsSummary);
    mocks.hasDueGenerationCompletionJobs.mockResolvedValue(true);
    mocks.maybePruneGenerationCompletionJobs.mockResolvedValue(3);
    mocks.pruneGenerationCompletionJobs.mockResolvedValue(3);
    mocks.withBackendJobLock.mockImplementation(async (_client, _options, task: () => Promise<unknown>): Promise<LockMockResult> => ({
      acquired: true,
      value: await task(),
    }));
    process.env.CRON_SECRET = 'secret-123';
  });

  it('rejects requests without the cron secret before touching Supabase', async () => {
    const { GET } = await import('@/app/api/cron/generation-completions/route');
    const response = await GET(new Request('http://localhost/api/cron/generation-completions', {
      headers: { 'x-request-id': 'completion-reject-1' },
    }));

    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('x-request-id')).toBe('completion-reject-1');
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
    expect(mocks.startBackendJobRun).not.toHaveBeenCalled();
    expect(mocks.withBackendJobLock).not.toHaveBeenCalled();
    expect(mocks.processGenerationCompletionJobs).not.toHaveBeenCalled();
  });

  it('fails closed when the cron secret is missing', async () => {
    delete process.env.CRON_SECRET;

    const { GET } = await import('@/app/api/cron/generation-completions/route');
    const response = await GET(new Request('http://localhost/api/cron/generation-completions', {
      headers: { authorization: 'Bearer undefined' },
    }));

    expect(response.status).toBe(401);
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
    expect(mocks.startBackendJobRun).not.toHaveBeenCalled();
    expect(mocks.withBackendJobLock).not.toHaveBeenCalled();
    expect(mocks.processGenerationCompletionJobs).not.toHaveBeenCalled();
  });

  it('runs the durable completion drain for authorized cron calls', async () => {
    const { GET } = await import('@/app/api/cron/generation-completions/route');
    const response = await GET(new Request('http://localhost/api/cron/generation-completions', {
      headers: {
        authorization: 'Bearer secret-123',
        'x-request-id': 'completion-run-1',
      },
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('x-request-id')).toBe('completion-run-1');
    expect(mocks.startBackendJobRun).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({
        name: 'generation-completions',
        route: '/api/cron/generation-completions',
        requestId: 'completion-run-1',
      }),
    );
    expect(mocks.withBackendJobLock).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({
        name: 'generation-completions',
        ttlSeconds: 840,
      }),
      expect.any(Function),
    );
    expect(mocks.processGenerationCompletionJobs).toHaveBeenCalledWith({
      supabase: { service: 'supabase' },
      creditSupabase: { service: 'supabase' },
      lockedBy: expect.stringMatching(/^generation-completions:/),
      limit: 25,
      deadlineMs: expect.any(Number),
    });
    expect(mocks.reapStalledGenerations).toHaveBeenCalledWith({
      supabase: { service: 'supabase' },
      creditSupabase: { service: 'supabase' },
      nowMs: expect.any(Number),
      deadlineMs: expect.any(Number),
    });
    expect(mocks.retryOrAbandonExhaustedGenerationOutputImports).toHaveBeenCalledWith({
      client: { service: 'supabase' },
      nowMs: expect.any(Number),
      deadlineMs: expect.any(Number),
    });
    expect(mocks.refundStaleAiUsageCharges).toHaveBeenCalledWith({
      client: { service: 'supabase' },
      nowMs: expect.any(Number),
      deadlineMs: expect.any(Number),
    });
    // Woken for the completed job, the reaper's two, the import and the abandoned import.
    expect(mocks.processWorkflowRunStepJobs).toHaveBeenCalledWith({
      supabase: { service: 'supabase' },
      lockedBy: expect.stringMatching(/^generation-completions:.*:workflow$/),
      limit: 5,
      nowMs: expect.any(Number),
      invocationStartedAtMs: expect.any(Number),
    });
    // The wake shares this run's function, which began when the run did.
    const [workflowWake] = mocks.processWorkflowRunStepJobs.mock.calls[0] as unknown as [{ nowMs: number; invocationStartedAtMs: number }];
    expect(workflowWake.invocationStartedAtMs).toBe(workflowWake.nowMs);
    expect(mocks.processTemplateRunJobs).toHaveBeenCalledWith({
      client: { service: 'supabase' },
      lockedBy: expect.stringMatching(/^generation-completions:.*:template$/),
      limit: 5,
    });
    expect(mocks.processGenerationOutputImportJobs).toHaveBeenCalledWith({
      client: { service: 'supabase' },
      lockedBy: expect.stringMatching(/^generation-completions:.*:output-import$/),
      limit: 4,
      deadlineMs: expect.any(Number),
    });
    expect(mocks.maybePruneGenerationCompletionJobs).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({ nowMs: expect.any(Number) }),
    );
    expect(mocks.pruneGenerationCompletionJobs).not.toHaveBeenCalled();
    expect(mocks.finishBackendJobRun).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({ id: 'run-1' }),
      expect.objectContaining({
        status: 'succeeded',
        summary: {
          claimed: 2,
          completed: 1,
          retried: 1,
          failed: 0,
          stalled: stalledReapSummary,
          outputImports: expect.objectContaining({ claimed: 1, completed: 1 }),
          outputImportRetries: importRetriesSummary,
          aiUsageRefunds: aiUsageRefundsSummary,
          queuedStarts: queuedStartsSummary,
          workflowWake: expect.objectContaining({ claimed: 1, advanced: 1 }),
          templateWake: expect.objectContaining({ claimed: 1, completed: 1 }),
          pruned: 3,
        },
      }),
    );
    expect(mocks.pruneBackendJobRuns).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({ nowMs: expect.any(Number) }),
    );
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      summary: {
        claimed: 2,
        stalled: stalledReapSummary,
        pruned: 3,
      },
    });
  });

  it('runs when the only work is a start waiting in the queue, and drives the oldest of them', async () => {
    // The backstop for a queued start whose request stopped asking and whose
    // creator left: nothing else would send it, or expire and refund it.
    mocks.hasDueGenerationCompletionJobs.mockResolvedValueOnce(false);
    mocks.hasStalledGenerationWork.mockResolvedValueOnce(false);
    mocks.hasQueuedProviderSubmissions.mockResolvedValueOnce(true);

    const { GET } = await import('@/app/api/cron/generation-completions/route');
    const response = await GET(new Request('http://localhost/api/cron/generation-completions', {
      headers: { authorization: 'Bearer secret-123' },
    }));

    expect(response.status).toBe(200);
    expect(mocks.hasQueuedProviderSubmissions).toHaveBeenCalledWith({ service: 'supabase' });
    expect(mocks.driveQueuedSubmissions).toHaveBeenCalledWith({ client: { service: 'supabase' }, limit: 25 });
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      summary: { queuedStarts: queuedStartsSummary },
    });
  });

  it('runs the drain and reaper when only stalled generations need reconciliation', async () => {
    mocks.hasDueGenerationCompletionJobs.mockResolvedValueOnce(false);
    mocks.hasStalledGenerationWork.mockResolvedValueOnce(true);

    const { GET } = await import('@/app/api/cron/generation-completions/route');
    const response = await GET(new Request('http://localhost/api/cron/generation-completions', {
      headers: { authorization: 'Bearer secret-123' },
    }));

    expect(response.status).toBe(200);
    expect(mocks.hasStalledGenerationWork).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({ nowMs: expect.any(Number) }),
    );
    expect(mocks.withBackendJobLock).toHaveBeenCalled();
    expect(mocks.processGenerationCompletionJobs).toHaveBeenCalled();
    expect(mocks.reapStalledGenerations).toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      summary: { stalled: stalledReapSummary },
    });
  });

  it.each([
    ['an exhausted import due its hourly retry or its give-up', 'hasDueGenerationOutputImportRetries'],
    ['an AI usage charge nobody settled', 'hasStaleAiUsageCharges'],
  ] as const)('runs when the only work is %s', async (_label, probe) => {
    mocks.hasDueGenerationCompletionJobs.mockResolvedValueOnce(false);
    mocks[probe].mockResolvedValueOnce(true);

    const { GET } = await import('@/app/api/cron/generation-completions/route');
    const response = await GET(new Request('http://localhost/api/cron/generation-completions', {
      headers: { authorization: 'Bearer secret-123' },
    }));

    expect(response.status).toBe(200);
    expect(mocks[probe]).toHaveBeenCalledWith({ service: 'supabase' }, expect.objectContaining({ nowMs: expect.any(Number) }));
    expect(mocks.retryOrAbandonExhaustedGenerationOutputImports).toHaveBeenCalled();
    expect(mocks.refundStaleAiUsageCharges).toHaveBeenCalled();
  });

  it('tells the workflow wake when the run’s function began, however long the drain before it took', async () => {
    const started = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(started);
    // The drain takes three minutes of the function's time.
    mocks.processGenerationCompletionJobs.mockImplementationOnce(async () => {
      clock.mockReturnValue(started + 180_000);
      return { claimed: 1, completed: 1, retried: 0, failed: 0 };
    });
    try {
      const { GET } = await import('@/app/api/cron/generation-completions/route');
      await GET(new Request('http://localhost/api/cron/generation-completions', {
        headers: { authorization: 'Bearer secret-123' },
      }));
      expect(mocks.processWorkflowRunStepJobs).toHaveBeenCalledWith(expect.objectContaining({ invocationStartedAtMs: started }));
    } finally {
      clock.mockRestore();
    }
  });

  it('gives each stage a deadline inside the 300-second route, measured from the start of the run', async () => {
    const { GENERATION_COMPLETIONS_RUN_DEADLINES_MS } = await import('@/lib/backend-job-executions');
    const before = Date.now();
    const { GET } = await import('@/app/api/cron/generation-completions/route');
    await GET(new Request('http://localhost/api/cron/generation-completions', {
      headers: { authorization: 'Bearer secret-123' },
    }));
    const after = Date.now();

    const drain = mocks.processGenerationCompletionJobs.mock.calls[0][0].deadlineMs as number;
    const reaper = mocks.reapStalledGenerations.mock.calls[0][0].deadlineMs as number;
    const imports = mocks.processGenerationOutputImportJobs.mock.calls[0][0].deadlineMs as number;
    expect(drain).toBeGreaterThanOrEqual(before + GENERATION_COMPLETIONS_RUN_DEADLINES_MS.completionDrain);
    expect(drain).toBeLessThanOrEqual(after + GENERATION_COMPLETIONS_RUN_DEADLINES_MS.completionDrain);
    expect(reaper - drain).toBe(GENERATION_COMPLETIONS_RUN_DEADLINES_MS.stalledReaper - GENERATION_COMPLETIONS_RUN_DEADLINES_MS.completionDrain);
    expect(imports - drain).toBe(GENERATION_COMPLETIONS_RUN_DEADLINES_MS.outputImports - GENERATION_COMPLETIONS_RUN_DEADLINES_MS.completionDrain);
    // Every admission deadline leaves room under the route's maxDuration for
    // the last item started (a provider poll of three ten-second tries, or one
    // import inside its own budget) and the wake-ups after it.
    expect(GENERATION_COMPLETIONS_RUN_DEADLINES_MS.completionDrain).toBeLessThan(GENERATION_COMPLETIONS_RUN_DEADLINES_MS.stalledReaper);
    expect(GENERATION_COMPLETIONS_RUN_DEADLINES_MS.stalledReaper).toBeLessThan(GENERATION_COMPLETIONS_RUN_DEADLINES_MS.outputImports);
    expect(GENERATION_COMPLETIONS_RUN_DEADLINES_MS.outputImports).toBeLessThanOrEqual(210_000);
  });

  it('records a skipped job-run without taking the lock when no completion or stalled work exists', async () => {
    mocks.hasDueGenerationCompletionJobs.mockResolvedValueOnce(false);
    mocks.hasStalledGenerationWork.mockResolvedValueOnce(false);

    const { GET } = await import('@/app/api/cron/generation-completions/route');
    const response = await GET(new Request('http://localhost/api/cron/generation-completions', {
      headers: { authorization: 'Bearer secret-123' },
    }));

    expect(response.status).toBe(202);
    expect(mocks.hasDueGenerationCompletionJobs).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({ nowMs: expect.any(Number) }),
    );
    expect(mocks.hasStalledGenerationWork).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({ nowMs: expect.any(Number) }),
    );
    expect(mocks.reapStalledGenerations).not.toHaveBeenCalled();
    expect(mocks.hasQueuedProviderSubmissions).toHaveBeenCalledWith({ service: 'supabase' });
    expect(mocks.driveQueuedSubmissions).not.toHaveBeenCalled();
    expect(mocks.startBackendJobRun).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({
        name: 'generation-completions',
        route: '/api/cron/generation-completions',
      }),
    );
    expect(mocks.withBackendJobLock).not.toHaveBeenCalled();
    expect(mocks.processGenerationCompletionJobs).not.toHaveBeenCalled();
    expect(mocks.finishBackendJobRun).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({ id: 'run-1' }),
      expect.objectContaining({
        status: 'skipped',
        skipReason: 'no_due_jobs',
        summary: { pruned: 3 },
      }),
    );
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      skipped: true,
      reason: 'no_due_jobs',
    });
  });

  it('still reaps, imports and wakes when one completion job could not be finished, then fails the run', async () => {
    const { GenerationCompletionBatchError } = await import('@/lib/generation-completion-jobs');
    mocks.processGenerationCompletionJobs.mockRejectedValue(new GenerationCompletionBatchError(
      new Error('database unavailable'),
      { claimed: 2, completed: 1, retried: 0, failed: 0 },
    ));

    const { GET } = await import('@/app/api/cron/generation-completions/route');
    const response = await GET(new Request('http://localhost/api/cron/generation-completions', {
      headers: { authorization: 'Bearer secret-123' },
    }));

    // The reaper is the safety net for generations the queue lost track of,
    // so one job the queue could not finish must not switch it off.
    expect(mocks.reapStalledGenerations).toHaveBeenCalledWith({
      supabase: { service: 'supabase' },
      creditSupabase: { service: 'supabase' },
      nowMs: expect.any(Number),
      deadlineMs: expect.any(Number),
    });
    expect(mocks.processGenerationOutputImportJobs).toHaveBeenCalled();
    // Woken for the job that did complete, plus the reaper's two, the import and the abandoned import.
    expect(mocks.processWorkflowRunStepJobs).toHaveBeenCalledWith(expect.objectContaining({ limit: 5 }));
    expect(mocks.processTemplateRunJobs).toHaveBeenCalledWith(expect.objectContaining({ limit: 5 }));
    expect(mocks.maybePruneGenerationCompletionJobs).toHaveBeenCalled();
    // The run is still reported as failed, with the job's own error.
    expect(mocks.finishBackendJobRun).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({ id: 'run-1' }),
      expect.objectContaining({ status: 'failed', errorMessage: 'database unavailable' }),
    );
    expect(response.status).toBe(500);
  });

  it.each([
    ['the exhausted-import sweep', 'retryOrAbandonExhaustedGenerationOutputImports'],
    ['the stale AI charge sweep', 'refundStaleAiUsageCharges'],
  ] as const)('keeps the safety net running when %s cannot read its batch, then fails the run', async (_label, sweep) => {
    mocks[sweep].mockRejectedValueOnce(new Error('sweep read failed'));

    const { GET } = await import('@/app/api/cron/generation-completions/route');
    const response = await GET(new Request('http://localhost/api/cron/generation-completions', {
      headers: { authorization: 'Bearer secret-123' },
    }));

    expect(mocks.reapStalledGenerations).toHaveBeenCalled();
    expect(mocks.processGenerationOutputImportJobs).toHaveBeenCalled();
    expect(mocks.driveQueuedSubmissions).toHaveBeenCalled();
    expect(mocks.processWorkflowRunStepJobs).toHaveBeenCalled();
    expect(mocks.processTemplateRunJobs).toHaveBeenCalled();
    expect(mocks.retryOrAbandonExhaustedGenerationOutputImports).toHaveBeenCalled();
    expect(mocks.refundStaleAiUsageCharges).toHaveBeenCalled();
    expect(mocks.finishBackendJobRun).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({ id: 'run-1' }),
      expect.objectContaining({ status: 'failed', errorMessage: 'sweep read failed' }),
    );
    expect(response.status).toBe(500);
  });

  it.each(['hasDueGenerationOutputImportRetries', 'hasStaleAiUsageCharges'] as const)(
    'runs rather than fails when the %s probe cannot read',
    async (probe) => {
      mocks.hasDueGenerationCompletionJobs.mockResolvedValueOnce(false);
      mocks[probe].mockRejectedValueOnce(new Error('probe read failed'));

      const { GET } = await import('@/app/api/cron/generation-completions/route');
      const response = await GET(new Request('http://localhost/api/cron/generation-completions', {
        headers: { authorization: 'Bearer secret-123' },
      }));

      expect(response.status).toBe(200);
      expect(mocks.reapStalledGenerations).toHaveBeenCalled();
    },
  );

  it('aborts the run when the completion batch could not be claimed at all', async () => {
    mocks.processGenerationCompletionJobs.mockRejectedValue(new Error('database unavailable'));

    const { GET } = await import('@/app/api/cron/generation-completions/route');
    const response = await GET(new Request('http://localhost/api/cron/generation-completions', {
      headers: { authorization: 'Bearer secret-123' },
    }));

    expect(mocks.reapStalledGenerations).not.toHaveBeenCalled();
    expect(mocks.processGenerationOutputImportJobs).not.toHaveBeenCalled();
    expect(mocks.finishBackendJobRun).toHaveBeenCalledWith(
      { service: 'supabase' },
      expect.objectContaining({ id: 'run-1' }),
      expect.objectContaining({ status: 'failed', errorMessage: 'database unavailable' }),
    );
    expect(response.status).toBe(500);
  });
});
