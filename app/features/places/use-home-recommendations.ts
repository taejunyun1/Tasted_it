import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";

import type { loader as homeRecommendationLoader } from "../../routes/home-recommendations-resource";
import type { HomeCurationMode, HomeLocationSource, HomeMapView } from "../maps/home-curation-options";
import {
  beginHomeRecommendationRequest,
  buildRecommendationUrl,
  clearHomeRecommendationRequestLifecycle,
  createHomeRecommendationRequestToken,
  getHomeRecommendationRouteKey,
  getRecordableHomeRecommendation,
  isCurrentHomeRecommendationResponse,
} from "./home-recommendation-lifecycle";
import type { HomeCurationPage } from "./home-curation";
import { recordHomeRecommendation } from "./home-curation-history.client";

type Bbox = [number, number, number, number];

type Args = {
  loaderCuration: HomeCurationPage | null;
  loaderView: HomeMapView;
  viewerKey: string;
  onViewerChange: () => void;
  route: {
    view: HomeMapView;
    mode: HomeCurationMode;
    bbox: Bbox;
    locationSource: HomeLocationSource;
  };
};

export function useHomeRecommendations({ loaderCuration, loaderView, viewerKey, onViewerChange, route }: Args) {
  const recommendationFetcher = useFetcher<typeof homeRecommendationLoader>();
  const [curation, setCuration] = useState(loaderCuration);
  const [pendingBounds, setPendingBounds] = useState<Bbox | null>(null);
  const requestSequenceRef = useRef(0);
  const pendingRequestKeyRef = useRef<string | null>(null);
  const pendingRequestRouteKeyRef = useRef<string | null>(null);
  const startedRequestKeyRef = useRef<string | null>(null);
  const lastRecordedRequestKeyRef = useRef<string | null>(null);
  const lastRecordedLoaderCurationRef = useRef<HomeCurationPage | null>(null);
  const currentRecommendationRouteKey = getHomeRecommendationRouteKey(route);
  const recommendationResponseIsCurrent = isCurrentHomeRecommendationResponse(
    recommendationFetcher.state,
    recommendationFetcher.data,
    pendingRequestKeyRef.current,
    startedRequestKeyRef.current,
    pendingRequestRouteKeyRef.current,
    currentRecommendationRouteKey,
  );
  const recommendationError = recommendationResponseIsCurrent
    && recommendationFetcher.data
    && !recommendationFetcher.data.ok
    ? recommendationFetcher.data.message
    : null;
  const viewerChanged = recommendationResponseIsCurrent && recommendationFetcher.data?.ok === true
    && recommendationFetcher.data.mapViewerKey !== viewerKey;

  useEffect(() => {
    if (viewerChanged) onViewerChange();
  }, [viewerChanged, onViewerChange]);

  useEffect(() => {
    if (!loaderCuration) return;
    setCuration(loaderCuration);
    if (lastRecordedLoaderCurationRef.current !== loaderCuration) {
      recordHomeRecommendation(sessionStorage, loaderCuration);
      lastRecordedLoaderCurationRef.current = loaderCuration;
    }
  }, [loaderCuration]);

  useEffect(() => {
    setPendingBounds(null);
    clearHomeRecommendationRequestLifecycle({
      pendingRequestKeyRef,
      pendingRequestRouteKeyRef,
      startedRequestKeyRef,
    });
  }, [loaderCuration, loaderView]);

  useEffect(() => {
    if (
      !pendingRequestRouteKeyRef.current
      || pendingRequestRouteKeyRef.current === currentRecommendationRouteKey
    ) return;

    clearHomeRecommendationRequestLifecycle({
      pendingRequestKeyRef,
      pendingRequestRouteKeyRef,
      startedRequestKeyRef,
    });
  }, [currentRecommendationRouteKey]);

  useEffect(() => {
    if (viewerChanged) return;
    if (recommendationFetcher.state !== "idle") {
      startedRequestKeyRef.current = pendingRequestKeyRef.current;
      return;
    }

    const completed = getRecordableHomeRecommendation(
      recommendationFetcher.state,
      recommendationFetcher.data,
      pendingRequestKeyRef.current,
      startedRequestKeyRef.current,
      lastRecordedRequestKeyRef.current,
      pendingRequestRouteKeyRef.current,
      currentRecommendationRouteKey,
    );
    if (!completed) return;

    setCuration(completed.page);
    setPendingBounds(null);
    recordHomeRecommendation(sessionStorage, completed.page);
    lastRecordedRequestKeyRef.current = completed.requestKey;
    clearHomeRecommendationRequestLifecycle({
      pendingRequestKeyRef,
      pendingRequestRouteKeyRef,
      startedRequestKeyRef,
    });
  }, [currentRecommendationRouteKey, recommendationFetcher.data, recommendationFetcher.state, viewerChanged]);

  function loadRecommendations(mode: HomeCurationMode, bbox: Bbox, source: HomeLocationSource) {
    const requestKey = createHomeRecommendationRequestToken(++requestSequenceRef.current);
    const requestUrl = buildRecommendationUrl(mode, bbox, source, requestKey);
    const lifecycle = beginHomeRecommendationRequest(recommendationFetcher.state, requestKey);
    pendingRequestKeyRef.current = lifecycle.pendingRequestKey;
    pendingRequestRouteKeyRef.current = getHomeRecommendationRouteKey({
      view: "curated",
      mode,
      bbox,
      locationSource: source,
    });
    startedRequestKeyRef.current = lifecycle.startedRequestKey;
    void recommendationFetcher.load(requestUrl);
  }

  function clearRecommendationLifecycle() {
    setPendingBounds(null);
    clearHomeRecommendationRequestLifecycle({
      pendingRequestKeyRef,
      pendingRequestRouteKeyRef,
      startedRequestKeyRef,
    });
  }

  return {
    curation,
    pendingBounds,
    setPendingBounds,
    loadRecommendations,
    clearRecommendationLifecycle,
    recommendationPending: recommendationFetcher.state !== "idle",
    recommendationError,
    viewerChanged,
  };
}
