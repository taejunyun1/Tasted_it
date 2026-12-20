import { useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useNaverMapInstance } from "../../features/maps/use-naver-map-instance";
import { usePlaceMapMarkers } from "../../features/maps/use-place-map-markers";
import { useMapViewportSync } from "../../features/maps/use-map-viewport-sync";
import { isMapKeyboardPan, mapBoundsDeliveryTarget } from "../../features/maps/map-viewport-policy";
import type { RegionCluster } from "../../features/maps/region-cluster-policy";
import type { PlaceSummary } from "../../features/places/place.types";
import { SelectedPlaceOverview } from "./map-location-overview";
import { QaFallbackMap } from "./qa-fallback-map";

export { getGwangjuOverviewPoint } from "./map-location-overview";
export { isMapKeyboardPan, mapBoundsDeliveryTarget } from "../../features/maps/map-viewport-policy";

const MAP_CONTROL_SELECTOR = "a[href], button, input, textarea, select, [role=button], [role=link], [role=slider], [role=spinbutton], [role=combobox], [role=textbox]";
const NO_CLUSTERS: readonly RegionCluster[] = [];
const NO_MARKER_RANKS: Readonly<Record<string, number>> = {};

export function PlaceMap({ places, selected, clientId, qaMode = false, zoom = 15, clusters = NO_CLUSTERS, focusCluster = null, markerRanks = NO_MARKER_RANKS, deferBounds = false, onSelect, onBounds, onPendingBounds = () => undefined, onZoom = () => undefined, onClusterSelect = () => undefined, onViewportIntent, initialBounds, locationBounds, locationNotice = null }: {
  places: PlaceSummary[];
  selected: string | null;
  clientId: string;
  qaMode?: boolean;
  zoom?: number;
  clusters?: readonly RegionCluster[];
  focusCluster?: RegionCluster | null;
  markerRanks?: Readonly<Record<string, number>>;
  deferBounds?: boolean;
  onSelect: (id: string, opener: HTMLButtonElement) => void;
  onBounds: (bbox: [number, number, number, number]) => void;
  onPendingBounds?: (bbox: [number, number, number, number]) => void;
  onZoom?: (zoom: number) => void;
  onClusterSelect?: (cluster: RegionCluster) => void;
  onViewportIntent?: () => void;
  initialBounds?: [number, number, number, number];
  locationBounds?: [number, number, number, number] | null;
  locationNotice?: string | null;
}) {
  const selectRef = useRef(onSelect);
  const boundsRef = useRef(onBounds);
  const pendingBoundsRef = useRef(onPendingBounds);
  const deferBoundsRef = useRef(deferBounds);
  const zoomRef = useRef(onZoom);
  const clusterSelectRef = useRef(onClusterSelect);
  const markersRef = useRef<naver.maps.Marker[]>([]);
  const suppressBoundsUntilRef = useRef(0);
  const viewportDirtyRef = useRef(false);
  const qaFallback = !clientId && qaMode;
  const selectedPlace = selected ? places.find((candidate) => candidate.id === selected) : undefined;
  selectRef.current = onSelect;
  boundsRef.current = onBounds;
  pendingBoundsRef.current = onPendingBounds;
  deferBoundsRef.current = deferBounds;
  zoomRef.current = onZoom;
  clusterSelectRef.current = onClusterSelect;

  const { host, map, error, mapLoading, retryMap, retryAttempt, initialClientId, maxRetries } = useNaverMapInstance({
    clientId,
    initialBounds,
    deferBoundsRef,
    boundsRef,
    pendingBoundsRef,
    zoomRef,
    viewportDirtyRef,
    suppressBoundsUntilRef,
    markersRef,
  });
  usePlaceMapMarkers(map, { clusters, places, selected, markerRanks, selectRef, clusterSelectRef, markersRef });
  useMapViewportSync(map, {
    focusCluster,
    locationBounds,
    selected,
    selectedLatitude: selectedPlace?.latitude,
    selectedLongitude: selectedPlace?.longitude,
    viewportDirtyRef,
    suppressBoundsUntilRef,
    boundsRef,
  });

  const hasFloatingMapMessage = qaFallback ? Boolean(locationNotice) : Boolean(error || locationNotice);
  const selectedOverview = selectedPlace
    ? <SelectedPlaceOverview belowFloatingMessage={hasFloatingMapMessage} place={selectedPlace} />
    : null;

  const handleViewportIntent = () => {
    if (!map && !qaFallback) return;
    viewportDirtyRef.current = true;
    onViewportIntent?.();
  };
  const handleMapKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!map || !(target instanceof Element)) return;
    if (isMapKeyboardPan(event.nativeEvent, {
      insideMap: target === event.currentTarget || host.current?.contains(target) === true,
      fromControl: Boolean(target.closest(MAP_CONTROL_SELECTOR)) || (target instanceof HTMLElement && target.isContentEditable),
    })) handleViewportIntent();
  };

  if (qaFallback) return <QaFallbackMap
    places={places}
    selected={selected}
    zoom={zoom}
    clusters={clusters}
    focusCluster={focusCluster}
    markerRanks={markerRanks}
    locationNotice={locationNotice}
    selectedOverview={selectedOverview}
    onSelect={onSelect}
    onZoom={onZoom}
    onClusterSelect={onClusterSelect}
    onBounds={onBounds}
    onPendingBounds={onPendingBounds}
    deferBounds={deferBounds}
    onViewportIntent={handleViewportIntent}
  />;

  return <div className="map-canvas" aria-label="장소 지도" aria-busy={mapLoading} data-map-unavailable={Boolean(error) || undefined} data-focused-place={selected || undefined} data-focused-region={focusCluster?.label} data-map-zoom={zoom} onPointerDown={handleViewportIntent} onWheel={handleViewportIntent} onKeyDownCapture={handleMapKeyDown}>
    <div className="map-canvas__host" ref={host} />
    {(error || locationNotice) && <div className="map-error" role="status" aria-live="polite">
      {error && <span>{error}</span>}
      {locationNotice && <span className={error ? "mt-2 block" : undefined}>{locationNotice}</span>}
      {error && initialClientId.current && (retryAttempt < maxRetries
        ? <button type="button" className="mt-3 block min-h-[var(--control-height)] w-full rounded-[var(--radius-control)] border border-current bg-[var(--surface-card)] px-3 py-2 font-semibold disabled:opacity-60" disabled={mapLoading} onClick={retryMap}>지도 다시 불러오기</button>
        : <span> 다시 시도하려면 페이지를 새로고침해 주세요.</span>)}
    </div>}
    {selectedOverview}
  </div>;
}
