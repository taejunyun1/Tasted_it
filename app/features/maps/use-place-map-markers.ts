import { useEffect } from "react";
import { detachMarkers } from "./naver-map-sdk";
import { getMarkerInfluence } from "./place-marker-policy";
import type { RegionCluster } from "./region-cluster-policy";
import type { PlaceSummary } from "../places/place.types";

type Ref<T> = { current: T };

/** Owns the marker lifecycle: rebuilds cluster or place markers when the
 * inputs change and detaches them on cleanup. */
export function usePlaceMapMarkers(map: naver.maps.Map | null, { clusters, places, selected, markerRanks, selectRef, clusterSelectRef, markersRef }: {
  clusters: readonly RegionCluster[];
  places: PlaceSummary[];
  selected: string | null;
  markerRanks: Readonly<Record<string, number>>;
  selectRef: Ref<(id: string, opener: HTMLButtonElement) => void>;
  clusterSelectRef: Ref<(cluster: RegionCluster) => void>;
  markersRef: Ref<naver.maps.Marker[]>;
}) {
  useEffect(() => {
    if (!map || !window.naver?.maps) return;
    const { maps } = window.naver;
    const markers = clusters.length ? clusters.map((cluster) => {
      const position = new maps.LatLng(cluster.latitude, cluster.longitude);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "map-region-marker";
      button.setAttribute("aria-label", `${cluster.label} 음식점 ${cluster.count}곳, 확대해서 보기`);
      button.dataset.regionLabel = cluster.label;
      const label = document.createElement("span");
      label.textContent = cluster.label;
      const count = document.createElement("strong");
      count.textContent = `${cluster.count}`;
      button.appendChild(label);
      button.appendChild(count);
      button.onclick = () => clusterSelectRef.current(cluster);
      return new maps.Marker({
        map,
        position,
        icon: { content: button, anchor: new maps.Point(44, 18) },
      });
    }) : places.map((place) => {
      const influence = getMarkerInfluence(place.ratingSampleCount ?? 0, 0);
      const isSelected = selected === place.id;
      const markerRank = markerRanks[place.id];
      const markerSize = markerRank ? (isSelected ? 42 : 38) : isSelected ? 36 : influence === "high" ? 34 : influence === "medium" ? 32 : 30;
      const position = new maps.LatLng(place.latitude, place.longitude);
      const button = document.createElement("button");
      button.type = "button";
      button.className = `map-pin influence-${influence}${markerRank ? " map-pin--ranked" : ""}${isSelected ? " is-selected" : ""}`;
      button.setAttribute("aria-label", `${markerRank ? `${markerRank}번 ` : ""}${place.name} 지도 핀`);
      button.dataset.placeId = place.id;
      button.dataset.influence = influence;
      if (markerRank) button.dataset.rank = String(markerRank);
      button.textContent = markerRank ? String(markerRank) : place.primaryCategory.emoji;
      button.onclick = () => {
        selectRef.current(place.id, button);
      };
      return new maps.Marker({
        map,
        position,
        icon: { content: button, anchor: new maps.Point(markerSize / 2, markerSize / 2) },
      });
    });
    markersRef.current = markers;
    return () => {
      if (markersRef.current !== markers) return;
      markersRef.current = [];
      detachMarkers(markers);
    };
  }, [clusters, map, markerRanks, places, selected]);

}
