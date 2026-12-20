import type { HomeCurationMode, HomeLocationSource, HomeMapView } from "../maps/home-curation-options";
import type { HomeCurationPage } from "./home-curation";
import { encodeHomeRecommendationHistory, readHomeRecommendationHistory } from "./home-curation-history.client";

type RecommendationFetcherState = "idle" | "loading" | "submitting";

export function buildRecommendationUrl(
  mode: HomeCurationMode,
  bbox: [number, number, number, number],
  locationSource: HomeLocationSource,
  requestToken: string,
  storage: Storage = sessionStorage,
) {
  const params = new URLSearchParams({
    mode,
    bbox: bbox.join(","),
    locationSource,
    requestToken,
    history: encodeHomeRecommendationHistory(readHomeRecommendationHistory(storage)),
  });
  return `/resources/home-recommendations?${params}`;
}

export function createHomeRecommendationRequestToken(sequence: number) {
  return `hr-${sequence.toString(36)}-${crypto.randomUUID()}`;
}

export function beginHomeRecommendationRequest(
  state: RecommendationFetcherState,
  requestKey: string,
): { pendingRequestKey: string; startedRequestKey: string | null } {
  return {
    pendingRequestKey: requestKey,
    startedRequestKey: state === "idle" ? null : requestKey,
  };
}

type NullableStringRef = { current: string | null };

export function clearHomeRecommendationRequestLifecycle(input: {
  pendingRequestKeyRef: NullableStringRef;
  pendingRequestRouteKeyRef: NullableStringRef;
  startedRequestKeyRef: NullableStringRef;
}) {
  input.pendingRequestKeyRef.current = null;
  input.pendingRequestRouteKeyRef.current = null;
  input.startedRequestKeyRef.current = null;
}

export function getHomeRecommendationRouteKey(input: {
  view: HomeMapView;
  mode: HomeCurationMode;
  bbox: [number, number, number, number];
  locationSource: HomeLocationSource;
}) {
  return [
    input.view,
    input.mode,
    input.bbox.map((value) => value.toFixed(5)).join(","),
    input.locationSource,
  ].join("|");
}

export function isCurrentHomeRecommendationResponse(
  state: RecommendationFetcherState,
  response: unknown,
  requestKey: string | null,
  startedRequestKey: string | null,
  requestRouteKey: string | null,
  currentRouteKey: string,
): response is { ok: unknown; requestToken: string } {
  return state === "idle"
    && Boolean(requestKey)
    && startedRequestKey === requestKey
    && Boolean(requestRouteKey)
    && requestRouteKey === currentRouteKey
    && typeof response === "object"
    && response !== null
    && "ok" in response
    && "requestToken" in response
    && response.requestToken === requestKey;
}

export function getRecordableHomeRecommendation(
  state: RecommendationFetcherState,
  response: unknown,
  requestKey: string | null,
  startedRequestKey: string | null,
  lastRecordedRequestKey: string | null,
  requestRouteKey: string | null,
  currentRouteKey: string,
): { requestKey: string; page: HomeCurationPage } | null {
  if (
    !isCurrentHomeRecommendationResponse(
      state,
      response,
      requestKey,
      startedRequestKey,
      requestRouteKey,
      currentRouteKey,
    )
    || !requestKey
    || lastRecordedRequestKey === requestKey
    || response.ok !== true
    || !("recommendations" in response)
    || typeof response.recommendations !== "object"
    || response.recommendations === null
  ) return null;

  const page = response.recommendations as Partial<HomeCurationPage>;
  if (
    page.algorithmVersion !== "home-curation-v2"
    || (page.status !== "READY" && page.status !== "EMPTY")
    || !Array.isArray(page.places)
  ) return null;

  return { requestKey, page: page as HomeCurationPage };
}
