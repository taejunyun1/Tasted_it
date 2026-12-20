import { getClusterFocusBounds, getClusterFocusZoom, getMarkerInfluence } from "../../features/maps/place-marker-policy";
import type { RegionCluster } from "../../features/maps/region-cluster-policy";
import type { PlaceSummary } from "../../features/places/place.types";
import { LAUNCH_DEFAULT_CENTER } from "../../features/regions/region-pack";
import type { ReactNode } from "react";
import { mapBoundsDeliveryTarget } from "../../features/maps/map-viewport-policy";

/** Deterministic map substitute rendered in QA mode when no NAVER client id
 * is configured: same markers and bounds delivery, no SDK. */
export function QaFallbackMap({ places, selected, zoom, clusters, focusCluster, markerRanks, locationNotice, selectedOverview, onSelect, onZoom, onClusterSelect, onBounds, onPendingBounds, deferBounds, onViewportIntent }: {
  places: PlaceSummary[];
  selected: string | null;
  zoom: number;
  clusters: readonly RegionCluster[];
  focusCluster: RegionCluster | null;
  markerRanks: Readonly<Record<string, number>>;
  locationNotice: string | null;
  selectedOverview: ReactNode;
  onSelect: (id: string, opener: HTMLButtonElement) => void;
  onZoom: (zoom: number) => void;
  onClusterSelect: (cluster: RegionCluster) => void;
  onBounds: (bbox: [number, number, number, number]) => void;
  onPendingBounds: (bbox: [number, number, number, number]) => void;
  deferBounds: boolean;
  onViewportIntent: () => void;
}) {
  const deliverQaBounds = (bbox: [number, number, number, number]) => {
    const target = mapBoundsDeliveryTarget({ deferBounds, viewportDirty: true });
    if (target === "pending") onPendingBounds(bbox);
    else onBounds(bbox);
  };
  return <div
    className="map-canvas map-canvas--qa"
    aria-label="장소 지도"
    data-focused-place={selected || undefined}
    data-focused-region={focusCluster?.label}
    data-map-zoom={zoom}
    onPointerDown={onViewportIntent}
    onWheel={onViewportIntent}
  >
    {locationNotice && <p className="map-error" role="status" aria-live="polite">{locationNotice}</p>}
    {selectedOverview}
    <a href="#" aria-label="지도 확대" onClick={(event) => {
      event.preventDefault();
      const nextZoom = zoom + 1;
      onZoom(nextZoom);
      const delta = Math.max(0.004, 0.02 / Math.max(1, nextZoom - 10));
      deliverQaBounds([
        LAUNCH_DEFAULT_CENTER.longitude - delta,
        LAUNCH_DEFAULT_CENTER.latitude - delta,
        LAUNCH_DEFAULT_CENTER.longitude + delta,
        LAUNCH_DEFAULT_CENTER.latitude + delta,
      ]);
    }}>+</a>
    {clusters.length ? clusters.map((cluster) => <button
      key={cluster.id}
      type="button"
      className="map-region-marker"
      aria-label={`${cluster.label} 음식점 ${cluster.count}곳, 확대해서 보기`}
      data-region-label={cluster.label}
      onClick={() => {
        const nextZoom = getClusterFocusZoom(cluster.level);
        const [west, south, east, north] = getClusterFocusBounds(cluster.bounds, cluster.level);
        onClusterSelect(cluster);
        onZoom(nextZoom);
        deliverQaBounds([west, south, east, north]);
      }}
    ><span>{cluster.label}</span><strong>{cluster.count}</strong></button>) : places.map((place) => {
      const influence = getMarkerInfluence(place.ratingSampleCount ?? 0, 0);
      const markerRank = markerRanks[place.id];
      return <button key={place.id} type="button" className={`map-pin influence-${influence}${markerRank ? " map-pin--ranked" : ""}${selected === place.id ? " is-selected" : ""}`} aria-label={`${markerRank ? `${markerRank}번 ` : ""}${place.name} 지도 핀`} data-place-id={place.id} data-influence={influence} data-rank={markerRank} onClick={(event) => onSelect(place.id, event.currentTarget)}>{markerRank ?? place.primaryCategory.emoji}</button>;
    })}
  </div>;
}
