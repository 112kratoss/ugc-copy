import { postGenerationRouteResponse } from '@/lib/generation-route-adapter-service';
import { startPresetRunForRoute } from '@/lib/generation-preset-run-route-service';

export const maxDuration = 300; // A queued start is served after it has answered (generation-submission-queue.ts).

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const postGenerationForRoute = (input: Parameters<typeof startPresetRunForRoute>[0]) => startPresetRunForRoute(input, slug);
  return postGenerationRouteResponse({ request, postGenerationForRoute, kieApiKey: process.env.KIE_AI_API_KEY });
}
