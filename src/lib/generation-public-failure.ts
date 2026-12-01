import { describeKnownProviderRefusal } from '@/lib/provider-failure-messages';

export type GenerationStartFailureCode =
  | 'insufficient_credits'
  | 'invalid_input_media'
  | 'service_misconfigured'
  | 'provider_busy'
  | 'provider_unavailable'
  | 'provider_rejected'
  | 'submission_pending'
  | 'prompt_blocked';

/** Shown when `generation-prompt-safety` refuses a prompt, or
 * `generation-content-moderation` a prompt or a picture; kept here so client
 * code can reuse the copy without bundling the rules. */
export const GENERATION_PROMPT_BLOCKED_MESSAGE =
  'Magic Booklet can’t create this. We don’t make nude, undressed, see-through or sexual images of people, '
  + 'or anything sexual involving minors. Change your prompt or picture and try again. No credits were used.';

/** Shown when `generation-content-moderation` could not check a picture, which
 * is never let through unchecked. Answered as `invalid_input_media`. */
export const GENERATION_PICTURE_UNCHECKED_MESSAGE =
  'We couldn’t check one of your pictures. Try again in a moment, or use a JPEG, PNG or WebP picture. '
  + 'No credits were used.';

/** Shown while a submission's outcome is unknown and its credits are confirmed
 * as still reserved. A run worker shows the same words on a step it links
 * back to its own earlier start, which is in that same state. */
export const GENERATION_SUBMISSION_PENDING_MESSAGE =
  'We could not confirm this request with the generation provider in time. It may still be running — check Studio in a few minutes. Your credits stay reserved until it resolves, and are returned automatically if it does not.';

/**
 * The failure code of a start refused, before anything is held, for what its provider
 * would refuse after the hold (provider-input-limits: a prompt too long or too short
 * for the model, a reference clip, track or element too short; and a canvas step's
 * reference audio past its release's caps). Its message names the model and the limit
 * and none of the prompt.
 *
 * It is not one of the codes a run fails with: POST /api/generations answers it as
 * INVALID_GENERATION_REQUEST in the refusal's own words, and the public copy below ends
 * a run step as `provider_rejected`. A step whose recipe is its viewer's own says the
 * words instead (`getProviderInputRefusal`).
 */
export const PROVIDER_INPUT_REFUSED = 'provider_input_refused';
export type ProviderInputRefusedCode = typeof PROVIDER_INPUT_REFUSED;

/**
 * What a step refused that way says where its recipe is private (a run of a published
 * template): no model, no limit, no prompt. The same prompt and files are refused
 * again, so it offers a new run, not a retry.
 */
export const PROVIDER_INPUT_REFUSED_MESSAGE =
  'This step could not be started because part of this run is outside what the template’s model accepts, such as a clip that is too short or too long. No credits were used for it. Retrying will not help: start a new run with different uploads to try again.';

/**
 * A motion run's character picture its start cannot send (`resolveMotionCharacterImage`): one the
 * caller may not use, or one storage would not sign again. Said in its own words wherever the start's
 * refusal is shown, a canvas step's included, which read it as any unreadable upload and asked for a
 * clear JPEG of at least 256×256 px.
 */
export const MOTION_CHARACTER_PICTURE_REFUSAL =
  'The character picture could not be used. Add your own character picture, then retry.';

export type PublicGenerationStartFailure = Readonly<{
  code: GenerationStartFailureCode;
  message: string;
}>;

const GENERATION_START_FAILURE_CODES = new Set<GenerationStartFailureCode>([
  'insufficient_credits',
  'invalid_input_media',
  'service_misconfigured',
  'provider_busy',
  'provider_unavailable',
  'provider_rejected',
  'submission_pending',
  'prompt_blocked',
]);

/**
 * Marks an error whose generation was *held* rather than refunded (F14).
 *
 * The copy follows confirmed state, not the error shape. Both standalone and
 * template starts retain ambiguous reservations. If the marker write cannot
 * be confirmed, carry recovery metadata with cautious status-only copy rather
 * than promising reserved credits from an unconfirmed database response.
 *
 * Non-enumerable so the flag never leaks into a serialized error payload.
 */
