import type { NextRequest } from 'next/server';

import { postWorkflowRunApprovalRouteResponse } from '@/lib/workflow-run-route-adapter-service';

export const maxDuration = 300; // A run advances in after(), cutting utility steps (workflow-utility-steps.ts).

export async function POST(request: NextRequest, context: { params: Promise<{ id: string; runId: string; stepId: string }> }) {
  return postWorkflowRunApprovalRouteResponse({ request, context });
}
