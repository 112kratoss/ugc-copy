import { describe, expect, it } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import {
  presetBoxAction,
  presetQuoteBody,
  presetStartBody,
  readPresetList,
  readPresetQuote,
  readPresetStartResponse,
  readPresetSummary,
  type PresetSummary,
} from '../lib/preset-policy/preset-policy';
import {
  emptyPresetBoxes,
  presetGenerateState,
  presetPickedFileProblem,
  presetQuoteLengths,
  presetStartRefusal,
  presetStatusMethod,
  withPresetPick,
  type PresetPickedFile,
} from '../lib/preset-run-view-model';

const endpoints = mobileApiContract.endpoints;
const flat = readPresetSummary(endpoints.getPreset.response.preset) as PresetSummary;
const byLength = readPresetSummary(endpoints.getPreset.responseVariants.priceFollowsLength.preset) as PresetSummary;
const [photoBox, clipBox] = flat.boxes;

const photo: PresetPickedFile = { uri: 'file:///me.jpg', kind: 'image', mimeType: 'image/jpeg', fileName: 'me.jpg', sizeBytes: 1000, durationSeconds: null };
const clip = (durationSeconds: number | null): PresetPickedFile => ({
  uri: 'file:///clip.mp4', kind: 'video', mimeType: 'video/mp4', fileName: 'clip.mp4', sizeBytes: 5000, durationSeconds,
});

describe('a one-tap template in the app', () => {
  it('reads the contract\'s answers as the web does', () => {
    expect(readPresetList(endpoints.listPresets.response).map((preset) => preset.slug)).toEqual(['cosplay-transition', 'dance-swap']);
    expect(flat).toMatchObject({ version: 3, price: { credits: 168, followsLength: false } });
    expect(readPresetQuote(endpoints.quotePreset.response)).toEqual({ version: 3, costCredits: 168 });
    expect(readPresetStartResponse(endpoints.startPresetRun.responseVariants.queued)).toMatchObject({ status: 'waiting', queued: true, statusPath: '/api/generate-video' });
    expect(presetQuoteBody(3, [{ box: 'clip', durationSeconds: 12.4 }])).toEqual(endpoints.quotePreset.request);
    const [photoInput, clipInput] = endpoints.startPresetRun.request.inputs;
    expect(presetStartBody(3, [
      { box: 'photo', url: photoInput.url, storagePath: photoInput.storagePath },
      { box: 'clip', url: clipInput.url, storagePath: clipInput.storagePath, durationSeconds: 12.4 },
    ], 168)).toEqual(endpoints.startPresetRun.request);
  });

  it('calls each empty box in the remix boxes\' words, and holds a picked file to its box', () => {
    expect(presetBoxAction(photoBox)).toBe('Add your image');
    expect(presetBoxAction(clipBox)).toBe('Add your video');
    expect(presetPickedFileProblem(photoBox, clip(10))).toBe('Choose a picture here.');
    expect(presetPickedFileProblem(clipBox, photo)).toBe('Choose a video here.');
    expect(presetPickedFileProblem(clipBox, clip(2))).toBe('Use a clip of at least 4 seconds.');
    expect(presetPickedFileProblem(clipBox, clip(45))).toBe('Use a clip of 30 seconds or less.');
    expect(presetPickedFileProblem(clipBox, clip(null))).toBe('This clip\'s length could not be read. Try another clip.');
    expect(presetPickedFileProblem(clipBox, clip(12))).toBeNull();
  });

  it('starts a flat-priced template once both boxes hold a file that fits', () => {
    let boxes = emptyPresetBoxes(flat);
    expect(presetGenerateState(flat, boxes, null, { phase: 'idle' })).toMatchObject({ enabled: false, label: 'Generate · 168 credits', price: '168 credits', startPrice: 168 });
    boxes = withPresetPick(boxes, photoBox, photo);
    boxes = withPresetPick(boxes, clipBox, clip(2));
    expect(presetGenerateState(flat, boxes, null, { phase: 'idle' }).enabled).toBe(false);
    boxes = withPresetPick(boxes, clipBox, clip(12));
    expect(presetGenerateState(flat, boxes, null, { phase: 'idle' }).enabled).toBe(true);
    expect(presetGenerateState(flat, boxes, null, { phase: 'running', queued: false, cost: 168, generationId: null }).enabled).toBe(false);
    expect(presetQuoteLengths(flat, boxes)).toBeNull();
  });

  it('waits for a length-priced template\'s quote of the person\'s clip', () => {
    let boxes = withPresetPick(emptyPresetBoxes(byLength), byLength.boxes[0], photo);
    boxes = withPresetPick(boxes, byLength.boxes[1], clip(12));
    expect(presetQuoteLengths(byLength, boxes)).toEqual([{ box: 'clip', durationSeconds: 12 }]);
    expect(presetGenerateState(byLength, boxes, null, { phase: 'idle' })).toMatchObject({
      enabled: false,
      label: 'Generate',
      price: 'About 230 credits for a 10-second clip',
    });
    expect(presetGenerateState(byLength, boxes, 276, { phase: 'idle' })).toMatchObject({ enabled: true, label: 'Generate · 276 credits', price: '276 credits' });
  });

  it('follows a run on the creators\' status route the start names, and on no other', () => {
    expect(presetStatusMethod('/api/generate-video')).toBe('getVideoGeneration');
    expect(presetStatusMethod('/api/generate-image')).toBe('getImageGeneration');
    expect(presetStatusMethod('/api/generate')).toBe('getMotionGeneration');
    expect(presetStatusMethod('/api/elsewhere')).toBeNull();
  });

  it('turns each refusal of the start into what the screen does', () => {
    expect(presetStartRefusal(409, endpoints.startPresetRun.errors.changed.body)).toMatchObject({ reload: true, topUp: false, unconfirmed: false });
    expect(presetStartRefusal(422, endpoints.startPresetRun.errors.invalidInputs.body)).toMatchObject({
      boxProblems: { clip: 'Use a clip of 30 seconds or less.' },
      reload: false,
    });
    expect(presetStartRefusal(402, { code: 'insufficient_credits', error: 'Insufficient credits.' })).toMatchObject({ topUp: true });
    expect(presetStartRefusal(409, { code: 'REFERENCE_DURATION_CHANGED', error: 'longer', costCredits: 299 })).toMatchObject({
      quotedCredits: 299,
      message: 'Your clip runs longer than it first read: the price is now 299 credits. Generate again to go on.',
    });
    expect(presetStartRefusal(502, null)).toMatchObject({ unconfirmed: true });
    expect(presetStartRefusal(500, { code: 'GENERATION_START_FAILED', error: 'Failed to start generation.' })).toMatchObject({
      unconfirmed: false,
      message: 'Failed to start generation.',
    });
  });
});