const HELD_SUBMISSION_FLAG = '__magicbookletHeldSubmission';
const HELD_SUBMISSION_GENERATION_ID = '__magicbookletHeldGenerationId';
const UNCONFIRMED_SUBMISSION_FLAG = '__magicbookletUnconfirmedSubmission';

export function markHeldProviderSubmission(
  error: unknown,
  generationId?: string | null,
  options: { confirmed?: boolean } = {},
): void {
  if (!error || typeof error !== 'object') return;
  Object.defineProperty(error, UNCONFIRMED_SUBMISSION_FLAG, {
    value: options.confirmed === false, enumerable: false, configurable: true, writable: true,
  });
  Object.defineProperty(error, HELD_SUBMISSION_FLAG, {
    value: true,
    enumerable: false,
    configurable: true,
    writable: true,
  });
  if (generationId?.trim()) {
    Object.defineProperty(error, HELD_SUBMISSION_GENERATION_ID, {
      value: generationId.trim(),
      enumerable: false,
      configurable: true,
      writable: false,
    });
  }
}

/** Server-only workflow recovery metadata. Non-enumerable on the originating
 * error so API serializers never expose internal generation identifiers. */
export function getHeldProviderSubmissionGenerationId(error: unknown): string | null {
  if (!isHeldProviderSubmission(error) || !error || typeof error !== 'object') return null;
  const value = (error as Record<string, unknown>)[HELD_SUBMISSION_GENERATION_ID];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function isHeldProviderSubmission(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === 'object'
    && (error as Record<string, unknown>)[HELD_SUBMISSION_FLAG] === true,
  );
}

const REFUNDED_START_GENERATION_ID = '__magicbookletRefundedStartGenerationId';

/**
 * Marks an error whose generation was failed and refunded at start: the
 * opposite outcome to a held submission, and never set together with it.
 *
 * The start services set it only when their settlement released the hold
 * itself. A request that started the generation answers with the error and
 * has no use for the mark. A run worker has nobody to answer, and reads it to
 * announce the failure if the step ends there.
 *
 * Non-enumerable for the same reason as the held-submission metadata.
 */
export function markRefundedGenerationStart(error: unknown, generationId: string): void {
  if (!error || typeof error !== 'object') return;
  Object.defineProperty(error, REFUNDED_START_GENERATION_ID, {
    value: generationId,
    enumerable: false,
    configurable: true,
    writable: false,
  });
}

