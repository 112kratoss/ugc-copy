import { postPresetQuoteRouteResponse } from '@/lib/generation-preset-route-adapter-service';

type RouteContext = {
  params: Promise<{ slug: string }>;
};

export async function POST(request: Request, context: RouteContext) {
  const { slug } = await context.params;
  return postPresetQuoteRouteResponse({ request, slug });
}
