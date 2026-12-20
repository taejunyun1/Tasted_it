import type { RefObject } from "react";

import type { PlaceCoordinate } from "../../features/maps/place-location";

function nudgeCoordinate(coordinate: PlaceCoordinate, direction: "UP" | "DOWN" | "LEFT" | "RIGHT"): PlaceCoordinate {
  const meters = 10;
  const latitudeDelta = meters / 111_320;
  const longitudeDelta = meters / (111_320 * Math.cos(coordinate.latitude * (Math.PI / 180)));

  if (direction === "UP") return { ...coordinate, latitude: coordinate.latitude + latitudeDelta };
  if (direction === "DOWN") return { ...coordinate, latitude: coordinate.latitude - latitudeDelta };
  if (direction === "LEFT") return { ...coordinate, longitude: coordinate.longitude - longitudeDelta };
  return { ...coordinate, longitude: coordinate.longitude + longitudeDelta };
}

export function LocationMapPanel(input: {
  mapElementRef: RefObject<HTMLDivElement | null>;
  origin: PlaceCoordinate;
  adjusted: PlaceCoordinate;
  mode: "MEMBER" | "ADMIN";
  canConfirm: boolean;
  onAdjusted: (next: PlaceCoordinate) => void;
  onConfirm: () => void;
}) {
  const { mapElementRef, origin, adjusted, mode, canConfirm, onAdjusted, onConfirm } = input;
  return (
  <div className="place-location-map-wrap">
    <div className="place-location-map" ref={mapElementRef} aria-label="선택한 장소 위치 지도" />
    <div className="place-location-controls" aria-label="핀 위치 미세 조정">
      <button type="button" onClick={() => origin && onAdjusted(origin)}>원래 위치</button>
      <button type="button" onClick={() => adjusted && onAdjusted(nudgeCoordinate(adjusted, "UP"))}>10m 위</button>
      <button type="button" onClick={() => adjusted && onAdjusted(nudgeCoordinate(adjusted, "DOWN"))}>10m 아래</button>
      <button type="button" onClick={() => adjusted && onAdjusted(nudgeCoordinate(adjusted, "LEFT"))}>10m 왼쪽</button>
      <button type="button" onClick={() => adjusted && onAdjusted(nudgeCoordinate(adjusted, "RIGHT"))}>10m 오른쪽</button>
    </div>
    {mode === "ADMIN" && adjusted && (
      <small className="place-location-coordinate">선택 좌표: {adjusted.latitude.toFixed(5)}, {adjusted.longitude.toFixed(5)}</small>
    )}
    <button className="place-location-confirm" type="button" onClick={onConfirm} disabled={!canConfirm}>이 위치로 확정</button>
  </div>
  );
}
