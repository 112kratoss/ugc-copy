import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  stage: vi.fn(),
  imagePreview: vi.fn(),
  check: vi.fn(),
  settle: vi.fn(),
  settleFailed: vi.fn(),
  logBackendError: vi.fn(),
  logBackendWarning: vi.fn(),
}));

vi.mock('@/lib/staged-remote-media', () => ({
  stageAllowlistedRemoteMedia: (...args: unknown[]) => mocks.stage(...args),
}));
vi.mock('@/lib/generation-media-preview', () => ({
  createGenerationImagePreviewFromFile: (...args: unknown[]) => mocks.imagePreview(...args),
}));
vi.mock('@/lib/generation-output-check', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/generation-output-check')>(),
  checkGenerationOutput: (...args: unknown[]) => mocks.check(...args),
}));
vi.mock('@/lib/generation-settlement', () => ({
  settleGenerationSucceeded: (...args: unknown[]) => mocks.settle(...args),
  settleGenerationFailed: (...args: unknown[]) => mocks.settleFailed(...args),
}));
vi.mock('@/lib/backend-logger', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-logger')>(),
  logBackendError: (...args: unknown[]) => mocks.logBackendError(...args),
  logBackendWarning: (...args: unknown[]) => mocks.logBackendWarning(...args),
}));

import { persistGeneratedOutput, persistGeneratedOutputList, settleKnownBlockedOutput } from '@/lib/generation-services';
import { GENERATION_OUTPUT_BLOCKED_ERROR_PREFIX } from '@/lib/generation-output-check';
import { GENERATION_OUTPUT_BLOCKED_MESSAGE, GENERATION_OUTPUT_UNCHECKED_MESSAGE } from '@/lib/provider-failure-messages';

/** Storage and the generation row, as far as an import touches them. */
function createClient({ stored = [] as string[] } = {}) {
  const calls = {
    uploads: [] as string[],
    removals: [] as string[],
    lists: [] as Array<{ bucket: string; folder: string; search: string | undefined }>,
  };
  // The row as an import reads it back: settled with nothing yet named.
  const row = {
    id: 'gen-1',
    output_url: null,
    preview_url: null,
    display_url: null,
    workflow_settings: null,
  };
  const client = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string) => {
          calls.uploads.push(`${bucket}/${path}`);
          return { data: { path }, error: null };
        },
        remove: async (paths: string[]) => {
          calls.removals.push(...paths.map((path) => `${bucket}/${path}`));
          return { data: [], error: null };
        },
        // What earlier tries left in the owner's folder.
        list: async (folder: string, options?: { search?: string }) => {
          calls.lists.push({ bucket, folder, search: options?.search });
          return { data: stored.map((name) => ({ name })), error: null };
        },
      }),
    },
    from() {
      const chain: Record<string, unknown> = {
        update: () => chain,
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: row, error: null }),
        then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
          Promise.resolve({ data: [row], error: null }).then(resolve),
      };
      return chain;
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

const generation = {
  id: 'gen-1',
  user_id: 'user-1',
  prediction_id: 'p1',
  status: 'processing',
  output_url: null,
  model: 'seedream-5.5',
  category: 'image',
  workflow_settings: { model: 'seedream-5.5' } as Record<string, unknown> | null,
  created_at: '2026-12-01T11:05:37.000Z',
  completed_at: null,
};

