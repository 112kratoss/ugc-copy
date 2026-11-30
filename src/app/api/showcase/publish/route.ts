import { NextRequest } from 'next/server';

import { postShowcasePublishRouteResponse } from '@/lib/showcase-publish-route-adapter-service';

// Publishing reads the post's frames for the content check (post-content-moderation).
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  return postShowcasePublishRouteResponse({ request });
}
