import { env } from "cloudflare:workers";
import { isbot } from "isbot";
import type { Route } from "./+types/place-views-resource";
import { createDb } from "../db/client.server";
import { isSameOriginMutation } from "../features/http/same-origin";
import { recordPlaceDetailView } from "../features/ratings/rating-badges.server";

function empty(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function action({ request, params }: Route.ActionArgs) {
  if (request.method !== "POST") return empty(405);
  if (!isSameOriginMutation(request)) return empty(403);
  if (isbot(request.headers.get("User-Agent"))) return empty(204);
  const recorded = await recordPlaceDetailView(createDb(env.DB), { placeId: params.placeId, now: new Date().toISOString() });
  return empty(recorded ? 204 : 404);
}
