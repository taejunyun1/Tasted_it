import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { reviewedPlacePhotoOriginal } from "../../app/features/poi-media/photo-original-sources";

const card = readFileSync("app/components/places/PlaceCard.tsx", "utf8");
const server = readFileSync("app/features/places/place.server.ts", "utf8");

describe("place card registry visual fallback", () => {
  it("resolves registry image urls for places without hero images in the shared public assembly", () => {
    expect(server).toContain("visualImageUrl");
    expect(server).toContain("reviewedPlacePhotoOriginal({ id: row.id, name: row.name, address: row.address })");
    expect(server).toContain("row.heroImageUrl ? null");
  });

  it("renders the registry image in cards with no-referrer attribution hygiene", () => {
    expect(card).toContain("place.heroImageUrl || place.visualImageUrl");
    expect(card).toContain('referrerPolicy={!place.heroImageUrl && place.visualImageUrl ? "no-referrer" : undefined}');
    expect(card).toContain('loading="lazy"');
  });

  it("keeps hero images authoritative over registry visuals", () => {
    const source = reviewedPlacePhotoOriginal({
      id: "5859fb42-3c0b-4df4-8b07-e8ca35bcbeb3",
      name: "신안홍어탕집",
      address: "전남광주통합특별시 목포시 청호로219번길 51, B동 105,205호 (죽교동, 신안실크밸리7차아파트)",
    });
    expect(source?.imageUrl).toContain("blogthumb.pstatic.net");
    expect(source?.publisher).toContain("네이버 블로그");
  });

  it("does not expose card thumbnails for embed-only or unknown places", () => {
    expect(reviewedPlacePhotoOriginal({ id: "missing", name: "없음", address: "없음" })).toBeNull();
    const embedOnly = reviewedPlacePhotoOriginal({
      id: "place-intake-684ed24c5417c7ec77450dac",
      name: "복순이네",
      address: "전남광주 동구 양림로 120 (학동)",
    });
    expect(embedOnly?.embed).toBeUndefined();
  });
});
