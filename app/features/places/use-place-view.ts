import { useEffect } from "react";

export function usePlaceView(placeId: string | null) {
  useEffect(() => {
    if (placeId) navigator.sendBeacon?.(`/resources/place-views/${encodeURIComponent(placeId)}`);
  }, [placeId]);
}
