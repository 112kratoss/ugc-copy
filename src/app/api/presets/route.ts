import { getPresetListRouteResponse } from '@/lib/generation-preset-route-adapter-service';

export async function GET(request: Request) {
  return getPresetListRouteResponse({ request });
}
