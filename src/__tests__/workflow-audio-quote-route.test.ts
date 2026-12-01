import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const allowed = {
    allowed: true,
    limit: 240,
    remaining: 239,
    retryAfterSeconds: 0,
    resetAt: '2026-12-01T06:30:00.000Z',
  };
  const rpc = vi.fn(async () => ({ data: allowed as Record<string, unknown>, error: null }));
  return { allowed, rpc, createServiceClient: vi.fn(() => ({ rpc })) };
});

vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => mocks.createServiceClient(),
}));

import { POST } from '@/app/api/workflow-canvases/audio-quote/route';
import { WORKFLOW_AUDIO_QUOTE_RATE_LIMIT } from '@/lib/backend-rate-limit';
import {
  VOICEOVER_MODELS,
  getSoundEffectCost,
  getVoiceoverCostForCharacters,
  getVoiceoverCostRange,
  type VoiceoverModelId,
} from '@/lib/models';
import { routeIdentityPolicy, routeIdentityPolicyForRequest } from '@/lib/route-identity-policy';

function quote(body: unknown, init: { raw?: string } = {}) {
  return POST(new NextRequest('http://localhost/api/workflow-canvases/audio-quote', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' },
    body: init.raw ?? JSON.stringify(body),
  }));
}

describe('POST /api/workflow-canvases/audio-quote', () => {
  beforeEach(() => {
    mocks.rpc.mockClear();
    mocks.rpc.mockImplementation(async () => ({ data: mocks.allowed, error: null }));
  });

  it('prices a voiceover and a sound effect by the tables their starts charge by', async () => {
    const voiceover = await quote({ kind: 'voiceover', modelId: 'text-to-dialogue-v3', characters: 2500 });
    expect(voiceover.status).toBe(200);
    expect(await voiceover.json()).toEqual({
      costCredits: getVoiceoverCostForCharacters('text-to-dialogue-v3', 2500),
      holdsFor: { minCharacters: getVoiceoverCostRange('text-to-dialogue-v3', 2500).minCharacters, maxCharacters: getVoiceoverCostRange('text-to-dialogue-v3', 2500).maxCharacters },
    });
    expect(voiceover.headers.get('Cache-Control')).toContain('no-store');

    const soundEffect = await quote({ kind: 'sound-effect', modelId: 'sound-effect-v2', durationSeconds: 9 });
    expect(soundEffect.status).toBe(200);
    expect(await soundEffect.json()).toEqual({ costCredits: getSoundEffectCost('sound-effect-v2', 9) });
  });

  it('counts every request on its own limit, per client network', async () => {
    await quote({ kind: 'sound-effect', modelId: 'sound-effect-v2', durationSeconds: 5 });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mocks.rpc.mock.calls[0])).toContain(WORKFLOW_AUDIO_QUOTE_RATE_LIMIT.scope);
  });

  it('refuses a request past its limit with the quote routes’ answer', async () => {
    mocks.rpc.mockImplementation(async () => ({
      data: { allowed: false, limit: 240, remaining: 0, retryAfterSeconds: 42, resetAt: '2026-12-01T06:40:00.000Z' },
      error: null,
    }));
    const response = await quote({ kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 10 });
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('42');
    expect(await response.json()).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('refuses what it cannot price, in words the canvas shows', async () => {
    for (const body of [
      { kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 0 },
      { kind: 'sound-effect', modelId: 'sound-effect-v2', durationSeconds: -1 },
      { kind: 'music', modelId: 'music-v1', durationSeconds: 10 },
      { kind: 'voiceover', modelId: 'not-a-voice-model', characters: 10 },
      // A sound effect model is not a voiceover model, nor the other way round.
      { kind: 'voiceover', modelId: 'sound-effect-v2', characters: 10 },
      { kind: 'sound-effect', modelId: 'text-to-speech-turbo-2-5', durationSeconds: 5 },
      // An inherited name is no model.
      { kind: 'voiceover', modelId: 'toString', characters: 10 },
    ]) {
      const response = await quote(body);
      expect(response.status, JSON.stringify(body)).toBe(422);
      const answer = await response.json();
      expect(answer.code).toBe('INVALID_AUDIO_QUOTE');
      expect(typeof answer.error).toBe('string');
    }
    const unreadable = await quote(null, { raw: '{not json' });
    expect(unreadable.status).toBe(422);
  });

  it('is admitted as the catalog quote is: a guest may price, and no identity is read', () => {
    // Listed by its own path, not reached through the canvas's `[id]`.
    expect(routeIdentityPolicy('/api/workflow-canvases/audio-quote')).toBe('guest');
    expect(routeIdentityPolicyForRequest('/api/workflow-canvases/audio-quote', 'POST')).toBe('guest');
    expect(routeIdentityPolicyForRequest('/api/generation-models/quote', 'POST')).toBe('guest');
  });

  it('answers a run of counts that every count in it costs, and none outside it', () => {
    for (const modelId of Object.keys(VOICEOVER_MODELS) as VoiceoverModelId[]) {
      for (let characters = 1; characters <= 3000; characters += 1) {
        const { costCredits, minCharacters, maxCharacters } = getVoiceoverCostRange(modelId, characters);
        expect(costCredits).toBe(getVoiceoverCostForCharacters(modelId, characters));
        expect(minCharacters <= characters && characters <= maxCharacters, `${modelId} ${characters}`).toBe(true);
        expect(getVoiceoverCostForCharacters(modelId, minCharacters)).toBe(costCredits);
        expect(getVoiceoverCostForCharacters(modelId, maxCharacters)).toBe(costCredits);
        expect(getVoiceoverCostForCharacters(modelId, minCharacters - 1), `${modelId} below ${characters}`).toBeLessThan(costCredits);
        expect(getVoiceoverCostForCharacters(modelId, maxCharacters + 1), `${modelId} above ${characters}`).toBeGreaterThan(costCredits);
      }
    }
  });
});
