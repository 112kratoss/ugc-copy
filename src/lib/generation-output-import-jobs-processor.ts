import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { notifyGenerationStatus } from '@/lib/mobile-notifications';
import { placeFinishedTemplateStep } from '@/lib/template-step-announcement';

import {
  claimGenerationOutputImportJobs,
  finishGenerationOutputImportJob,
  type GenerationOutputImportJob,
} from '@/lib/generation-output-import-jobs';
import {
  persistGeneratedOutput,
  persistGeneratedOutputList,
  settleKnownBlockedOutput,
  type SyncableGenerationRecord,
} from '@/lib/generation-services';
import { jobErrorMessage } from '@/lib/job-error-message';
import {
  GENERATION_OUTPUT_BLOCKED_ERROR_PREFIX,
  GENERATION_OUTPUT_CHECK_LAST_IMPORT_ATTEMPT,
} from '@/lib/generation-output-check';

export const GENERATION_OUTPUT_IMPORT_BATCH_LIMIT = 4;
// Admission deadline, not an interruption of an import already persisting.
export const GENERATION_OUTPUT_IMPORT_TIME_BUDGET_MS = 60_000;

type GenerationRow = SyncableGenerationRecord & {
  workflow_settings?: Record<string, unknown> | null;
  template_run_step_id?: string | null;
};

function retryDelay(attempt: number) {
  return Math.min(15 * 60, 60 * (2 ** Math.max(0, attempt)));
}

async function loadGeneration(client: SupabaseClient, id: string): Promise<GenerationRow> {
  const { data, error } = await client
    .from('generations')
    .select('id, user_id, prediction_id, status, output_url, model, category, workflow_settings, created_at, completed_at, template_run_id, template_run_step_id')
    .eq('id', id)
    .single();
  if (error) throw error;
  if (!data) throw new Error(`Generation ${id} no longer exists.`);
  return data as GenerationRow;
}

/**
 * `blocked`: the results check did not keep the render (`generation-output-check`):
 * it was refused, or still unchecked on the check's last try. The run is failed
 * and refunded, and the job is done: trying it again would meet a failed run.
 */
type ImportOutcome = { generation: GenerationRow; outcome: 'succeeded' | 'blocked' };

async function importOne(client: SupabaseClient, job: GenerationOutputImportJob): Promise<ImportOutcome> {
  const generation = await loadGeneration(client, job.generation_id);
  if (generation.status === 'succeeded' && generation.output_url) return { generation, outcome: 'succeeded' };
  const knownBlocked = typeof job.last_error === 'string' && job.last_error.startsWith(GENERATION_OUTPUT_BLOCKED_ERROR_PREFIX);
  // A block whose settlement committed but lost its answer: the run is already
  // failed and refunded, and only the creator's notice and the job are left.
  if (generation.status === 'failed' && knownBlocked) return { generation, outcome: 'blocked' };
  if (generation.status === 'failed') {
    throw new Error('Generation settled as failed before its provider output could be imported.');
  }

  // A block an earlier try could not settle is settled first, before anything
  // is downloaded: a failed download would overwrite its record.
  if (knownBlocked) {
    const settled = await settleKnownBlockedOutput(client, client, generation, job.provider_completed_at);
    if (settled === 'blocked') return { generation, outcome: 'blocked' };
    if (settled !== 'succeeded') throw new Error(`Blocked output settled as ${settled}.`);
    return { generation, outcome: 'succeeded' };
  }

  // Whether this is the check's last try before an unchecked render fails.
  const options = {
    outputCheck: {
      lastImportAttempt: job.attempt_count >= GENERATION_OUTPUT_CHECK_LAST_IMPORT_ATTEMPT,
    },
  };

  if (job.output_urls.length > 1 || generation.model === 'grok-imagine-image') {
    const result = await persistGeneratedOutputList(
      client,
      client,
      generation,
      job.output_urls,
      job.provider_completed_at,
      options,
    );
    if (result.status === 'blocked') return { generation, outcome: 'blocked' };
    if (result.outputs.length === 0 || result.status !== 'succeeded') {
      throw new Error('No provider output was persisted.');
    }
    return { generation, outcome: 'succeeded' };
  }

  const status = await persistGeneratedOutput(
    client,
    client,
    generation,
    job.output_urls[0]!,
    job.provider_completed_at,
    options,
  );
  if (status === 'blocked') return { generation, outcome: 'blocked' };
  if (status !== 'succeeded') {
    throw new Error(`Output persistence settled as ${status}.`);
  }
  return { generation, outcome: 'succeeded' };
}

