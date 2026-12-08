import { describe, expect, it } from "vitest";
import { publicObservedPhone } from "../../app/features/places/public-information";

const base = {
  phone: "062-710-7668",
  sourcePublisher: "네이버 블로그 · 후기",
  sourceUrl: "https://blog.naver.com/example/123",
  sourcePublishedAt: "2025-03-14",
};

describe("publicObservedPhone", () => {
  it("shapes a landline observation into a phone with provenance", () => {
    const result = publicObservedPhone([base]);
    expect(result).not.toBeNull();
    expect(result!.phone).toBe("062-710-7668");
    expect(result!.sourcePublisher).toBe(base.sourcePublisher);
    expect(result!.sourceUrl).toBe(base.sourceUrl);
    expect(result!.publishedOn).toBe("2025-03-14");
  });

  it("accepts mobile, Seoul, and 050x safe-number formats", () => {
    for (const phone of ["010-1234-5678", "02-624-3115", "0507-1426-5460", "070-4060-5458"]) {
      expect(publicObservedPhone([{ ...base, phone }])).not.toBeNull();
    }
  });

  it("drops malformed numbers instead of guessing", () => {
    for (const phone of ["07-1426-5460", "1234-5678", "0618528159", "062-12-3456", ""]) {
      expect(publicObservedPhone([{ ...base, phone }])).toBeNull();
    }
  });

  it("returns null when there are no rows", () => {
    expect(publicObservedPhone([])).toBeNull();
  });

  it("survives a missing publication date", () => {
    const result = publicObservedPhone([{ ...base, sourcePublishedAt: null }]);
    expect(result!.publishedOn).toBeNull();
  });

  it("trims surrounding whitespace before validating", () => {
    const result = publicObservedPhone([{ ...base, phone: " 062-710-7668 " }]);
    expect(result!.phone).toBe("062-710-7668");
  });
});
