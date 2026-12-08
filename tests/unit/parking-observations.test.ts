import { describe, expect, it } from "vitest";
import { publicObservedParking } from "../../app/features/places/public-information";

const base = {
  availability: "AVAILABLE",
  sourcePublisher: "네이버 블로그 · 후기",
  sourceUrl: "https://blog.naver.com/example/123",
  sourcePublishedAt: "2025-03-14",
};

describe("publicObservedParking", () => {
  it("shapes a single availability token into a Korean label with provenance", () => {
    const result = publicObservedParking([base]);
    expect(result).not.toBeNull();
    expect(result!.labels).toEqual(["주차 가능"]);
    expect(result!.sourcePublisher).toBe(base.sourcePublisher);
    expect(result!.sourceUrl).toBe(base.sourceUrl);
    expect(result!.publishedOn).toBe("2025-03-14");
  });

  it("keeps multiple tokens in order without duplicating labels", () => {
    const result = publicObservedParking([{ ...base, availability: "UNAVAILABLE,PUBLIC_NEARBY" }]);
    expect(result!.labels).toEqual(["전용 주차 공간 없음", "인근 공영주차장"]);
  });

  it("drops rows whose availability tokens are all unknown instead of guessing", () => {
    expect(publicObservedParking([{ ...base, availability: "SOMETHING_ELSE" }])).toBeNull();
    expect(publicObservedParking([{ ...base, availability: "" }])).toBeNull();
  });

  it("returns null when there are no rows", () => {
    expect(publicObservedParking([])).toBeNull();
  });

  it("survives a missing publication date", () => {
    const result = publicObservedParking([{ ...base, sourcePublishedAt: null }]);
    expect(result!.publishedOn).toBeNull();
  });

  it("ignores unknown tokens mixed with known ones", () => {
    const result = publicObservedParking([{ ...base, availability: "AVAILABLE,UNKNOWN_X" }]);
    expect(result!.labels).toEqual(["주차 가능"]);
  });
});
