import { getPresetRouteResponse } from '@/lib/generation-preset-route-adapter-service';

type RouteContext = {
  params: Promise<{ slug: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  const { slug } = await context.params;
  return getPresetRouteResponse({ request, slug });
}
