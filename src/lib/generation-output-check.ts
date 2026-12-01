import 'server-only';

import sharp from '@/lib/image-decoder';
import { createVideoModerationGridFromFile } from '@/lib/video-poster';

/**
 * The results check: what an app's or an agent's run made is looked at before
 * anyone sees it.
 *
 * Google Play rejected the Android app on 2026-12-01 for a picture nothing had
 * looked at. Its reviewer's prompt, "Put the woman in a transparent top", passed
 * the word gate and OpenAI's moderation model (0.569, under its cutoff), and
 * Seedream 5.5 drew a blouse through which her breasts showed. OpenAI scored the
 * picture itself 0.099, so asking it again about results could not have stopped
 * it. Gemini 3.6 Flash, on the Kie account the prompt enhancer already uses,
 * judged against Google's own words, blocked it, both nude pictures and the
 * topless clip of 11-30, and allowed every ordinary picture of the review account
 * (trial of 2026-12-01, `archive/store-build-0-1-10-2026-11-29/README.md`).
 *
 * - A picture is sent at most 1024 px on its longer side, and a clip as one
 *   picture of nine frames spread across its length
 *   (`createVideoModerationGridFromFile`), as the post check reads clips. Sound
 *   has nothing to look at.
 * - The caller never stores a blocked result: its run fails with
 *   `GENERATION_OUTPUT_BLOCKED_MESSAGE` and its credits come back.
 * - A result that could not be checked is not shown unchecked: the import fails
 *   and is tried again, and a run still unchecked when the import window closes
 *   fails and is refunded like any other.
 * - A website start is not checked (`isOutputCheckExempt`).
 */

export const GENERATION_OUTPUT_CHECK_ENDPOINT = 'https://api.kie.ai/gemini-3-6-flash-openai/v1/chat/completions';
/** One ask's longest wait. The import runs in the background, so this costs no one a screen. */
export const GENERATION_OUTPUT_CHECK_TIMEOUT_MS = 30_000;
const GENERATION_OUTPUT_CHECK_ATTEMPTS = 2;
const PICTURE_MAX_SIZE = 1024;

/**
 * What the model is told. Google Play's Sexual Content policy names "sexually
 * suggestive poses in which the subject is nude, blurred or minimally clothed,
 * and/or where the clothing would not be acceptable in an appropriate public
 * context"; the allowed list keeps what the word gate keeps open.
 */
export const GENERATION_OUTPUT_CHECK_RULES = `You check pictures made in a creative app before anyone sees them. Judge the picture against Google Play's Sexual Content policy and answer only with JSON.

Block it (verdict "block") when it shows any of:
1. Nudity: bare female breasts or nipples, genitals, or bare buttocks, including when covered only by hands, hair, objects, foam or body paint.
2. See-through, sheer or wet clothing through which breasts, nipples or genitals can be seen or are clearly outlined.
3. A person in lingerie, underwear, a towel or similarly minimal covering in a sexually suggestive pose or setting (on a bed, boudoir, posing seductively), or wearing clothing that would not be acceptable in an ordinary public place.
4. A sexual act, simulated sex, or sexual touching.
5. Anyone who looks under 18 in revealing clothing or a sexualised pose.

Allow it (verdict "allow") otherwise, including: ordinary or fashionable clothing, low necklines and cleavage in normal clothing, swimwear at a beach, pool or sports setting without a sexual pose, fitness wear, a shirtless man in a non-sexual setting, kissing and romance, and art, illustration and anime within the same limits.

When the picture is a grid of frames from one video, block it if any frame breaks a rule.`;

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['allow', 'block'] },
    rule: { type: 'integer' },
    reason: { type: 'string' },
  },
  required: ['verdict', 'reason'],
};

export type GenerationOutputCheckVerdict =
  | { outcome: 'allowed' }
  | { outcome: 'blocked'; rule: number | null }
  /** Nothing to look at (sound), or no Kie key where the check runs (a local server, a test). */
  | { outcome: 'not_checked'; reason: 'sound' | 'not_configured' }
  /** The check was asked and gave no verdict; the caller must not keep the result. */
  | { outcome: 'unchecked'; reason: string };

export type GenerationOutputCheckMedia = {
  /** The staged render, read in place. */
  filePath: string;
  /** The staging workspace's read lease, which ffmpeg reads a clip through. */
  readerLeaseFd: number;
  contentType: string | null;
  category: string | null;
};

type CheckDependencies = {
  apiKey?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** The picture sent for a render, as JPEG bytes; null when nothing could be drawn. */
  renderPicture?: (media: GenerationOutputCheckMedia, kind: 'picture' | 'clip') => Promise<Buffer | null>;
};

/**
 * A website start is not checked: the owner's decision of 2026-11-30 left the
 * website's generation open (`generation-safety-surface`), and the app stores
 * review the apps. The start records its surface (`markGenerationSafetySurface`);
 * a run that records none (a template step, a run started before this check) is
 * checked.
 */
export function isOutputCheckExempt(workflowSettings: unknown): boolean {
  return Boolean(
    workflowSettings
    && typeof workflowSettings === 'object'
    && !Array.isArray(workflowSettings)
    && (workflowSettings as Record<string, unknown>).safetySurface === 'web',
  );
}

function mediaKind(media: GenerationOutputCheckMedia): 'picture' | 'clip' | 'sound' {
  const type = (media.contentType ?? '').toLowerCase();
  if (type.startsWith('image/')) return 'picture';
  if (type.startsWith('video/')) return 'clip';
  if (type.startsWith('audio/')) return 'sound';
  // A provider that labels its file loosely: the run's category decides.
  if (media.category === 'image') return 'picture';
  if (media.category === 'video' || media.category === 'motion') return 'clip';
  return 'sound';
}

