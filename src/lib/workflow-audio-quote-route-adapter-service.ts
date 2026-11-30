import 'server-only';

import { NextResponse } from 'next/server';

import { createPrivateNoStoreApiResponseHeaders } from '@/lib/api-cache';
import { logBackendRouteError } from '@/lib/backend-logger';
import { WORKFLOW_AUDIO_QUOTE_RATE_LIMIT } from '@/lib/backend-rate-limit';
import { getClientNetworkKey } from '@/lib/client-network-key';
import { createQuoteErrorResponse } from '@/lib/generation-model-quote-route-shared';
import { refuseQuoteOverLimit } from '@/lib/generation-model-quote-service';
import { soundEffectStartCost } from '@/lib/audio-generation-billing';
import {
  SOUND_EFFECT_MODELS,
  VOICEOVER_MODELS,
  getVoiceoverCostRange,
  type SoundEffectModelId,
  type VoiceoverModelId,
} from '@/lib/models';
import { createServiceClient } from '@/lib/server-helpers';
import {
  readWorkflowAudioQuoteRequest,
  type WorkflowAudioQuoteAnswer,
  type WorkflowAudioQuoteInput,
} from '@/lib/workflow-audio-step-quote';

/**
 * `POST /api/workflow-canvases/audio-quote`: a Voiceover or Sound Effects step's price before it
 * runs, by the billing its start charges by (audio-generation-billing.ts). Like the catalog
 * quote it reads no identity: it is counted per client network, and the step's start still
 * charges its own price for what it is sent. A voiceover's answer also says the run of character
 * counts its price holds for (`holdsFor`), so the canvas asks again only once a text leaves it.
 */

type WorkflowAudioQuoteRouteDependencies = {
  createServiceClient?: typeof createServiceClient;
  refuseQuoteOverLimit?: typeof refuseQuoteOverLimit;
  logError?: typeof logBackendRouteError;
};

/** The credits an audio step's start would charge, or null for a model its tables do not hold. */
export function priceWorkflowAudioQuote(input: WorkflowAudioQuoteInput): WorkflowAudioQuoteAnswer | null {
  if (input.kind === 'voiceover') {
    if (!Object.hasOwn(VOICEOVER_MODELS, input.modelId)) return null;
    const { costCredits, minCharacters, maxCharacters } = getVoiceoverCostRange(input.modelId as VoiceoverModelId, input.characters);
    return { costCredits, holdsFor: { minCharacters, maxCharacters } };
  }
  if (!Object.hasOwn(SOUND_EFFECT_MODELS, input.modelId)) return null;
  return { costCredits: soundEffectStartCost(input.modelId as SoundEffectModelId, input.durationSeconds) };
}

function invalidAudioQuoteResponse(request: Request, error: string) {
  return NextResponse.json(
    { code: 'INVALID_AUDIO_QUOTE', error, fieldErrors: {} },
    { status: 422, headers: createPrivateNoStoreApiResponseHeaders(request) },
  );
}

export async function postWorkflowAudioQuoteRouteResponse({
  dependencies,
  request,
}: {
  dependencies?: WorkflowAudioQuoteRouteDependencies;
  request: Request;
}) {
  const refuseOverLimit = dependencies?.refuseQuoteOverLimit ?? refuseQuoteOverLimit;
  const serviceClient = dependencies?.createServiceClient ?? createServiceClient;
  const logError = dependencies?.logError ?? logBackendRouteError;

  try {
    // Counted before its body is read (the catalog quote reads first), so a malformed request
    // spends a count as well.
    const overLimit = await refuseOverLimit(serviceClient(), WORKFLOW_AUDIO_QUOTE_RATE_LIMIT, getClientNetworkKey(request.headers));
    if (overLimit) return createQuoteErrorResponse(request, overLimit);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return invalidAudioQuoteResponse(request, 'The quote request could not be read.');
    }
    const read = readWorkflowAudioQuoteRequest(body);
    if (!read.ok) return invalidAudioQuoteResponse(request, read.error);

    const answer = priceWorkflowAudioQuote(read.input);
    if (answer === null) return invalidAudioQuoteResponse(request, 'This audio model is not available.');

    return NextResponse.json(answer, { headers: createPrivateNoStoreApiResponseHeaders(request) });
  } catch (error) {
    logError('Workflow audio quote failed:', error);
    return invalidAudioQuoteResponse(request, 'The quote request could not be processed.');
  }
}
