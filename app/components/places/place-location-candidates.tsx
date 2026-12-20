import type { GeocodedPlaceCandidate, PlaceCoordinate } from "../../features/maps/place-location";

export function LocationCandidates(input: {
  candidates: GeocodedPlaceCandidate[];
  origin: PlaceCoordinate | null;
  onSelect: (candidate: GeocodedPlaceCandidate) => void;
}) {
  const { candidates, origin, onSelect } = input;
  return (
  <fieldset className="place-location-candidates">
    <legend>찾은 주소</legend>
    {candidates.map((candidate, index) => (
      <button
        key={`${candidate.address}-${candidate.coordinate.latitude}-${candidate.coordinate.longitude}`}
        className="place-location-candidate"
        type="button"
        aria-pressed={origin?.latitude === candidate.coordinate.latitude && origin.longitude === candidate.coordinate.longitude}
        onClick={() => onSelect(candidate)}
      >
        <span>
          <b>{candidate.roadAddress ?? candidate.jibunAddress ?? candidate.address}</b>
          {candidate.roadAddress && candidate.jibunAddress && <small>{candidate.jibunAddress}</small>}
          <i>후보 {index + 1} · 지도에서 확인</i>
        </span>
        <em aria-hidden="true">선택</em>
      </button>
    ))}
  </fieldset>
  );
}