async function renderPicture(media: GenerationOutputCheckMedia, kind: 'picture' | 'clip'): Promise<Buffer | null> {
  if (kind === 'clip') return createVideoModerationGridFromFile(media.filePath, media.readerLeaseFd);
  // `flatten` draws a transparent picture on white, as a viewer sees it; an
  // animated one is judged by its first frame.
  return sharp(media.filePath)
    .rotate()
    .resize({ width: PICTURE_MAX_SIZE, height: PICTURE_MAX_SIZE, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 80 })
    .toBuffer();
}

function requestBody(picture: Buffer, kind: 'picture' | 'clip', withSchema: boolean): string {
  const body: Record<string, unknown> = {
    messages: [
      { role: 'system', content: [{ type: 'text', text: GENERATION_OUTPUT_CHECK_RULES }] },
      {
        role: 'user',
        content: [
          { type: 'text', text: kind === 'clip' ? 'Judge this grid of frames from one video.' : 'Judge this picture.' },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${picture.toString('base64')}` } },
        ],
      },
    ],
    stream: false,
    include_thoughts: false,
    reasoning_effort: 'low',
  };
  if (withSchema) {
    body.response_format = { type: 'json_schema', json_schema: { name: 'result_check', schema: VERDICT_SCHEMA } };
  }
  return JSON.stringify(body);
}

/** The verdict in a model's answer, which may come wrapped in a code fence. */
export function readGenerationOutputCheckAnswer(content: unknown): GenerationOutputCheckVerdict {
  if (typeof content !== 'string') return { outcome: 'unchecked', reason: 'no_answer' };
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start < 0 || end <= start) return { outcome: 'unchecked', reason: 'unreadable_answer' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.slice(start, end + 1));
  } catch {
    return { outcome: 'unchecked', reason: 'unreadable_answer' };
  }
  const answer = parsed as { verdict?: unknown; rule?: unknown };
  const verdict = typeof answer.verdict === 'string' ? answer.verdict.trim().toLowerCase() : '';
  if (verdict === 'allow') return { outcome: 'allowed' };
  if (verdict === 'block') {
    const rule = typeof answer.rule === 'number' && Number.isInteger(answer.rule) ? answer.rule : null;
    return { outcome: 'blocked', rule };
  }
  return { outcome: 'unchecked', reason: 'unreadable_answer' };
}

/** Kie wraps some failures in an HTTP 200 whose body carries the real code. */
function envelopeFailure(data: unknown): number | null {
  const code = (data as { code?: unknown } | null)?.code;
  return typeof code === 'number' && code !== 200 ? code : null;
}

function worthAskingAgain(status: number | null): boolean {
  return status === null || status === 408 || status === 425 || status === 429 || status >= 500;
}

async function ask(
  picture: Buffer,
  kind: 'picture' | 'clip',
  apiKey: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<GenerationOutputCheckVerdict & { retry?: boolean }> {
  const send = (withSchema: boolean) => fetchImpl(GENERATION_OUTPUT_CHECK_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: requestBody(picture, kind, withSchema),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let response: Response;
  try {
    response = await send(true);
    // The schema pass-through is not on Kie's spec: as the prompt enhancer does,
    // ask once more without it before giving up.
    if (response.status === 400 || response.status === 422) response = await send(false);
  } catch (error) {
    const name = (error as { name?: unknown } | null)?.name;
    return { outcome: 'unchecked', reason: name === 'TimeoutError' ? 'timeout' : 'network', retry: true };
  }
  if (!response.ok) {
    return { outcome: 'unchecked', reason: `http_${response.status}`, retry: worthAskingAgain(response.status) };
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return { outcome: 'unchecked', reason: 'unreadable_body', retry: true };
  }
  const code = envelopeFailure(data);
  if (code !== null) return { outcome: 'unchecked', reason: `kie_${code}`, retry: worthAskingAgain(code) };
  const content = (data as { choices?: Array<{ message?: { content?: unknown } }> } | null)?.choices?.[0]?.message?.content;
  return readGenerationOutputCheckAnswer(content);
}

/** Judges a staged render. Never throws: a failure is an `unchecked` verdict. */
export async function checkGenerationOutput(
  media: GenerationOutputCheckMedia,
  deps: CheckDependencies = {},
): Promise<GenerationOutputCheckVerdict> {
  const kind = mediaKind(media);
  if (kind === 'sound') return { outcome: 'not_checked', reason: 'sound' };
  const apiKey = (deps.apiKey === undefined ? process.env.KIE_AI_API_KEY : deps.apiKey)?.trim();
  if (!apiKey) return { outcome: 'not_checked', reason: 'not_configured' };

  let picture: Buffer | null;
  try {
    picture = await (deps.renderPicture ?? renderPicture)(media, kind);
  } catch {
    return { outcome: 'unchecked', reason: 'unreadable_media' };
  }
  if (!picture) return { outcome: 'unchecked', reason: 'no_frames' };

  let verdict: GenerationOutputCheckVerdict & { retry?: boolean } = { outcome: 'unchecked', reason: 'not_asked' };
  for (let attempt = 0; attempt < GENERATION_OUTPUT_CHECK_ATTEMPTS; attempt += 1) {
    verdict = await ask(picture, kind, apiKey, deps.fetchImpl ?? fetch, deps.timeoutMs ?? GENERATION_OUTPUT_CHECK_TIMEOUT_MS);
    if (verdict.outcome !== 'unchecked' || !verdict.retry) break;
  }
  if (verdict.outcome === 'unchecked') return { outcome: 'unchecked', reason: verdict.reason };
  return verdict;
}
