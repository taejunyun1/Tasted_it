import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { reviewedPlaceVerifiedSources } from "../../app/features/poi-media/photo-original-sources";

const section = readFileSync("app/components/places/PlaceSourcesSection.tsx", "utf8");
const route = readFileSync("app/routes/place-detail.tsx", "utf8");

describe("place sources tab", () => {
  it("exposes every reviewed source including fallbacks", () => {
    const sources = reviewedPlaceVerifiedSources({
      id: "place-intake-684ed24c5417c7ec77450dac",
      name: "복순이네",
      address: "전남광주 동구 양림로 120 (학동)",
    });
    expect(sources.length).toBe(2);
    expect(sources[0].publisher).toContain("YouTube");
    expect(sources[0].mediaKind).toBe("video");
    expect(sources[1].publisher).toContain("오매광주");
    expect(sources[1].url).toContain("tour.gwangju.go.kr");
  });

  it("returns a single source for blog-only entries and nothing for unknown places", () => {
    const blog = reviewedPlaceVerifiedSources({
      id: "5859fb42-3c0b-4df4-8b07-e8ca35bcbeb3",
      name: "신안홍어탕집",
      address: "전남광주통합특별시 목포시 청호로219번길 51, B동 105,205호 (죽교동, 신안실크밸리7차아파트)",
    });
    expect(blog.length).toBe(1);
    expect(blog[0].imageUrl).toContain("blogthumb.pstatic.net");
    expect(reviewedPlaceVerifiedSources({ id: "x", name: "없음", address: "없음" })).toEqual([]);
  });

  it("includes additional reviewed sources beyond the primary and dedupes urls", () => {
    const sources = reviewedPlaceVerifiedSources({
      id: "079c7d81-2995-4784-afd1-1d442570f977",
      name: "만나공원",
      address: "전남광주통합특별시 무안군 삼향읍 후광대로 292, 남악 도휘에드가 2차 오피스텔 203호",
    });
    expect(sources.length).toBe(3);
    expect(new Set(sources.map((source) => source.url)).size).toBe(3);
    expect(sources.filter((source) => source.publisher.includes("네이버 블로그")).length).toBe(3);
    expect(sources.every((source) => source.imageUrl)).toBe(true);
  });

  it("shows license provenance next to verified phones in place information", () => {
    const information = readFileSync("app/components/places/PlaceInformation.tsx", "utf8");
    const detailRoute = readFileSync("app/routes/place-detail.tsx", "utf8");
    expect(information).toContain("공공데이터 인허가 정보");
    expect(information).toContain("phoneLicenseVerified");
    expect(detailRoute).toContain("placeSourceLinks");
    expect(detailRoute).toContain("businessLicenses");
    expect(detailRoute).toContain("phoneLicenseVerified");
    // License phones only verify when digits match exactly.
    expect(detailRoute).toContain("phoneDigits(row.phone) === placePhoneDigits");
  });

  it("renders thumbnails with no-referrer attribution hygiene and source links", () => {
    expect(section).toContain('referrerPolicy="no-referrer"');
    expect(section).toContain('rel="noopener"');
    expect(section).toContain("출처 모음");
    expect(section).toContain('loading="lazy"');
  });

  it("wires verified sources through the detail loader with the eligibility gate", () => {
    expect(route).toContain("verifiedSources: reviewedPlaceVerifiedSources(place)");
    expect(route).toContain("<PlaceSourcesSection");
    expect(route).toContain("instagramMediaKind");
  });

  it("passes extra images from one verified source through to the sources section", () => {
    const sources = reviewedPlaceVerifiedSources({
      id: "bdb52cd7-0d9b-449c-a639-62d34888a185",
      name: "카페 배러",
      address: "전남광주통합특별시 나주시 영산포로 158, 1층 일부 (이창동)",
    });
    expect(sources.length).toBe(1);
    expect(sources[0].imageUrl).toContain("t1.daumcdn.net");
    expect(sources[0].extraImageUrls?.length).toBe(2);
    expect(section).toContain("extraImageUrls?.slice(0, 2)");
  });
});
