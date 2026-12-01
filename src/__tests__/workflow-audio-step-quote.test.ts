import { describe, expect, it, vi } from 'vitest';

import {
  SOUND_EFFECT_MODELS,
  VOICEOVER_MODELS,
  getSoundEffectCost,
  getVoiceoverCost,
  getVoiceoverCostForCharacters,
  type VoiceoverModelId,
} from '@/lib/models';
import { normalizeVoiceoverDialogueTurns } from '@/lib/voiceover-dialogue-turns';
import {
  WORKFLOW_AUDIO_QUOTE_PATH,
  WORKFLOW_DIALOGUE_VOICEOVER_MODEL,
  planWorkflowAudioStepPrice,
  readWorkflowAudioQuoteRequest,
  requestWorkflowAudioQuote,
  workflowAudioPriceHolding,
} from '@/lib/workflow-audio-step-quote';
import {
  createCanvasEdge,
  createWorkflowNode,
  normalizeNodeData,
  normalizeWorkflowGraph,
  resolveNodeInputs,
  type DialogueTurn,
  type WorkflowCanvasNode,
} from '@/lib/workflow-canvas';

/** An audio step with its settings, fed by a text node when `prompt` is given. */
function audioStep(type: 'voiceover-generate' | 'sound-effects-generate', data: Record<string, unknown>, prompt?: string) {
  const step = createWorkflowNode(type, { x: 400, y: 0 });
  step.data = normalizeNodeData(type, { ...step.data, ...data } as never);
  const nodes: WorkflowCanvasNode[] = [step];
  const edges = [];
  if (prompt !== undefined) {
    const text = createWorkflowNode('text-input', { x: 0, y: 0 });
    text.data = normalizeNodeData('text-input', { ...text.data, text: prompt } as never);
    nodes.push(text);
    edges.push(createCanvasEdge(text.id, 'text', step.id, 'prompt'));
  }
  const graph = normalizeWorkflowGraph({ nodes, edges });
  return { graph, step: graph.nodes.find((node) => node.id === step.id)! };
}

const turn = (text: string, voice: string): DialogueTurn => ({ id: `turn-${text}-${voice}`, text, voice });

