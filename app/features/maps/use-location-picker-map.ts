import { useEffect, type RefObject } from "react";

import { loadNaverMaps } from "./naver-map-sdk";
import type { PlaceCoordinate } from "./place-location";

export function useLocationPickerMap(input: {
  clientId: string;
  origin: PlaceCoordinate | null;
  adjusted: PlaceCoordinate | null;
  mapElementRef: RefObject<HTMLDivElement | null>;
  onAdjusted: (next: PlaceCoordinate) => void;
  onError: (message: string) => void;
}) {
  const { clientId, origin, adjusted, mapElementRef, onAdjusted, onError } = input;
  useEffect(() => {
    if (!origin || !adjusted || !mapElementRef.current || typeof window === "undefined") return;
    let disposed = false;
    let marker: naver.maps.Marker | null = null;
    let dragListener: unknown;
    let map: naver.maps.Map | null = null;

    void loadNaverMaps(clientId, { requireGeocoder: true }).then((sdk) => {
      if (disposed || !mapElementRef.current) return;
      const position = new sdk.maps.LatLng(adjusted.latitude, adjusted.longitude);
      map = new sdk.maps.Map(mapElementRef.current, { center: position, zoom: 16, zoomControl: true });
      marker = new sdk.maps.Marker({ map, position, draggable: true });
      dragListener = sdk.maps.Event.addListener(marker, "dragend", () => {
        const nextPosition = marker?.getPosition();
        if (!nextPosition) return;
        onAdjusted({ latitude: nextPosition.lat(), longitude: nextPosition.lng() });
      });
    }).catch(() => {
      if (!disposed) onError("지도를 불러오지 못했어요. 위치를 다시 검색해 주세요.");
    });

    return () => {
      disposed = true;
      if (dragListener) window.naver?.maps.Event.removeListener(dragListener);
      marker?.setMap(null);
      map?.destroy();
    };
  // adjusted values deliberately recreate the simple marker state after a nudge.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adjusted?.latitude, adjusted?.longitude, clientId, origin?.latitude, origin?.longitude]);
}