/**
 * Tells the creator their render is ready.
 *
 * An ordinary creation is always announced. A template step is announced when
 * the run then waits on the person, or is done: its result goes to a review,
 * or it is the result of the run. A step the run carries on from by itself is
 * not, because the person asked for the result and not for each render on the
 * way to it. A step that cannot be placed is announced, without saying which
 * it is: a notification too many costs less than a run waiting for a review
 * that nobody was told about.
 */
async function announceImportedOutput(client: SupabaseClient, generation: GenerationRow) {
  const templateRunId = generation.template_run_id;
  if (!templateRunId) {
    await notifyGenerationStatus(client, generation, 'succeeded');
    return;
  }

  const place = await placeFinishedTemplateStep(client, {
    id: generation.id,
    template_run_id: templateRunId,
    template_run_step_id: generation.template_run_step_id,
  });
  if (place === 'intermediate') return;

  await notifyGenerationStatus(client, generation, 'succeeded', place === 'unplaced' ? undefined : place);
}

export async function processGenerationOutputImportJobs(params: {
  client: SupabaseClient;
  lockedBy: string;
  limit?: number;
  /** The caller's own admission deadline (absolute ms); the earlier of it and this sweep's budget wins. */
  deadlineMs?: number;
}) {
  const startedAt = Date.now();
  const admitUntil = Math.min(
    startedAt + GENERATION_OUTPUT_IMPORT_TIME_BUDGET_MS,
    params.deadlineMs ?? Number.POSITIVE_INFINITY,
  );
  const limit = Math.max(0, Math.min(params.limit ?? GENERATION_OUTPUT_IMPORT_BATCH_LIMIT, GENERATION_OUTPUT_IMPORT_BATCH_LIMIT));
  const summary = { claimed: 0, completed: 0, retried: 0, exhausted: 0 };

  // Strictly sequential: one job may stage a 250 MB video and invoke ffmpeg.
  // Bounded parallelism belongs in separate image/video worker pools, not one
  // serverless process whose temporary disk is shared by every promise.
  while (summary.claimed < limit && Date.now() < admitUntil) {
    // Do not hold leases on jobs this invocation may never start. Their next
    // worker can claim them immediately rather than waiting for a stale lease.
    const [job] = await claimGenerationOutputImportJobs({
      client: params.client,
      limit: 1,
      lockedBy: params.lockedBy,
    });
    if (!job) break;
    summary.claimed += 1;
    try {
      const { generation, outcome } = await importOne(params.client, job);
      if (outcome === 'blocked') {
        // Told as any failed run is: its push says the credits came back. The
        // notifier never throws, so it cannot undo the refund.
        await notifyGenerationStatus(params.client, generation, 'failed');
      } else {
        // The import now owns the success transition formerly handled by status
        // polling. The notification's generation/status dedupe key covers retries.
        await announceImportedOutput(params.client, generation);
      }
      await finishGenerationOutputImportJob({
        client: params.client,
        id: job.id,
        lockedBy: params.lockedBy,
        succeeded: true,
      });
      summary.completed += 1;
    } catch (error) {
      const outcome = await finishGenerationOutputImportJob({
        client: params.client,
        id: job.id,
        lockedBy: params.lockedBy,
        succeeded: false,
        error: jobErrorMessage(error),
        retryDelaySeconds: retryDelay(job.attempt_count),
      });
      if (outcome === 'exhausted') summary.exhausted += 1;
      else summary.retried += 1;
    }
  }
  return summary;
}