describe('an audio step on the canvas is priced by what its start bills', () => {
  it('prices a voiceover by its connected prompt’s trimmed text, as the start counts it', () => {
    const text = '  A calm narrator says hello.  ';
    for (const model of ['text-to-speech-turbo-2-5', 'text-to-speech-multilingual-v2'] as const) {
      const { graph, step } = audioStep('voiceover-generate', { model }, text);
      const plan = planWorkflowAudioStepPrice(graph, step);
      expect(plan).toEqual({ kind: 'audio-quote', input: { kind: 'voiceover', modelId: model, characters: text.trim().length } });
      // What startVoiceoverGeneration charges for the runner's text (its connected prompt).
      const runnerText = resolveNodeInputs(graph, step.id).prompt ?? '';
      expect(getVoiceoverCostForCharacters(model, (plan as { input: { characters: number } }).input.characters))
        .toBe(getVoiceoverCost(model, { text: runnerText.trim(), dialogueTurns: [] }));
    }
  });

  it('prices a dialogue by the turns the runner sends, as the start counts them', () => {
    // The step's own data: a turn with no text is dropped, one with no voice is given
    // "Speaker N" (normalizeNodeData), and that is what the runner sends.
    const turns = [turn('  Hi there ', 'Rachel'), turn('No voice here', '  '), turn('   ', 'Adam'), turn('Bye.', ' Adam ')];
    const { graph, step } = audioStep('voiceover-generate', { model: WORKFLOW_DIALOGUE_VOICEOVER_MODEL, dialogueTurns: turns });
    const plan = planWorkflowAudioStepPrice(graph, step);
    expect(plan).toEqual({
      kind: 'audio-quote',
      input: { kind: 'voiceover', modelId: WORKFLOW_DIALOGUE_VOICEOVER_MODEL, characters: 'Hi there'.length + 'No voice here'.length + 'Bye.'.length },
    });
    const sent = (step.data as { dialogueTurns: DialogueTurn[] }).dialogueTurns;
    expect(getVoiceoverCostForCharacters(WORKFLOW_DIALOGUE_VOICEOVER_MODEL, (plan as { input: { characters: number } }).input.characters))
      .toBe(getVoiceoverCost(WORKFLOW_DIALOGUE_VOICEOVER_MODEL, { dialogueTurns: normalizeVoiceoverDialogueTurns(sent) }));
  });

  it('says what a step lacks before it can be priced, as the runner holds it', () => {
    expect(planWorkflowAudioStepPrice(...Object.values(audioStep('voiceover-generate', { model: 'text-to-speech-turbo-2-5' })) as [never, never]))
      .toEqual({ kind: 'unavailable', reason: 'Connect a prompt with text to price this step.' });
    expect(planWorkflowAudioStepPrice(...Object.values(audioStep('voiceover-generate', { model: 'text-to-speech-turbo-2-5' }, '   ')) as [never, never]))
      .toMatchObject({ kind: 'unavailable' });
    // A dialogue whose turns are all empty runs the step's default turns, and is priced by them.
    const emptied = audioStep('voiceover-generate', { model: WORKFLOW_DIALOGUE_VOICEOVER_MODEL, dialogueTurns: [turn('   ', 'Rachel')] });
    expect(planWorkflowAudioStepPrice(emptied.graph, emptied.step)).toMatchObject({ kind: 'audio-quote', input: { kind: 'voiceover' } });
    expect(planWorkflowAudioStepPrice(...Object.values(audioStep('sound-effects-generate', { duration: 4 })) as [never, never]))
      .toEqual({ kind: 'unavailable', reason: 'Connect a prompt with text to price this step.' });
    const image = createWorkflowNode('image-generate', { x: 0, y: 0 });
    expect(planWorkflowAudioStepPrice(normalizeWorkflowGraph({ nodes: [image], edges: [] }), image)).toBeNull();
  });

  it('prices a sound effect by its length', () => {
    const { graph, step } = audioStep('sound-effects-generate', { duration: 7 }, 'Thunder rolls');
    const plan = planWorkflowAudioStepPrice(graph, step);
    expect(plan).toEqual({ kind: 'audio-quote', input: { kind: 'sound-effect', modelId: 'sound-effect-v2', durationSeconds: 7 } });
    expect(getSoundEffectCost('sound-effect-v2', 7)).toBe(Math.ceil((7 * SOUND_EFFECT_MODELS['sound-effect-v2'].pricingPerMinute) / 60));
  });

  it('reads a dialogue by the same model id the server marks as one', () => {
    for (const [id, model] of Object.entries(VOICEOVER_MODELS)) {
      expect(model.supportsDialogue, id).toBe(id === WORKFLOW_DIALOGUE_VOICEOVER_MODEL);
    }
    for (const id of Object.keys(VOICEOVER_MODELS) as VoiceoverModelId[]) {
      expect(getVoiceoverCostForCharacters(id, 1234)).toBe(getVoiceoverCost(id, { text: 'x'.repeat(1234), dialogueTurns: [turn('y'.repeat(1234), 'Rachel')] }));
    }
  });
});

