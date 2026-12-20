import { LAUNCH_DEFAULT_BBOX } from "../../features/regions/region-pack";
import type { PlaceSummary } from "../../features/places/place.types";

const GWANGJU_OVERVIEW_BOUNDS = {
  west: LAUNCH_DEFAULT_BBOX[0],
  south: LAUNCH_DEFAULT_BBOX[1],
  east: LAUNCH_DEFAULT_BBOX[2],
  north: LAUNCH_DEFAULT_BBOX[3],
} as const;
const MUDEUNGSAN_OVERVIEW_ICON_POINT = { x: 95, y: 63 } as const;
const YEONGSAN_RIVER_OVERVIEW_LINE = "44,3 35,24 22,41 16,62 12,88";

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function roundOverviewValue(value: number) {
  return Number(value.toFixed(1));
}

export function getGwangjuOverviewPoint({ latitude, longitude }: {
  latitude: number;
  longitude: number;
}): { x: number; y: number } | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < GWANGJU_OVERVIEW_BOUNDS.south || latitude > GWANGJU_OVERVIEW_BOUNDS.north
    || longitude < GWANGJU_OVERVIEW_BOUNDS.west || longitude > GWANGJU_OVERVIEW_BOUNDS.east) return null;
  const x = ((longitude - GWANGJU_OVERVIEW_BOUNDS.west) /
    (GWANGJU_OVERVIEW_BOUNDS.east - GWANGJU_OVERVIEW_BOUNDS.west)) * 100;
  const y = ((GWANGJU_OVERVIEW_BOUNDS.north - latitude) /
    (GWANGJU_OVERVIEW_BOUNDS.north - GWANGJU_OVERVIEW_BOUNDS.south)) * 100;
  return {
    x: roundOverviewValue(clamp(x, 6, 94)),
    y: roundOverviewValue(clamp(y, 6, 94)),
  };
}

export function SelectedPlaceOverview({ belowFloatingMessage = false, place }: {
  belowFloatingMessage?: boolean;
  place: PlaceSummary;
}) {
  const point = getGwangjuOverviewPoint({
    latitude: place.latitude,
    longitude: place.longitude,
  });
  if (!point) return null;

  return <div
    className={`map-location-overview${belowFloatingMessage ? " map-location-overview--below-message" : ""}`}
    role="img"
    aria-label={`광주시 벨트라인, 무등산, 영산강 기준 ${place.name} 위치 미니맵`}
  >
    <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <g className="map-location-overview__beltline">
        <rect className="map-location-overview__region" x="12" y="22" width="76" height="56" rx="16" />
        <path className="map-location-overview__district" d="M31 25 C36 38 34 54 26 71" />
        <path className="map-location-overview__district" d="M70 25 C61 40 63 57 78 72" />
        <path className="map-location-overview__district" d="M20 52 C38 53 57 62 73 75" />
        <path className="map-location-overview__district" d="M50 24 C55 41 52 60 44 76" />
      </g>
      <polyline className="map-location-overview__river" points={YEONGSAN_RIVER_OVERVIEW_LINE} />
      <g
        className="map-location-overview__mountain-icon"
        transform={`translate(${MUDEUNGSAN_OVERVIEW_ICON_POINT.x} ${MUDEUNGSAN_OVERVIEW_ICON_POINT.y})`}
      >
        <path d="M-5 6 L0 -6 L5 6 Z" />
      </g>
      <circle className="map-location-overview__dot" cx={point.x} cy={point.y} r="4.5" />
    </svg>
  </div>;
}