/** The generation a refused start failed and refunded, when the error carries one. */
export function getRefundedStartGenerationId(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const value = (error as Record<string, unknown>)[REFUNDED_START_GENERATION_ID];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

const START_IN_PROGRESS_GENERATION_ID = '__magicbookletStartInProgressGenerationId';

/**
 * Marks an error from a start that was repeated while the first one is still
 * unresolved, with the generation that holds the request key: it is active
 * and has no provider task yet (`in_progress` from the start RPC).
 *
 * A request answers with the error itself and its client retries. A run worker
 * made both starts, so that generation belongs to its own step: it reads the
 * mark and takes the generation back. The other 409s (a start the function
 * refused, which carries `markGenerationStartRefusal`, and a changed catalog)
 * never resolve.
 *
 * Non-enumerable for the same reason as the held-submission metadata.
 */
export function markGenerationStartInProgress(error: unknown, generationId: string): void {
  if (!error || typeof error !== 'object') return;
  Object.defineProperty(error, START_IN_PROGRESS_GENERATION_ID, {
    value: generationId,
    enumerable: false,
    configurable: true,
    writable: false,
  });
}

/** The generation an unresolved earlier start still holds, when the error carries one. */
export function getInProgressStartGenerationId(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const value = (error as Record<string, unknown>)[START_IN_PROGRESS_GENERATION_ID];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * The answers of the start functions that refuse a start for what its row is.
 * Nothing was reserved, and the same row is refused again however often it is
 * asked: `invalid_template_context` (the run has ended, or the step row is
 * not one this start fits), `template_step_already_started` (the row has a
 * generation this start does not match) and `key_already_used` (the request
 * key belongs to a start that is over).
 */
export type GenerationStartRefusal =
  | 'invalid_template_context'
  | 'template_step_already_started'
  | 'key_already_used';

const GENERATION_START_REFUSALS = new Set<GenerationStartRefusal>([
  'invalid_template_context',
  'template_step_already_started',
  'key_already_used',
]);

const START_REFUSAL = '__magicbookletStartRefusal';

/**
 * Marks an error from a start the database refused outright with the answer
 * it gave. All three reach a caller as the same 409.
 *
 * A request answers with the error itself. A run worker has to tell them
 * apart from the 409 of a start that is still in progress, and from each
 * other: a template step refused for its request key or its generation can be
 * retried as a new attempt, which is a new row with a new key, and one
 * refused for its context is refused as a new attempt too.
 *
 * Non-enumerable for the same reason as the held-submission metadata.
 */
export function markGenerationStartRefusal(error: unknown, refusal: GenerationStartRefusal): void {
  if (!error || typeof error !== 'object') return;
  Object.defineProperty(error, START_REFUSAL, {
    value: refusal,
    enumerable: false,
    configurable: true,
    writable: false,
  });
}

/** What the start function answered when it refused the start, when the error carries it. */
export function getGenerationStartRefusal(error: unknown): GenerationStartRefusal | null {
  if (!error || typeof error !== 'object') return null;
  const value = (error as Record<string, unknown>)[START_REFUSAL];
  return GENERATION_START_REFUSALS.has(value as GenerationStartRefusal) ? value as GenerationStartRefusal : null;
}

function recordValue(error: unknown, keys: string[]): unknown {
  if (!error || typeof error !== 'object') return undefined;
  const record = error as Record<string, unknown>;
  for (const key of keys) {
    if (record[key] !== undefined) return record[key];
  }
  return undefined;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  const message = recordValue(error, ['message', 'error', 'detail']);
  return typeof message === 'string' ? message : '';
}

function errorStatus(error: unknown): number | null {
  const status = recordValue(error, ['status', 'statusCode', 'status_code']);
  return typeof status === 'number' && Number.isFinite(status) ? status : null;
}

function errorCode(error: unknown): string {
  const code = recordValue(error, ['failureCode', 'failure_code', 'code', 'errorCode', 'error_code']);
  return typeof code === 'string' || typeof code === 'number' ? String(code) : '';
}

function normalizedSignal(value: string): string {
  return value.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function hasInvalidInputMediaSignal(value: string): boolean {
  const signal = normalizedSignal(value);
  if (!signal) return false;

  return [
    /(?:invalid|unsupported|corrupt(?:ed)?|unreadable|malformed) (?:input )?(?:image|media|file|upload|reference)/,
    /(?:image|media|file|upload|reference).{0,48}(?:invalid|unsupported|corrupt(?:ed)?|unreadable|malformed|too small|too large)/,
    /(?:dimension|dimensions|resolution).{0,40}(?:invalid|unsupported|minimum|at least|too small|too low|low)/,
    /(?:minimum|invalid) (?:image )?(?:width|height|dimensions|resolution)/,
    /unsupported (?:image )?(?:format|file type|mime type)/,
    /(?:failed|unable) to decode (?:the )?(?:image|media|file|upload)/,
    /(?:image|media|file|upload) validation failed/,
    /(?:no|zero|0) valid (?:images?|media|files?|uploads?)/,
    /could not read one of the uploads/,
  ].some((pattern) => pattern.test(signal));
}

/**
 * The words of a start refused for what its provider would refuse, which name the model
 * and the limit, or null for any other error. Only a caller whose viewer owns the recipe
 * shows them: the canvas, and a template's test run by its creator.
 */
export function getProviderInputRefusal(error: unknown): string | null {
  if (errorCode(error) !== PROVIDER_INPUT_REFUSED) return null;
  const message = errorMessage(error).trim();
  return message || null;
}

export function normalizeGenerationStartFailureCode(value: unknown): GenerationStartFailureCode | null {
  return typeof value === 'string' && GENERATION_START_FAILURE_CODES.has(value as GenerationStartFailureCode)
    ? value as GenerationStartFailureCode
    : null;
}

/** Returns true only for deterministic media failures that need a replacement
 * upload. A known structured code wins over message heuristics. */
export function requiresReplacementGenerationInput(input: {
  code?: unknown;
  message?: string | null;
}): boolean {
  const code = normalizeGenerationStartFailureCode(input.code);
  if (code) return code === 'invalid_input_media';
  return hasInvalidInputMediaSignal(input.message ?? '');
}

/** Consumer-safe provider failure copy. Never returns provider payloads, URLs,
 * private prompts, or model identifiers. */
export function getPublicGenerationStartFailure(error: unknown): PublicGenerationStartFailure {
  // First, because it is the only branch that describes what happened to the
  // user's credits rather than what the provider said. Deliberately never says
  // "retry": a retry here starts a second generation and places a second hold
  // while the first submission may still be accepted and billed.
  if (isHeldProviderSubmission(error)) {
    if (recordValue(error, [UNCONFIRMED_SUBMISSION_FLAG]) === true) {
      return {
        code: 'submission_pending',
        message: 'We could not confirm the current status of this request. It may still be running. Check Studio in a few minutes before starting it again.',
      };
    }
    return {
      code: 'submission_pending',
      message: GENERATION_SUBMISSION_PENDING_MESSAGE,
    };
  }

  const status = errorStatus(error);
  const message = normalizedSignal(errorMessage(error));
  const code = normalizedSignal(errorCode(error));
  const signal = `${code} ${message}`.trim();

  if (code === 'prompt blocked') {
    return { code: 'prompt_blocked', message: GENERATION_PROMPT_BLOCKED_MESSAGE };
  }
  // Before the words are read: "try again in a moment" must not read as a busy provider.
  if (errorMessage(error).trim() === GENERATION_PICTURE_UNCHECKED_MESSAGE) {
    return { code: 'invalid_input_media', message: GENERATION_PICTURE_UNCHECKED_MESSAGE };
  }

  // Read by its code alone, before any words: they carry a label the creator chose, and
  // one that says "busy" or "invalid image" must not leave a step waiting on a provider
  // or asking for a new upload. Nothing was held, and the same request is refused again.
  if (code === normalizedSignal(PROVIDER_INPUT_REFUSED)) {
    return { code: 'provider_rejected', message: PROVIDER_INPUT_REFUSED_MESSAGE };
  }

  if (code === 'service misconfigured') {
    return {
      code: 'service_misconfigured',
      message: 'Generation setup is incomplete. No credits were charged for this attempt. Ask an administrator to finish the service setup before retrying.',
    };
  }

  if (status === 402 || /insufficient (?:credits?|balance)|not enough credits?/.test(signal)) {
    return {
      code: 'insufficient_credits',
      message: 'Insufficient credits for this generation step.',
    };
  }

  // A model's own safety check refusing the request at submission ("Your prompt was
  // flagged by Website as violating content policies."), in the words the same refusal
  // is stored in when it is met later. Before the transient checks: a direct provider
  // 500 carrying it is a refusal, not an outage to retry.
  const knownRefusal = describeKnownProviderRefusal(errorMessage(error));
  if (knownRefusal) {
    return { code: 'provider_rejected', message: knownRefusal };
  }

  // Transient provider failures take precedence over media words in messages
  // such as "image generation capacity is unavailable".
  if (status === 429 || /rate.?limit|too many requests|busy|capacity|overloaded/.test(signal)) {
    return {
      code: 'provider_busy',
      message: 'The generation provider is busy right now. Please retry this step shortly.',
    };
  }

  if (
    (status !== null && status >= 500)
    || /timeout|timed out|network|fetch failed|econn|enotfound|unavailable|maintenance|service outage/.test(signal)
  ) {
    return {
      code: 'provider_unavailable',
      message: 'The generation provider is temporarily unavailable. Please retry this step shortly.',
    };
  }

  // Still an input to replace, in the words that say which and how (`MOTION_CHARACTER_PICTURE_REFUSAL`).
  if (errorMessage(error).trim() === MOTION_CHARACTER_PICTURE_REFUSAL) {
    return { code: 'invalid_input_media', message: MOTION_CHARACTER_PICTURE_REFUSAL };
  }

  if (hasInvalidInputMediaSignal(signal)) {
    return {
      code: 'invalid_input_media',
      message: 'The generation model could not read one of the uploads. Start a new run with a clear JPEG, PNG, or WebP image at least 256×256 px.',
    };
  }

  return {
    code: 'provider_rejected',
    message: 'The generation provider could not accept this request. Check the template inputs before retrying.',
  };
}
