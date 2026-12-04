import { NextRequest } from 'next/server';

import { postShowcasePublishRouteResponse } from '@/lib/showcase-publish-route-adapter-service';

// Publishing copies the creation's picture or clip for its post. The budget was
// raised when it also read a clip's frames for the content check (#983), which
// it no longer does (post-content-moderation), and is kept.
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  return postShowcasePublishRouteResponse({ request });
}
