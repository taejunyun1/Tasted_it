import { z } from "zod";

import { INTERNAL_OPS_TOKEN_HEADER } from "./intake-naver-verification.server";
import { rsiTokensMatch } from "./rsi-self-check.server";
import { searchGooglePlacesByText, resolveGooglePlacePhotoUri, GooglePlacesError } from "../places/google-places.server";

// Internal coverage probe for the licensed Google Places visual lane.
// DB-free by design: callers compose queries (name + address) offline and the
// probe answers whether Google has the venue and how many photos exist.
// Cost control: max 5 queries per call, each query is one Text Search Pro
// billable event plus at most one Place Details Photos event.

export const GOOGLE_PLACES_PROBE_PATH = "/internal/google-places-probe";
export const GOOGLE_PLACES_PROBE_MAX_QUERIES = 5;

const payloadSchema = z.object({
  queries: z.array(z.string().trim().min(2).max(200)).min(1).max(GOOGLE_PLACES_PROBE_MAX_QUERIES),
  resolvePhoto: z.boolean().default(false),
}).strict();

type GooglePlacesProbeEnv = Pick<Env, "DB"> & {
  GOOGLE_PLACES_API_KEY?: string;
  INTERNAL_OPS_TOKEN?: string;
};

async function parsePayload(request: Request) {
  try {
    const body = await request.json();
    const parsed = payloadSchema.safeParse(body);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function handleGooglePlacesProbeRequest(request: Request, env: GooglePlacesProbeEnv) {
  const url = new URL(request.url);
  if (url.pathname !== GOOGLE_PLACES_PROBE_PATH) return null;
  const expected = env.INTERNAL_OPS_TOKEN?.trim() ?? "";
  const provided = request.headers.get(INTERNAL_OPS_TOKEN_HEADER) ?? "";
  if (request.method !== "POST" || !rsiTokensMatch(provided, expected)) return new Response(null, { status: 404 });

  const apiKey = env.GOOGLE_PLACES_API_KEY?.trim() ?? "";
  if (!apiKey) {
    return Response.json({ error: { code: "GOOGLE_PLACES_API_KEY_REQUIRED", message: "Google Places API 키가 설정되어 있지 않습니다." } }, { status: 503 });
  }
  const parsed = await parsePayload(request);
  if (!parsed) {
    return Response.json({ error: { code: "INVALID_REQUEST", message: "queries는 1-5개의 검색어 배열이어야 합니다." } }, { status: 400 });
  }

  const results = [];
  for (const query of parsed.queries) {
    try {
      const candidates = await searchGooglePlacesByText(query, { apiKey });
      const top = candidates[0] ?? null;
      let resolvedPhotoUri: string | null = null;
      if (parsed.resolvePhoto && top?.photos[0]) {
        try {
          resolvedPhotoUri = (await resolveGooglePlacePhotoUri(top.photos[0].name, { apiKey })).photoUri;
        } catch {
          resolvedPhotoUri = null;
        }
      }
      results.push({
        query,
        outcome: "OK" as const,
        candidateCount: candidates.length,
        candidates: candidates.slice(0, 3).map((candidate) => ({
          id: candidate.id,
          displayName: candidate.displayName,
          formattedAddress: candidate.formattedAddress,
          latitude: candidate.latitude,
          longitude: candidate.longitude,
          googleMapsUri: candidate.googleMapsUri,
          photoCount: candidate.photos.length,
          firstPhotoAuthorAttributions: candidate.photos[0]?.authorAttributions ?? [],
        })),
        resolvedPhotoUri,
      });
    } catch (error) {
      if (error instanceof GooglePlacesError) {
        results.push({ query, outcome: "PROVIDER_ERROR" as const, code: error.code, retryable: error.retryable, httpStatus: error.httpStatus });
      } else {
        results.push({ query, outcome: "PROVIDER_ERROR" as const, code: "UNKNOWN", retryable: false, httpStatus: null });
      }
    }
  }
  return Response.json({ results });
}
