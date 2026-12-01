import type { NextRequest } from 'next/server';

import { postWorkflowRunRouteResponse } from '@/lib/workflow-run-route-adapter-service';

export const maxDuration = 300; // A run advances in after(), cutting utility steps (workflow-utility-steps.ts).

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return postWorkflowRunRouteResponse({ request, canvasId: id });
}
