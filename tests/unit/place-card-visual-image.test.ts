import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { reviewedPlacePhotoOriginal } from "../../app/features/poi-media/photo-original-sources";

const card = readFileSync("app/components/places/PlaceCard.tsx", "utf8");
const server = readFileSync("app/features/places/place.server.ts", "utf8");
const registry = readFileSync("app/features/poi-media/photo-original-sources.ts", "utf8");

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
      id: "c61d758f-d671-480a-ae72-ee78c34c47ab",
      name: "박씨네백반",
      address: "전남광주통합특별시 목포시 삼각로 33, 1층 (상동)",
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

  it("indexes reviewed sources instead of scanning the full registry for every card", () => {
    expect(registry).toContain("REVIEWED_SOURCE_BY_KEY");
    expect(registry).toContain("ADDITIONAL_REVIEWED_SOURCES_BY_KEY");
    expect(registry).not.toContain("REVIEWED_SOURCES.find");
    expect(registry).not.toContain("for (const extra of ADDITIONAL_REVIEWED_SOURCES)");
  });
});
