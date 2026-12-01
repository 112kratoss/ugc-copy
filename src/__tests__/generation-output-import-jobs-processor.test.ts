import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hasAnswered } from '@/__tests__/fixtures/mobile-notification-history';

const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
  finish: vi.fn(),
  persistOne: vi.fn(),
  persistList: vi.fn(),
  settleKnownBlocked: vi.fn(),
  notify: vi.fn(),
}));

vi.mock('@/lib/generation-output-import-jobs', () => ({
  claimGenerationOutputImportJobs: (...args: unknown[]) => mocks.claim(...args),
  finishGenerationOutputImportJob: (...args: unknown[]) => mocks.finish(...args),
}));

vi.mock('@/lib/mobile-notifications', () => ({ notifyGenerationStatus: (...args: unknown[]) => mocks.notify(...args) }));

vi.mock('@/lib/generation-services', () => ({
  persistGeneratedOutput: (...args: unknown[]) => mocks.persistOne(...args),
  persistGeneratedOutputList: (...args: unknown[]) => mocks.persistList(...args),
  settleKnownBlockedOutput: (...args: unknown[]) => mocks.settleKnownBlocked(...args),
}));

function clientWithGeneration(status = 'processing', loadError: unknown = null) {
  const row = {
    id: 'generation-1',
    user_id: 'user-1',
    prediction_id: 'prediction-1',
    status,
    output_url: null,
    model: 'video-model',
    category: 'video',
    workflow_settings: null,
    created_at: '2026-08-10T00:00:00.000Z',
    completed_at: null,
  };
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    single: vi.fn(async () => (loadError ? { data: null, error: loadError } : { data: row, error: null })),
  };
  return { from: vi.fn(() => query), rpc: vi.fn() };
}

const job = {
  id: 'import-1',
  generation_id: 'generation-1',
  prediction_id: 'prediction-1',
  output_urls: ['https://provider.invalid/output.mp4'],
  provider_completed_at: '2026-08-10T00:01:00.000Z',
  status: 'processing',
  attempt_count: 0,
};

