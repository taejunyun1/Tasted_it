import { z } from "zod";

// Google Places API (New) adapter — licensed photo/venue source.
// Industry-standard compliant path: photos are licensed for display in the
// customer application with mandatory author attribution. Photo resource
// names expire and must NOT be cached (Google Maps Platform ToS 3.2.3) —
// callers must resolve fresh references instead of persisting them.
// Docs: https://developers.google.com/maps/documentation/places/web-service

const GOOGLE_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText";
const GOOGLE_PLACES_TIMEOUT_MS = 4_000;
const GOOGLE_TEXT_SEARCH_MAX_RESULTS = 5;

// Field tiers (2026 pricing): photos/displayName/formattedAddress/location
// are Text Search Pro; nationalPhoneNumber/websiteUri/currentOpeningHours
// are Enterprise. Keep the mask minimal to control SKU cost.
const TEXT_SEARCH_FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.location",
  "places.photos",
  "places.googleMapsUri",
].join(",");

const authorAttributionSchema = z.object({
  displayName: z.string().optional(),
  uri: z.string().optional(),
  photoUri: z.string().optional(),
}).strict();

const photoSchema = z.object({
  name: z.string().min(1),
  widthPx: z.number().optional(),
  heightPx: z.number().optional(),
  authorAttributions: z.array(authorAttributionSchema).optional(),
}).strict();

const placeSchema = z.object({
  id: z.string().min(1),
  displayName: z.object({ text: z.string() }).loose(),
  formattedAddress: z.string().optional(),
  location: z.object({
    latitude: z.number().finite(),
    longitude: z.number().finite(),
  }).loose().optional(),
  photos: z.array(photoSchema).optional(),
  googleMapsUri: z.string().optional(),
}).strict();

const textSearchResponseSchema = z.object({
  places: z.array(placeSchema).optional(),
}).strict();

export type GooglePlacePhoto = {
  name: string;
  widthPx: number | null;
  heightPx: number | null;
  authorAttributions: { displayName: string; uri: string; photoUri: string }[];
};

export type GooglePlaceCandidate = {
  id: string;
  displayName: string;
  formattedAddress: string | null;
  latitude: number | null;
  longitude: number | null;
  googleMapsUri: string | null;
  photos: GooglePlacePhoto[];
};

export class GooglePlacesError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly httpStatus: number | null;

  constructor(code: string, message: string, options: { retryable?: boolean; httpStatus?: number | null } = {}) {
    super(message);
    this.name = "GooglePlacesError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.httpStatus = options.httpStatus ?? null;
  }
}

function timeoutSignal(ms: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
}

function classifyHttpError(status: number): GooglePlacesError {
  if (status === 401 || status === 403) {
    return new GooglePlacesError("GOOGLE_PLACES_AUTH_REJECTED", `Google Places API authentication rejected (HTTP ${status})`, { httpStatus: status });
  }
  if (status === 429) {
    return new GooglePlacesError("GOOGLE_PLACES_RATE_LIMITED", "Google Places API rate limited (HTTP 429)", { retryable: true, httpStatus: status });
  }
  if (status >= 500) {
    return new GooglePlacesError("GOOGLE_PLACES_UPSTREAM", `Google Places API upstream error (HTTP ${status})`, { retryable: true, httpStatus: status });
  }
  return new GooglePlacesError("GOOGLE_PLACES_HTTP_ERROR", `Google Places API HTTP ${status}`, { httpStatus: status });
}

export async function searchGooglePlacesByText(query: string, options: {
  apiKey: string;
  languageCode?: string;
  regionCode?: string;
  maxResultCount?: number;
  fetch?: typeof fetch;
}): Promise<GooglePlaceCandidate[]> {
  const runtimeFetch = options.fetch ?? fetch;
  const { signal, cancel } = timeoutSignal(GOOGLE_PLACES_TIMEOUT_MS);
  let response: Response;
  try {
    response = await runtimeFetch(GOOGLE_TEXT_SEARCH_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Goog-Api-Key": options.apiKey,
        "X-Goog-FieldMask": TEXT_SEARCH_FIELD_MASK,
      },
      body: JSON.stringify({
        textQuery: query,
        languageCode: options.languageCode ?? "ko",
        regionCode: options.regionCode ?? "KR",
        maxResultCount: Math.min(options.maxResultCount ?? GOOGLE_TEXT_SEARCH_MAX_RESULTS, 20),
      }),
      signal,
    });
  } catch (error) {
    cancel();
    throw new GooglePlacesError("GOOGLE_PLACES_NETWORK", `Google Places API network failure: ${(error as Error).message}`, { retryable: true });
  }
  cancel();
  if (!response.ok) {
    throw classifyHttpError(response.status);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new GooglePlacesError("GOOGLE_PLACES_PARSE", "Google Places API returned non-JSON body");
  }
  const parsed = textSearchResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new GooglePlacesError("GOOGLE_PLACES_SCHEMA", `Google Places API response schema mismatch: ${parsed.error.issues[0]?.message ?? "unknown"}`);
  }
  return (parsed.data.places ?? []).map((place) => ({
    id: place.id,
    displayName: place.displayName.text,
    formattedAddress: place.formattedAddress ?? null,
    latitude: place.location?.latitude ?? null,
    longitude: place.location?.longitude ?? null,
    googleMapsUri: place.googleMapsUri ?? null,
    photos: (place.photos ?? []).map((photo) => ({
      name: photo.name,
      widthPx: photo.widthPx ?? null,
      heightPx: photo.heightPx ?? null,
      authorAttributions: (photo.authorAttributions ?? []).map((attribution) => ({
        displayName: attribution.displayName ?? "",
        uri: attribution.uri ?? "",
        photoUri: attribution.photoUri ?? "",
      })),
    })),
  }));
}

const photoMediaResponseSchema = z.object({
  name: z.string().optional(),
  photoUri: z.string().min(1),
}).strict();

// Resolves a photo resource name to a displayable photoUri WITHOUT following
// the image redirect. The URI must be used for display promptly — photo
// names expire and neither the name nor the bytes may be cached or stored.
export async function resolveGooglePlacePhotoUri(photoName: string, options: {
  apiKey: string;
  maxWidthPx?: number;
  fetch?: typeof fetch;
}): Promise<{ photoUri: string }> {
  const runtimeFetch = options.fetch ?? fetch;
  const maxWidthPx = Math.min(Math.max(options.maxWidthPx ?? 800, 1), 4800);
  const url = `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=${maxWidthPx}&skipHttpRedirect=true`;
  const { signal, cancel } = timeoutSignal(GOOGLE_PLACES_TIMEOUT_MS);
  let response: Response;
  try {
    response = await runtimeFetch(url, {
      headers: { "X-Goog-Api-Key": options.apiKey },
      signal,
    });
  } catch (error) {
    cancel();
    throw new GooglePlacesError("GOOGLE_PLACES_NETWORK", `Google Places photo media network failure: ${(error as Error).message}`, { retryable: true });
  }
  cancel();
  if (!response.ok) {
    throw classifyHttpError(response.status);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new GooglePlacesError("GOOGLE_PLACES_PARSE", "Google Places photo media returned non-JSON body");
  }
  const parsed = photoMediaResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new GooglePlacesError("GOOGLE_PLACES_SCHEMA", "Google Places photo media schema mismatch");
  }
  return { photoUri: parsed.data.photoUri };
}
