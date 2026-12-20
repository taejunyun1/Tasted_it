import type { DiscoveryPlace } from "../../features/places/place-discovery";
import { PlaceCard } from "../places/PlaceCard";

export function OnboardingPreviewPanel(input: {
  foodCount: number;
  styleCount: number;
  locationMode: "DEVICE" | "DEFAULT";
  loading: boolean;
  error: string | null;
  places: DiscoveryPlace[];
  onRetry: () => void;
}) {
  const { foodCount, styleCount, locationMode, loading, error, places, onRetry } = input;
  return <div className="taste-onboarding__preview">
          <p>좋아하는 메뉴 <strong>{foodCount}개</strong></p>
          <p>맛과 스타일 <strong>{styleCount}개</strong></p>
          <p>{locationMode === "DEVICE" ? "내 주변" : "광주 중심"} 추천을 준비했어요.</p>
          {loading && <p role="status">추천을 불러오는 중이에요.</p>}
          {error && <div role="status">
            <p>{error}</p>
            <button type="button" className="taste-onboarding__secondary" onClick={onRetry}>
              다시 불러오기
            </button>
          </div>}
          {places.length > 0 && <div className="place-grid">
            {places.map((place) => <PlaceCard key={place.id} place={place} variant="personal" recommendationDiscoveryMode="ONBOARDING" />)}
          </div>}
  </div>;
}