describe('generation output import processor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.claim.mockReset().mockResolvedValue([]).mockResolvedValueOnce([{ ...job }]);
    mocks.finish.mockResolvedValue('succeeded');
    mocks.persistOne.mockResolvedValue('succeeded');
    mocks.persistList.mockResolvedValue({
      status: 'succeeded',
      outputs: [{ index: 0, storagePath: 'generated/output.png' }],
    });
  });

  afterEach(() => vi.useRealTimers());

  it('leaves later jobs unclaimed after a slow import uses the sweep budget', async () => {
    vi.useFakeTimers();
    const jobs = Array.from({ length: 4 }, (_, index) => ({ ...job, id: `import-${index}` }));
    mocks.claim.mockReset().mockImplementation(async ({ limit }: { limit: number }) => jobs.splice(0, limit));
    mocks.persistOne.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 75_000);
      return 'succeeded';
    });
    const { processGenerationOutputImportJobs } = await import('@/lib/generation-output-import-jobs-processor');
    const summary = await processGenerationOutputImportJobs({ client: clientWithGeneration() as never, lockedBy: 'worker' });

    expect(summary).toEqual({ claimed: 1, completed: 1, retried: 0, exhausted: 0 });
    expect(jobs).toHaveLength(3);
    expect(mocks.claim).toHaveBeenCalledTimes(1);
    expect(mocks.claim).toHaveBeenCalledWith(expect.objectContaining({ limit: 1 }));
  });

  it('claims nothing once the run deadline it is given has passed', async () => {
    const { processGenerationOutputImportJobs } = await import('@/lib/generation-output-import-jobs-processor');
    const summary = await processGenerationOutputImportJobs({
      client: clientWithGeneration() as never,
      lockedBy: 'worker',
      deadlineMs: Date.now() - 1,
    });
    expect(summary).toEqual({ claimed: 0, completed: 0, retried: 0, exhausted: 0 });
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it('drains fast imports up to the batch ceiling without preclaiming the rest', async () => {
    const jobs = Array.from({ length: 6 }, (_, index) => ({ ...job, id: `import-${index}` }));
    mocks.claim.mockReset().mockImplementation(async ({ limit }: { limit: number }) => jobs.splice(0, limit));
    const { processGenerationOutputImportJobs } = await import('@/lib/generation-output-import-jobs-processor');
    const summary = await processGenerationOutputImportJobs({ client: clientWithGeneration() as never, lockedBy: 'worker', limit: 100 });
    expect(summary).toEqual({ claimed: 4, completed: 4, retried: 0, exhausted: 0 });
    expect(jobs).toHaveLength(2);
    expect(mocks.claim).toHaveBeenCalledTimes(4);
  });

  it('imports large media sequentially and settles the durable ticket', async () => {
    const client = clientWithGeneration();
    const { processGenerationOutputImportJobs } = await import(
      '@/lib/generation-output-import-jobs-processor'
    );
    const summary = await processGenerationOutputImportJobs({
      client: client as never,
      lockedBy: 'import-worker',
    });

    expect(mocks.persistOne).toHaveBeenCalledWith(
      client,
      client,
      expect.objectContaining({ id: 'generation-1' }),
      'https://provider.invalid/output.mp4',
      '2026-08-10T00:01:00.000Z',
      { outputCheck: { lastImportAttempt: false } },
    );
    expect(mocks.notify).toHaveBeenCalledWith(client, expect.objectContaining({ id: 'generation-1' }), 'succeeded');
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ succeeded: true }));
    expect(summary).toEqual({ claimed: 1, completed: 1, retried: 0, exhausted: 0 });
  });

  it('sends the success notification before it settles the ticket, because nobody is waiting on an import', async () => {
    // This runs from the cron and from the webhook's own after() window, never
    // in front of a person's answer: the render is already settled, so the app
    // polling for it is answered by its own request. There is no response here
    // to send the notification behind, and work left running past the end of a
    // job can be cut off with it.
    let finishNotifying = () => {};
    mocks.notify.mockImplementationOnce(() => new Promise<null>((resolve) => {
      finishNotifying = () => resolve(null);
    }));
    const { processGenerationOutputImportJobs } = await import(
      '@/lib/generation-output-import-jobs-processor'
    );

    const sweep = processGenerationOutputImportJobs({
      client: clientWithGeneration() as never,
      lockedBy: 'import-worker',
    });

    expect(await hasAnswered(sweep)).toBe(false);
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.finish).not.toHaveBeenCalled();

    finishNotifying();
    await expect(sweep).resolves.toEqual({ claimed: 1, completed: 1, retried: 0, exhausted: 0 });
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ succeeded: true }));
  });

  it('finishes the job of a render the results check blocked, and tells the creator it failed', async () => {
    // The run is already failed and refunded (generation-output-check): trying
    // the job again would only meet a failed run, and the push says the credits
    // came back as any failed run's does.
    mocks.persistOne.mockResolvedValueOnce('blocked');
    const { processGenerationOutputImportJobs } = await import(
      '@/lib/generation-output-import-jobs-processor'
    );
    const summary = await processGenerationOutputImportJobs({
      client: clientWithGeneration() as never,
      lockedBy: 'import-worker',
    });

    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'generation-1' }), 'failed');
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ succeeded: true }));
    expect(summary).toEqual({ claimed: 1, completed: 1, retried: 0, exhausted: 0 });
  });

  it('finishes a run of several renders the results check blocked the same way', async () => {
    mocks.claim.mockReset().mockResolvedValue([]).mockResolvedValueOnce([{
      ...job,
      output_urls: ['https://provider.invalid/0.png', 'https://provider.invalid/1.png'],
    }]);
    mocks.persistList.mockResolvedValueOnce({ status: 'blocked', outputs: [] });
    const { processGenerationOutputImportJobs } = await import(
      '@/lib/generation-output-import-jobs-processor'
    );
    await processGenerationOutputImportJobs({ client: clientWithGeneration() as never, lockedBy: 'import-worker' });

    expect(mocks.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'generation-1' }), 'failed');
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ succeeded: true }));
  });

  it('settles a block an earlier try recorded before downloading anything', async () => {
    mocks.claim.mockReset().mockResolvedValue([]).mockResolvedValueOnce([{
      ...job,
      attempt_count: 2,
      last_error: 'output_check_blocked: the results check blocked this render; database unavailable',
    }]);
    mocks.settleKnownBlocked.mockResolvedValueOnce('blocked');
    const { processGenerationOutputImportJobs } = await import('@/lib/generation-output-import-jobs-processor');
    await processGenerationOutputImportJobs({ client: clientWithGeneration() as never, lockedBy: 'import-worker' });

    expect(mocks.settleKnownBlocked).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), expect.objectContaining({ id: 'generation-1' }), '2026-08-10T00:01:00.000Z',
    );
    expect(mocks.persistOne).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'generation-1' }), 'failed');
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ succeeded: true }));
  });

  it('finishes a recorded block whose settlement committed but lost its answer', async () => {
    mocks.claim.mockReset().mockResolvedValue([]).mockResolvedValueOnce([{
      ...job,
      attempt_count: 1,
      last_error: 'output_check_blocked: the results check blocked this render; fetch failed',
    }]);
    const { processGenerationOutputImportJobs } = await import('@/lib/generation-output-import-jobs-processor');
    await processGenerationOutputImportJobs({ client: clientWithGeneration('failed') as never, lockedBy: 'import-worker' });

    expect(mocks.settleKnownBlocked).not.toHaveBeenCalled();
    expect(mocks.persistOne).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'generation-1' }), 'failed');
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ succeeded: true }));
  });

  it('tells the results check when it is on its last try', async () => {
    mocks.claim.mockReset().mockResolvedValue([]).mockResolvedValueOnce([{ ...job, attempt_count: 3, last_error: 'fetch failed' }]);
    const { processGenerationOutputImportJobs } = await import('@/lib/generation-output-import-jobs-processor');
    await processGenerationOutputImportJobs({ client: clientWithGeneration() as never, lockedBy: 'import-worker' });

    expect(mocks.persistOne.mock.calls[0]![5]).toEqual({ outputCheck: { lastImportAttempt: true } });
  });

  it('asks the results check as usual on an early try with an ordinary error', async () => {
    mocks.claim.mockReset().mockResolvedValue([]).mockResolvedValueOnce([{ ...job, attempt_count: 1, last_error: 'fetch failed' }]);
    const { processGenerationOutputImportJobs } = await import('@/lib/generation-output-import-jobs-processor');
    await processGenerationOutputImportJobs({ client: clientWithGeneration() as never, lockedBy: 'import-worker' });

    expect(mocks.persistOne.mock.calls[0]![5]).toEqual({ outputCheck: { lastImportAttempt: false } });
  });

  it('retries storage failures without settling the generation as failed', async () => {
    mocks.persistOne.mockRejectedValue(new Error('storage unavailable'));
    mocks.finish.mockResolvedValue('retry_scheduled');
    const { processGenerationOutputImportJobs } = await import(
      '@/lib/generation-output-import-jobs-processor'
    );
    const summary = await processGenerationOutputImportJobs({
      client: clientWithGeneration() as never,
      lockedBy: 'import-worker',
    });

    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({
      succeeded: false,
      error: 'storage unavailable',
      retryDelaySeconds: 60,
    }));
    expect(summary.retried).toBe(1);
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('records what the database said when the generation cannot be read', async () => {
    // supabase-js answers a failed query with a plain object, not an Error,
    // and the loader throws it as it is.
    mocks.finish.mockResolvedValue('retry_scheduled');
    const { processGenerationOutputImportJobs } = await import(
      '@/lib/generation-output-import-jobs-processor'
    );
    const summary = await processGenerationOutputImportJobs({
      client: clientWithGeneration('processing', {
        code: '57014',
        details: null,
        hint: null,
        message: 'canceling statement due to statement timeout',
      }) as never,
      lockedBy: 'import-worker',
    });

    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({
      succeeded: false,
      error: 'canceling statement due to statement timeout (code 57014)',
      retryDelaySeconds: 60,
    }));
    expect(summary.retried).toBe(1);
    expect(mocks.persistOne).not.toHaveBeenCalled();
  });

  it('uses the list importer for multi-output provider results', async () => {
    mocks.claim.mockReset().mockResolvedValue([]).mockResolvedValueOnce([{
      ...job,
      output_urls: ['https://provider.invalid/a.png', 'https://provider.invalid/b.png'],
    }]);
    const { processGenerationOutputImportJobs } = await import(
      '@/lib/generation-output-import-jobs-processor'
    );
    await processGenerationOutputImportJobs({
      client: clientWithGeneration() as never,
      lockedBy: 'import-worker',
    });

    expect(mocks.persistList).toHaveBeenCalledTimes(1);
    expect(mocks.persistOne).not.toHaveBeenCalled();
  });
});
