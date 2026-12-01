import type { NextRequest } from 'next/server';

import { postWorkflowRunApprovalRouteResponse } from '@/lib/workflow-run-route-adapter-service';

// A run advances in this request's after(), and a canvas utility step cuts its clip there
// (workflow-utility-steps.ts counts on the whole 300 s).
export const maxDuration = 300;

interface RouteParams {
  params: Promise<{ id: string; runId: string; stepId: string }>;
}

export async function POST(request: NextRequest, context: RouteParams) {
  return postWorkflowRunApprovalRouteResponse({ request, context });
}
