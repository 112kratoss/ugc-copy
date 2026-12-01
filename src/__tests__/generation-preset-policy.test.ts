import { describe, expect, it } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import {
  INVALID_PRESET_INPUTS_CODE,
  PRESET_CHANGED_CODE,
  PRESET_CONSENT_LINE,
  PRESET_NOT_FOUND_CODE,
  PRESET_CHECK_UNANSWERED_WORDS,
  PRESET_PRICE_REFUSAL_CODES,
  PRESET_REFUSAL_WORDS,
  presetMainAction,
  presetPriceChangedWords,
  presetStartOutcome,
  presetBoxAction,
  presetBoxesReady,
  presetClipProblem,
  presetCreditWords,
  presetGenerateLabel,
  presetPriceLine,
  presetQuoteBody,
  presetShownPrice,
  presetStartBody,
  presetStartPrice,
  isPresetSlug,
  readPresetList,
  readPresetQuote,
  readPresetStartResponse,
  readPresetSummary,
} from '../../ugc-mobile/lib/preset-policy/preset-policy';
import { remixInputSlotAction } from '../../ugc-mobile/lib/remix-input-slots/remix-input-slots';

const endpoints = mobileApiContract.endpoints;

describe('one-tap templates: the shared rules both clients read', () => {
  it('reads the contract\'s list and template answers whole', () => {
    const presets = readPresetList(endpoints.listPresets.response);
    expect(presets.map((preset) => preset.slug)).toEqual(['cosplay-transition', 'dance-swap']);
    expect(presets[0]).toMatchObject({
      version: 3,
      outputKind: 'video',
      aspectRatio: '9:16',
      price: { credits: 168, followsLength: false, sampleSeconds: null },
      staged: false,
    });
    expect(presets[0].boxes.map((box) => [box.key, box.kind, box.minSeconds, box.maxSeconds]))
      .toEqual([['photo', 'image', null, null], ['clip', 'video', 4, 30]]);
    expect(presets[0].demo.before).toHaveLength(2);
    expect(presets[0].demo.after?.posterUrl).toMatch(/after-poster\.jpg$/);
    expect(readPresetList(endpoints.listPresets.responseVariants.none)).toEqual([]);
    expect(readPresetSummary(endpoints.getPreset.responseVariants.stagedForTester.preset)?.staged).toBe(true);
  });

  it('leaves out what does not hold together: a bad address, no boxes, no name', () => {
    const preset = endpoints.getPreset.response.preset;
    expect(readPresetSummary({ ...preset, slug: 'Bad Slug' })).toBeNull();
    expect(readPresetSummary({ ...preset, boxes: [] })).toBeNull();
    expect(readPresetSummary({ ...preset, boxes: [{ key: 'photo', kind: 'pdf', label: 'x' }] })).toBeNull();
    expect(readPresetSummary({ ...preset, name: '  ' })).toBeNull();
    expect(readPresetSummary({ ...preset, price: { credits: -1 } })?.price).toBeNull();
    expect(readPresetList({ presets: [preset, { slug: 'x' }] })).toHaveLength(1);
  });

  it('says the price as the creators say a price, and what a sample clip costs where length decides it', () => {
    expect(presetCreditWords(1)).toBe('1 credit');
    expect(presetPriceLine({ credits: 168, followsLength: false, sampleSeconds: null })).toBe('168 credits');
    expect(presetPriceLine({ credits: 230, followsLength: true, sampleSeconds: 10 }))
      .toBe('About 230 credits for a 10-second clip');
    expect(presetPriceLine(null)).toBeNull();
    expect(presetShownPrice({ credits: 230, followsLength: true, sampleSeconds: 10 }, 276)).toBe('276 credits');
    expect(presetGenerateLabel(168)).toBe('Generate · 168 credits');
    expect(presetGenerateLabel(null)).toBe('Generate');
  });

  it('starts at a known price only: the flat one, or the quote of the person\'s own clip', () => {
    const flat = { credits: 168, followsLength: false, sampleSeconds: null };
    const byLength = { credits: 230, followsLength: true, sampleSeconds: 10 };
    expect(presetStartPrice(flat, null)).toBe(168);
    expect(presetStartPrice(byLength, null)).toBeNull();
    expect(presetStartPrice(byLength, 276)).toBe(276);
    expect(presetStartPrice(null, null)).toBeNull();
  });

  it('holds a clip to its box\'s bounds, in words, and never a picture', () => {
    const clip = { kind: 'video' as const, minSeconds: 4, maxSeconds: 30 };
    expect(presetClipProblem(clip, 12)).toBeNull();
    expect(presetClipProblem(clip, 31)).toBe('Use a clip of 30 seconds or less.');
    expect(presetClipProblem(clip, 3.2)).toBe('Use a clip of at least 4 seconds.');
    // A file measured a hair over its bound is the bound.
    expect(presetClipProblem(clip, 30.04)).toBeNull();
    expect(presetClipProblem({ kind: 'audio', minSeconds: null, maxSeconds: 15 }, 20)).toBe('Use a track of 15 seconds or less.');
    expect(presetClipProblem({ kind: 'image', minSeconds: null, maxSeconds: null }, 99)).toBeNull();
    expect(presetClipProblem(clip, null)).toBeNull();
  });

  it('waits for every required box, and calls each empty one as the remix boxes do', () => {
    const boxes = [{ key: 'photo', required: true }, { key: 'clip', required: true }, { key: 'music', required: false }];
    expect(presetBoxesReady(boxes, new Set(['photo']))).toBe(false);
    expect(presetBoxesReady(boxes, new Set(['photo', 'clip']))).toBe(true);
    expect(presetBoxAction({ kind: 'image' })).toBe(remixInputSlotAction({ kind: 'image', role: 'reference_image' }));
    expect(presetBoxAction({ kind: 'video' })).toBe('Add your video');
    expect(PRESET_CONSENT_LINE).toBe('Use a photo of yourself, or of someone who agreed.');
  });

  it('builds the two requests exactly as the contract pins them', () => {
    expect(presetQuoteBody(3, [{ box: 'clip', durationSeconds: 12.4 }])).toEqual(endpoints.quotePreset.request);
    const [photo, clip] = endpoints.startPresetRun.request.inputs;
    expect(presetStartBody(3, [
      { box: 'photo', url: photo.url, storagePath: photo.storagePath },
      { box: 'clip', url: clip.url, storagePath: clip.storagePath, durationSeconds: 12.4 },
    ], 168)).toEqual(endpoints.startPresetRun.request);
    expect(presetStartBody(3, [], null)).toEqual({ version: 3, inputs: [] });
  });

  it('reads a start\'s answer, queued or sent, and nothing that names a status route it does not know', () => {
    expect(readPresetStartResponse(endpoints.startPresetRun.response)).toEqual({
      predictionId: 'kie-task-1',
      generationId: '33333333-3333-4333-8333-333333333333',
      status: 'processing',
      queued: false,
      cost: 168,
      remainingCredits: 832,
      statusPath: '/api/generate-video',
      preset: { slug: 'cosplay-transition', version: 3 },
    });
    expect(readPresetStartResponse(endpoints.startPresetRun.responseVariants.queued)).toMatchObject({ status: 'waiting', queued: true });
    expect(readPresetStartResponse({ ...endpoints.startPresetRun.response, statusPath: 'https://evil.test/x' })).toBeNull();
    expect(readPresetStartResponse({ ...endpoints.startPresetRun.response, success: false })).toBeNull();
  });

  it('reads a quote, and has words for every refusal a preset route answers', () => {
    expect(readPresetQuote(endpoints.quotePreset.response)).toEqual({ version: 3, costCredits: 168 });
    expect(readPresetQuote({ version: 3, costCredits: 1.5 })).toBeNull();
    // Every refusal the start can answer has words, or is a price refusal the page answers by asking again.
    for (const error of Object.values(endpoints.startPresetRun.errors)) {
      const answered = PRESET_REFUSAL_WORDS[error.body.code] !== undefined || PRESET_PRICE_REFUSAL_CODES.has(error.body.code);
      expect(answered).toBe(true);
    }
    expect([PRESET_NOT_FOUND_CODE, PRESET_CHANGED_CODE, INVALID_PRESET_INPUTS_CODE].sort())
      .toEqual(Object.keys(PRESET_REFUSAL_WORDS).sort());
    expect([...PRESET_PRICE_REFUSAL_CODES].sort()).toEqual(['CATALOG_CHANGED', 'REFERENCE_DURATION_CHANGED', 'cost_changed']);
    expect(presetPriceChangedWords(299)).toBe('The price is now 299 credits. Generate again to go on.');
    expect(presetPriceChangedWords(null)).toBe('The price of this run changed. Getting the new price…');
  });

  it('takes a slug of words, never an id, which opens a canvas template at the same address', () => {
    expect(isPresetSlug('cosplay-transition')).toBe(true);
    expect(isPresetSlug('8a60820c-8d43-4e10-9260-a8331added9f')).toBe(false);
    expect(isPresetSlug('Not-A-Slug')).toBe(false);
    expect(isPresetSlug('ab')).toBe(false);
  });

  it('reads a start\'s answer by the creators\' rule: final only when the server refused before holding anything', () => {
    const errors = endpoints.startPresetRun.errors;
    // No answer, an unreadable success, an answer saying the start is under way, a fault with no refusal code.
    expect(presetStartOutcome(0, null)).toEqual({ kind: 'unconfirmed' });
    expect(presetStartOutcome(0, null, { sent: false })).toEqual({ kind: 'unsent' });
    expect(presetStartOutcome(200, '<html>')).toEqual({ kind: 'unconfirmed' });
    expect(presetStartOutcome(409, { code: 'submission_pending', error: 'Still sending.' })).toEqual({ kind: 'unconfirmed' });
    expect(presetStartOutcome(409, { code: 'GENERATION_START_IN_PROGRESS' })).toEqual({ kind: 'unconfirmed' });
    expect(presetStartOutcome(500, { code: 'GENERATION_START_FAILED', error: 'Failed to start generation.' })).toEqual({ kind: 'unconfirmed' });
    expect(presetStartOutcome(504, null)).toEqual({ kind: 'unconfirmed' });
    expect(presetStartOutcome(409, {})).toEqual({ kind: 'unconfirmed' });
    // Refused before anything was held.
    expect(presetStartOutcome(402, { code: 'insufficient_credits', error: 'Insufficient credits.' })).toEqual({ kind: 'short' });
    expect(presetStartOutcome(409, { code: 'cost_changed', error: 'The price of this run changed.' })).toEqual({ kind: 'price', credits: null, lengths: [] });
    expect(presetStartOutcome(errors.referenceDurationChanged.status, errors.referenceDurationChanged.body))
      .toEqual({ kind: 'price', credits: 299, lengths: [{ box: 'clip', durationSeconds: 13.1 }] });
    expect(presetStartOutcome(errors.changed.status, errors.changed.body)).toEqual({ kind: 'reload', message: PRESET_REFUSAL_WORDS.PRESET_CHANGED });
    expect(presetStartOutcome(errors.invalidInputs.status, errors.invalidInputs.body)).toEqual({
      kind: 'boxes',
      message: PRESET_REFUSAL_WORDS.INVALID_PRESET_INPUTS,
      problems: { clip: 'Use a clip of 30 seconds or less.' },
    });
    expect(presetStartOutcome(errors.notFound.status, errors.notFound.body)).toEqual({ kind: 'refused', message: 'This template is not available.' });
    expect(presetStartOutcome(422, { code: 'prompt_blocked', error: 'This photo cannot be used.' })).toEqual({ kind: 'refused', message: 'This photo cannot be used.' });
    expect(presetStartOutcome(409, { code: 'IDEMPOTENCY_KEY_CONFLICT', error: 'Key reused.' })).toEqual({ kind: 'refused', message: 'Key reused.' });
    expect(presetStartOutcome(429, { code: 'RATE_LIMITED', error: 'Slow down.' })).toEqual({ kind: 'refused', message: 'Slow down.' });
  });

  // #988's recheck: a Check again's refusal was read as the first attempt's end.
  it('keeps the start when a Check again is refused before the server looks its key up', () => {
    const errors = endpoints.startPresetRun.errors;
    const replay = { replay: true };
    // Words for the check, never a first start's (#992's second recheck).
    const unanswered = { kind: 'unconfirmed', message: PRESET_CHECK_UNANSWERED_WORDS };
    expect(presetStartOutcome(errors.changed.status, errors.changed.body, replay)).toEqual(unanswered);
    expect(presetStartOutcome(errors.notFound.status, errors.notFound.body, replay)).toEqual(unanswered);
    expect(presetStartOutcome(errors.invalidInputs.status, errors.invalidInputs.body, replay)).toEqual(unanswered);
    expect(presetStartOutcome(409, { code: 'IDEMPOTENCY_KEY_REUSED', error: 'This idempotency key was already used for a different generation request.' }, replay))
      .toEqual(unanswered);
    expect(presetStartOutcome(401, { code: 'UNAUTHORIZED', error: 'Unauthorized.' }, replay)).toEqual({ kind: 'unconfirmed', message: 'Sign in again, then check again.' });
    expect(presetStartOutcome(429, { code: 'RATE_LIMITED', error: 'Slow down.' }, replay))
      .toEqual({ kind: 'unconfirmed', message: 'Too many checks at once. Wait a minute, then check again.' });
    expect(presetStartOutcome(0, null, { sent: false, replay: true })).toEqual({ kind: 'unconfirmed' });
    // Refusals the start makes inside the key's lock still end it: no run holds the key.
    expect(presetStartOutcome(402, { code: 'insufficient_credits', error: 'Insufficient credits.' }, replay)).toEqual({ kind: 'short' });
    expect(presetStartOutcome(409, { code: 'cost_changed', error: 'The price changed.' }, replay)).toMatchObject({ kind: 'price' });
    expect(presetStartOutcome(422, { code: 'prompt_blocked', error: 'This photo cannot be used.' }, replay)).toEqual({ kind: 'refused', message: 'This photo cannot be used.' });
  });

  // Owner, 2026-11-02: a short balance is sold credits in Generate's place, before any upload.
  it('sells credits in Generate\'s place once the run\'s price is known and the known balance is short of it', () => {
    const base = { signedIn: true, held: false, busy: false, startPrice: 168, balance: 500 };
    expect(presetMainAction(base)).toBe('generate');
    expect(presetMainAction({ ...base, balance: 100 })).toBe('top-up');
    expect(presetMainAction({ ...base, balance: 168 })).toBe('generate');
    // As soon as the price is known, a flat one before any file (#988's third recheck); not while
    // the price or the balance is unknown, nor mid-run.
    expect(presetMainAction({ ...base, balance: 100 })).toBe('top-up');
    expect(presetMainAction({ ...base, balance: 100, startPrice: null })).toBe('generate');
    expect(presetMainAction({ ...base, balance: null })).toBe('generate');
    expect(presetMainAction({ ...base, balance: 100, busy: true })).toBe('generate');
    // A start that may have begun asks again first; a visitor signs in.
    expect(presetMainAction({ ...base, balance: 100, held: true })).toBe('check-again');
    expect(presetMainAction({ ...base, signedIn: false })).toBe('sign-in');
  });
});
