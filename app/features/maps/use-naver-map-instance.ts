import { useEffect, useRef, useState } from "react";
import { detachMarkers, loadNaverMaps, toBoundsTuple } from "./naver-map-sdk";
import { LAUNCH_DEFAULT_CENTER } from "../regions/region-pack";
import { mapBoundsDeliveryTarget } from "./map-viewport-policy";

const MAP_UNAVAILABLE_MESSAGE = "지도를 불러오지 못했습니다. 목록에서 장소를 계속 확인해 주세요.";
const MAX_MAP_RETRIES = 2;

type Ref<T> = { current: T };

/** Owns the NAVER map instance lifecycle: SDK load, creation, bounds/zoom
 * listeners, auth-fail detection, retry, and teardown. */
export function useNaverMapInstance({ clientId, initialBounds, deferBoundsRef, boundsRef, pendingBoundsRef, zoomRef, viewportDirtyRef, suppressBoundsUntilRef, markersRef }: {
  clientId: string;
  initialBounds?: [number, number, number, number];
  deferBoundsRef: Ref<boolean>;
  boundsRef: Ref<(bbox: [number, number, number, number]) => void>;
  pendingBoundsRef: Ref<(bbox: [number, number, number, number]) => void>;
  zoomRef: Ref<(zoom: number) => void>;
  viewportDirtyRef: Ref<boolean>;
  suppressBoundsUntilRef: Ref<number>;
  markersRef: Ref<naver.maps.Marker[]>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [mapLoading, setMapLoading] = useState(false);
  const loadingRef = useRef(false);
  const [map, setMap] = useState<naver.maps.Map | null>(null);
  const initialClientId = useRef(clientId);
  const initialBoundsRef = useRef(initialBounds);

  useEffect(() => {
    if (!host.current) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let instance: naver.maps.Map | undefined;
    let mapsApi: typeof naver.maps | undefined;
    let idleListener: unknown;
    let zoomListener: unknown;

    if (!initialClientId.current) {
      setError(MAP_UNAVAILABLE_MESSAGE);
      return;
    }

    loadingRef.current = true;
    setMapLoading(true);
    setError(null);
    void loadNaverMaps(initialClientId.current).then(({ maps }) => {
      if (disposed || !host.current) return;
      mapsApi = maps;
      const created = new maps.Map(host.current, {
        center: new maps.LatLng(LAUNCH_DEFAULT_CENTER.latitude, LAUNCH_DEFAULT_CENTER.longitude),
        zoom: 12,
        zoomControl: true,
        zoomControlOptions: { position: maps.Position.TOP_RIGHT },
      });
      instance = created;
      setMap(created);
      loadingRef.current = false;
      setMapLoading(false);

      viewportDirtyRef.current = false;
      if (initialBoundsRef.current) {
        const [west, south, east, north] = initialBoundsRef.current;
        created.fitBounds(new maps.LatLngBounds(
          new maps.LatLng(south, west),
          new maps.LatLng(north, east),
        ));
      }

      idleListener = maps.Event.addListener(created, "idle", () => {
        clearTimeout(timer);
        const delay = deferBoundsRef.current && viewportDirtyRef.current
          ? Math.max(400, suppressBoundsUntilRef.current - Date.now()) : 400;
        timer = setTimeout(() => {
          if (Date.now() < suppressBoundsUntilRef.current) return;
          const target = mapBoundsDeliveryTarget({
            deferBounds: deferBoundsRef.current,
            viewportDirty: viewportDirtyRef.current,
          });
          if (target === "ignore") return;
          const bounds = created.getBounds();
          const southwest = bounds.getSW();
          const northeast = bounds.getNE();
          const nextBounds = toBoundsTuple(
            { lat: southwest.lat(), lng: southwest.lng() },
            { lat: northeast.lat(), lng: northeast.lng() },
          );
          if (target === "pending") {
            viewportDirtyRef.current = false;
            pendingBoundsRef.current(nextBounds);
          } else {
            boundsRef.current(nextBounds);
          }
        }, delay);
      });
      zoomListener = maps.Event.addListener(created, "zoom_changed", () => {
        zoomRef.current(created.getZoom());
      });
      zoomRef.current(created.getZoom());

      // The SDK validates key+domain server-side after instantiation and, on
      // failure, destroys the container and paints auth_fail tiles without
      // rejecting the load promise. Detect that destruction so the fallback
      // UI replaces the error wall.
      let authChecks = 0;
      const authDetect = setInterval(() => {
        authChecks += 1;
        const el = host.current;
        const failed = el && (el.style.backgroundImage ?? "").includes("auth_fail");
        if (failed && !disposed) {
          clearInterval(authDetect);
          el.style.backgroundImage = "";
          loadingRef.current = false;
          setMapLoading(false);
          setError(MAP_UNAVAILABLE_MESSAGE);
        } else if (authChecks >= 8 || disposed) {
          clearInterval(authDetect);
        }
      }, 800);
    }).catch(() => {
      if (!disposed) {
        loadingRef.current = false;
        setMapLoading(false);
        setError(MAP_UNAVAILABLE_MESSAGE);
      }
    });

    return () => {
      disposed = true;
      clearTimeout(timer);
      detachMarkers(markersRef.current);
      markersRef.current = [];
      if (idleListener && mapsApi) mapsApi.Event.removeListener(idleListener);
      if (zoomListener && mapsApi) mapsApi.Event.removeListener(zoomListener);
      setMap((current) => current === instance ? null : current);
      instance?.destroy();
    };
  }, [retryAttempt]);


  const retryMap = () => {
    if (loadingRef.current || !error || retryAttempt >= MAX_MAP_RETRIES) return;
    loadingRef.current = true;
    setRetryAttempt((attempt) => attempt + 1);
  };

  return { host, map, error, mapLoading, retryMap, retryAttempt, initialClientId, maxRetries: MAX_MAP_RETRIES };
}
