import { useEffect } from "react";
import { getClusterFocusBounds, getClusterFocusZoom, getMarkerFocusZoom } from "./place-marker-policy";
import type { RegionCluster } from "./region-cluster-policy";

type Ref<T> = { current: T };

/** Owns camera morphs: focusing a cluster, fitting location bounds, and
 * centering the selected place. Each morph suppresses bounds delivery while
 * the camera settles. */
export function useMapViewportSync(map: naver.maps.Map | null, { focusCluster, locationBounds, selected, selectedLatitude, selectedLongitude, viewportDirtyRef, suppressBoundsUntilRef, boundsRef }: {
  focusCluster: RegionCluster | null;
  locationBounds?: [number, number, number, number] | null;
  selected: string | null;
  selectedLatitude?: number;
  selectedLongitude?: number;
  viewportDirtyRef: Ref<boolean>;
  suppressBoundsUntilRef: Ref<number>;
  boundsRef: Ref<(bbox: [number, number, number, number]) => void>;
}) {
  useEffect(() => {
    if (!map || !window.naver?.maps || !focusCluster) return;
    const targetZoom = getClusterFocusZoom(focusCluster.level);
    const position = new window.naver.maps.LatLng(focusCluster.latitude, focusCluster.longitude);
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    viewportDirtyRef.current = false;
    suppressBoundsUntilRef.current = Date.now() + 1_500;
    if (reduceMotion) {
      map.setCenter(position);
      map.setZoom(targetZoom);
    } else {
      map.morph(position, targetZoom, { duration: 520, easing: "easeOutCubic" });
    }
    boundsRef.current(getClusterFocusBounds(focusCluster.bounds, focusCluster.level));
  }, [focusCluster, map]);

  useEffect(() => {
    if (!map || !window.naver?.maps || !locationBounds) return;
    const [west, south, east, north] = locationBounds;
    viewportDirtyRef.current = false;
    suppressBoundsUntilRef.current = Date.now() + 1_500;
    map.fitBounds(new window.naver.maps.LatLngBounds(
      new window.naver.maps.LatLng(south, west),
      new window.naver.maps.LatLng(north, east),
    ));
  }, [locationBounds, map]);

  useEffect(() => {
    if (!map || !window.naver?.maps || !selected || selectedLatitude === undefined || selectedLongitude === undefined) return;
    const position = new window.naver.maps.LatLng(selectedLatitude, selectedLongitude);
    const focusZoom = getMarkerFocusZoom(map.getZoom()) ?? map.getZoom();
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    viewportDirtyRef.current = false;
    suppressBoundsUntilRef.current = Date.now() + 1_500;
    if (reduceMotion) {
      map.setCenter(position);
      map.setZoom(focusZoom);
    } else {
      map.morph(position, focusZoom, { duration: 520, easing: "easeOutCubic" });
    }
  }, [map, selected, selectedLatitude, selectedLongitude]);

}
