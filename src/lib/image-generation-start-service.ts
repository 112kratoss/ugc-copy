import type { SupabaseClient } from '@supabase/supabase-js';

import { enforceBackendRateLimit, MEDIA_GENERATION_RATE_LIMIT } from '@/lib/backend-rate-limit';
import { quotePublishedGenerationModel } from '@/lib/generation-model-catalog-store';
import { startImageGeneration } from '@/lib/generation-services';
import {
  getGenerationStartIdempotencyKey,
  getGenerationStartLockOwner,
  hashGenerationStartRequest,
  withGenerationStartIdempotency,
} from '@/lib/generation-start-idempotency';
import type { ImageElementDescriptor } from '@/lib/image-elements';
import type {
  ImageModelId,
  ImageOutputFormat,
  ImageQualityMode,
  ImageResolution,
} from '@/lib/models';
import { readSourcePostId, resolveSourceGenerationId } from '@/lib/source-generation';

export type ImageGenerationStartRouteClient = SupabaseClient;

export type ImageGenerationStartRoutePayload = {
  success: true;
  predictionId: string;
  generationId: string | null;
  status: 'processing';
  remainingCredits: number;
  cost: number;
  idempotentReplay?: true;
};

type StartImageGenerationForRouteInput = {
  request: Request;
  body: Record<string, unknown>;
  userId: string;
  /** The caller is a guest identity (`isGuestUser`): it is credited with no remix of anyone else's post. */
  callerIsGuest: boolean;
  supabase: ImageGenerationStartRouteClient;
  adminSupabase: ImageGenerationStartRouteClient;
  persistInputMedia?: boolean;
};

function readString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function readOptionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function readArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

function readObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export async function startImageGenerationForRoute({
  request,
  body,
  userId,
  callerIsGuest,
  supabase,
  adminSupabase,
  persistInputMedia = true,
}: StartImageGenerationForRouteInput): Promise<ImageGenerationStartRoutePayload> {
  const selectedModel = readString(body.model, 'nano-banana-2');
  const requestedSettings = readObject(body.settings);
  const imageUrls = readArray<string>(body.imageUrls);
  const elements = readArray<ImageElementDescriptor>(body.elements);
  const quote = await quotePublishedGenerationModel({
    kind: 'image',
    modelId: selectedModel,
    settings: {
      aspectRatio: requestedSettings.aspectRatio ?? body.aspectRatio,
      resolution: requestedSettings.resolution ?? body.resolution ?? '1K',
      qualityMode: requestedSettings.qualityMode ?? body.qualityMode ?? 'standard',
      outputFormat: requestedSettings.outputFormat ?? body.outputFormat ?? 'jpg',
      googleSearch: requestedSettings.googleSearch ?? body.googleSearch ?? false,
    },
    inputCounts: {
      images: Math.max(imageUrls.length, elements.length),
      videos: 0,
      audios: 0,
    },
    catalogRevision: readOptionalString(body.catalogRevision),
  }, { platform: request.headers.get('x-magicbooklet-client') === 'mobile' ? 'mobile' : 'web' });

  // The post the start says it came from: the key to a creation shared by link, for the remix's
  // credit here and for the creator's files the run reads (`GenerationMediaSourceOptions`).
  const sourcePostId = readSourcePostId(body.sourcePostId);
  const sourceGenerationId = await resolveSourceGenerationId(
    adminSupabase,
    userId,
    readOptionalString(body.sourceGenerationId),
    { callerIsGuest, sourcePostId },
  );

  await enforceBackendRateLimit(adminSupabase, {
    ...MEDIA_GENERATION_RATE_LIMIT,
    key: userId,
  });

  const normalizedSettings = quote.normalizedSettings;
  const idempotencyKey = getGenerationStartIdempotencyKey(request, body);
  const result = await withGenerationStartIdempotency({
    client: adminSupabase,
    userId,
    idempotencyKey,
    requestHash: hashGenerationStartRequest(body),
    owner: getGenerationStartLockOwner(request),
    start: (clientRequestKeyHash) => startImageGeneration({
      supabase,
      creditSupabase: adminSupabase,
      userId,
      clientRequestKeyHash,
      model: selectedModel as ImageModelId,
      prompt: readString(body.prompt, ''),
      imageUrls,
      elements,
      aspectRatio: String(normalizedSettings.aspectRatio),
      resolution: normalizedSettings.resolution as ImageResolution,
      qualityMode: normalizedSettings.qualityMode as ImageQualityMode | undefined,
      outputFormat: normalizedSettings.outputFormat as ImageOutputFormat,
      googleSearch: Boolean(normalizedSettings.googleSearch),
      persistInputMedia,
      quotedCostCredits: quote.costCredits,
      catalogRevision: quote.catalogRevision,
      sourceGenerationId,
      sourcePostId,
    }),
  });

  return {
    success: true,
    predictionId: result.predictionId,
    generationId: result.generationId ?? null,
    status: 'processing',
    remainingCredits: result.remainingCredits,
    cost: result.cost,
    ...(result.idempotentReplay ? { idempotentReplay: true } : {}),
  };
}