describe('the audio quote request', () => {
  it('reads a voiceover or a sound effect, and refuses anything else', () => {
    expect(readWorkflowAudioQuoteRequest({ kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 12 }))
      .toEqual({ ok: true, input: { kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 12 } });
    expect(readWorkflowAudioQuoteRequest({ kind: 'sound-effect', modelId: 'sound-effect-v2', durationSeconds: 2.5 }))
      .toEqual({ ok: true, input: { kind: 'sound-effect', modelId: 'sound-effect-v2', durationSeconds: 2.5 } });
    for (const body of [
      null,
      [],
      { kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 0 },
      { kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 1.5 },
      { kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 2_000_000 },
      { kind: 'sound-effect', modelId: 'sound-effect-v2', durationSeconds: 0 },
      { kind: 'sound-effect', modelId: 'sound-effect-v2', durationSeconds: Number.POSITIVE_INFINITY },
      { kind: 'music', modelId: 'music-v1', durationSeconds: 10 },
      { kind: 'voiceover', characters: 10 },
    ]) {
      expect(readWorkflowAudioQuoteRequest(body), JSON.stringify(body)).toMatchObject({ ok: false });
    }
  });

  it('posts the step to its route and answers its price, or the route’s reason', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ costCredits: 3 }), { status: 200 }));
    await expect(requestWorkflowAudioQuote({ kind: 'sound-effect', modelId: 'sound-effect-v2', durationSeconds: 5 }, 'token-1', undefined, fetcher))
      .resolves.toEqual({ costCredits: 3 });
    expect(fetcher).toHaveBeenCalledWith(WORKFLOW_AUDIO_QUOTE_PATH, expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer token-1' }),
      body: JSON.stringify({ kind: 'sound-effect', modelId: 'sound-effect-v2', durationSeconds: 5 }),
    }));

    // A voiceover's answer carries the run of counts its price holds for; a malformed one is dropped.
    const ranged = vi.fn(async () => new Response(JSON.stringify({ costCredits: 5, holdsFor: { minCharacters: 667, maxCharacters: 833 } }), { status: 200 }));
    await expect(requestWorkflowAudioQuote({ kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 740 }, null, undefined, ranged))
      .resolves.toEqual({ costCredits: 5, holdsFor: { minCharacters: 667, maxCharacters: 833 } });
    const badRange = vi.fn(async () => new Response(JSON.stringify({ costCredits: 5, holdsFor: { minCharacters: 900, maxCharacters: 1 } }), { status: 200 }));
    await expect(requestWorkflowAudioQuote({ kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 740 }, null, undefined, badRange))
      .resolves.toEqual({ costCredits: 5 });

    const refusing = vi.fn(async () => new Response(JSON.stringify({ code: 'RATE_LIMITED', error: 'Too many price checks. Try again shortly.' }), { status: 429 }));
    await expect(requestWorkflowAudioQuote({ kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 10 }, null, undefined, refusing))
      .rejects.toThrow('Too many price checks. Try again shortly.');
    // The platform's HTML 502 has no reason of its own.
    const failing = vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 }));
    await expect(requestWorkflowAudioQuote({ kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 10 }, null, undefined, failing))
      .rejects.toThrow('Could not calculate the cost of this step.');
  });
});

describe('a voiceover price already answered', () => {
  const answered = [
    { input: { kind: 'voiceover' as const, modelId: 'text-to-speech-turbo-2-5', characters: 740 }, answer: { costCredits: 5, holdsFor: { minCharacters: 667, maxCharacters: 833 } } },
    { input: { kind: 'sound-effect' as const, modelId: 'sound-effect-v2', durationSeconds: 5 }, answer: { costCredits: 2 } },
  ];

  it('prices a text of the same model whose count it holds for, and nothing else', () => {
    expect(workflowAudioPriceHolding({ kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 667 }, answered)).toBe(5);
    expect(workflowAudioPriceHolding({ kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 833 }, answered)).toBe(5);
    expect(workflowAudioPriceHolding({ kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 666 }, answered)).toBeNull();
    expect(workflowAudioPriceHolding({ kind: 'voiceover', modelId: 'text-to-speech-turbo-2-5', characters: 834 }, answered)).toBeNull();
    // Another model bills another rate.
    expect(workflowAudioPriceHolding({ kind: 'voiceover', modelId: 'text-to-speech-multilingual-v2', characters: 740 }, answered)).toBeNull();
    // A sound effect is asked for each length.
    expect(workflowAudioPriceHolding({ kind: 'sound-effect', modelId: 'sound-effect-v2', durationSeconds: 5 }, answered)).toBeNull();
  });
});
