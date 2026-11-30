import type { NextRequest } from 'next/server';

import { postWorkflowAudioQuoteRouteResponse } from '@/lib/workflow-audio-quote-route-adapter-service';

export async function POST(request: NextRequest) {
  return postWorkflowAudioQuoteRouteResponse({ request });
}