describe('the results check on an import', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'generation-output-check-'));
    const filePath = join(directory, 'output.png');
    await writeFile(filePath, 'synthetic-output-bytes');
    mocks.stage.mockReset().mockResolvedValue({
      filePath,
      readerLeaseFd: 7,
      sourceName: 'output.png',
      contentType: 'image/png',
      cleanup: async () => {},
    });
    mocks.imagePreview.mockReset().mockResolvedValue({ previewStoragePath: null, displayStoragePath: null, previewThumbhash: null });
    mocks.check.mockReset().mockResolvedValue({ outcome: 'allowed' });
    mocks.settle.mockReset().mockResolvedValue('succeeded');
    mocks.settleFailed.mockReset().mockResolvedValue('failed');
    mocks.logBackendError.mockReset();
    mocks.logBackendWarning.mockReset();
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('never stores a blocked render, and fails and refunds its run in our words', async () => {
    mocks.check.mockResolvedValueOnce({ outcome: 'blocked', rule: 2 });
    const { client, calls } = createClient();

    await expect(persistGeneratedOutput(client, client, generation, 'https://tempfile.example.com/p1.png', '2026-12-01T11:05:46.000Z'))
      .resolves.toBe('blocked');

    expect(mocks.check).toHaveBeenCalledWith({
      filePath: expect.stringContaining('output.png'),
      readerLeaseFd: 7,
      contentType: 'image/png',
      category: 'image',
    });
    expect(calls.uploads).toEqual([]);
    expect(mocks.settle).not.toHaveBeenCalled();
    expect(mocks.settleFailed).toHaveBeenCalledWith(client, 'p1', '2026-12-01T11:05:46.000Z', GENERATION_OUTPUT_BLOCKED_MESSAGE);
    expect(mocks.logBackendWarning).toHaveBeenCalledWith('generation_output_check_blocked', {
      generationId: 'gen-1',
      model: 'seedream-5.5',
      rule: 2,
      refused: false,
    });
  });

  it('removes what an earlier try of the run stored, and nothing of another run', async () => {
    mocks.check.mockResolvedValueOnce({ outcome: 'blocked', rule: 2 });
    const { client, calls } = createClient({
      stored: ['generated_p1.png', 'generated_p1.preview.1111.webp', 'generated_p12.png'],
    });

    await expect(persistGeneratedOutput(client, client, generation, 'https://tempfile.example.com/p1.png'))
      .resolves.toBe('blocked');

    expect(calls.lists).toEqual([{ bucket: 'generated_images', folder: 'user-1', search: 'generated_p1' }]);
    expect(calls.removals.sort()).toEqual([
      'generated_images/user-1/generated_p1.png',
      'generated_images/user-1/generated_p1.preview.1111.webp',
    ]);
  });

  it('remembers a block it could not settle, so the next try does not ask again', async () => {
    mocks.check.mockResolvedValueOnce({ outcome: 'blocked', rule: 1 });
    mocks.settleFailed.mockRejectedValueOnce(new Error('database unavailable'));
    const { client } = createClient();

    const failure = await persistGeneratedOutput(client, client, generation, 'https://tempfile.example.com/p1.png')
      .catch((error: Error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message.startsWith(GENERATION_OUTPUT_BLOCKED_ERROR_PREFIX)).toBe(true);

    // The next try, told of the block by its job, settles it before downloading anything.
    mocks.check.mockClear();
    mocks.stage.mockClear();
    await expect(settleKnownBlockedOutput(client, client, generation, '2026-12-01T11:06:17.000Z')).resolves.toBe('blocked');
    expect(mocks.stage).not.toHaveBeenCalled();
    expect(mocks.check).not.toHaveBeenCalled();
    expect(mocks.settleFailed).toHaveBeenLastCalledWith(client, 'p1', '2026-12-01T11:06:17.000Z', GENERATION_OUTPUT_BLOCKED_MESSAGE);

    // And keeps the record when it cannot settle either.
    mocks.settleFailed.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(settleKnownBlockedOutput(client, client, generation)).rejects.toThrow(GENERATION_OUTPUT_BLOCKED_ERROR_PREFIX);
  });

  it('fails and refunds a render still unchecked on the check\'s last try, in its own words', async () => {
    mocks.check.mockResolvedValueOnce({ outcome: 'unchecked', reason: 'http_503' });
    const { client, calls } = createClient();

    await expect(persistGeneratedOutput(
      client, client, generation, 'https://tempfile.example.com/p1.png', '2026-12-01T11:12:00.000Z', { outputCheck: { lastImportAttempt: true } },
    )).resolves.toBe('blocked');

    expect(calls.uploads).toEqual([]);
    expect(mocks.settleFailed).toHaveBeenCalledWith(client, 'p1', '2026-12-01T11:12:00.000Z', GENERATION_OUTPUT_UNCHECKED_MESSAGE);
  });

  it('answers as settled when the run had already succeeded', async () => {
    mocks.check.mockResolvedValueOnce({ outcome: 'blocked', rule: 1 });
    mocks.settleFailed.mockResolvedValueOnce('succeeded');
    const { client } = createClient();

    await expect(persistGeneratedOutput(client, client, generation, 'https://tempfile.example.com/p1.png'))
      .resolves.toBe('succeeded');
  });

  it('keeps nothing it could not check, and throws so the import is tried again', async () => {
    mocks.check.mockResolvedValueOnce({ outcome: 'unchecked', reason: 'timeout' });
    const { client, calls } = createClient();

    await expect(persistGeneratedOutput(client, client, generation, 'https://tempfile.example.com/p1.png'))
      .rejects.toThrow('could not be checked (timeout)');

    expect(calls.uploads).toEqual([]);
    expect(mocks.settle).not.toHaveBeenCalled();
    expect(mocks.settleFailed).not.toHaveBeenCalled();
    expect(mocks.logBackendWarning).toHaveBeenCalledWith('generation_output_check_unchecked', {
      generationId: 'gen-1',
      model: 'seedream-5.5',
      reason: 'timeout',
      lastImportAttempt: false,
    });
  });

  it('stores an allowed render as before', async () => {
    const { client, calls } = createClient();

    await expect(persistGeneratedOutput(client, client, generation, 'https://tempfile.example.com/p1.png'))
      .resolves.toBe('succeeded');

    expect(calls.uploads).toEqual(['generated_images/user-1/generated_p1.png']);
    expect(mocks.settleFailed).not.toHaveBeenCalled();
  });

  it('stores a sound or a render where no key is set, unasked', async () => {
    mocks.check.mockResolvedValueOnce({ outcome: 'not_checked', reason: 'not_configured' });
    const { client, calls } = createClient();

    await expect(persistGeneratedOutput(client, client, generation, 'https://tempfile.example.com/p1.png'))
      .resolves.toBe('succeeded');
    expect(calls.uploads).toHaveLength(1);
  });

  it('does not check a website start\'s render', async () => {
    const { client, calls } = createClient();

    await persistGeneratedOutput(
      client,
      client,
      { ...generation, workflow_settings: { model: 'seedream-5.5', safetySurface: 'web' } },
      'https://tempfile.example.com/p1.png',
    );

    expect(mocks.check).not.toHaveBeenCalled();
    expect(calls.uploads).toHaveLength(1);
  });

  it('checks a run that records no surface, as a template step', async () => {
    const { client } = createClient();

    await persistGeneratedOutput(client, client, { ...generation, workflow_settings: null }, 'https://tempfile.example.com/p1.png');

    expect(mocks.check).toHaveBeenCalledTimes(1);
  });

  describe('a run of several renders', () => {
    it('keeps none when one is blocked, removing those already stored', async () => {
      mocks.check
        .mockResolvedValueOnce({ outcome: 'allowed' })
        .mockResolvedValueOnce({ outcome: 'blocked', rule: 1 });
      const { client, calls } = createClient();

      await expect(persistGeneratedOutputList(
        client,
        client,
        generation,
        ['https://tempfile.example.com/p1-0.png', 'https://tempfile.example.com/p1-1.png'],
        '2026-12-01T11:05:46.000Z',
      )).resolves.toEqual({ status: 'blocked', outputs: [] });

      expect(calls.uploads).toEqual(['generated_images/user-1/generated_p1_0.png']);
      expect(calls.removals).toContain('generated_images/user-1/generated_p1_0.png');
      expect(mocks.settle).not.toHaveBeenCalled();
      expect(mocks.settleFailed).toHaveBeenCalledWith(client, 'p1', '2026-12-01T11:05:46.000Z', GENERATION_OUTPUT_BLOCKED_MESSAGE);
    });

    it('settles nothing while a render could not be checked, so the import is tried again', async () => {
      mocks.check
        .mockResolvedValueOnce({ outcome: 'allowed' })
        .mockResolvedValueOnce({ outcome: 'unchecked', reason: 'http_503' });
      const { client } = createClient();

      await expect(persistGeneratedOutputList(
        client,
        client,
        generation,
        ['https://tempfile.example.com/p1-0.png', 'https://tempfile.example.com/p1-1.png'],
      )).rejects.toThrow('Persisted 1 of 2 provider outputs');

      expect(mocks.settle).not.toHaveBeenCalled();
      expect(mocks.settleFailed).not.toHaveBeenCalled();
    });
  });
});
