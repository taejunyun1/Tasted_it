import { describe, expect, it } from "vitest";

import { classifyCandidate, getAuthoritativeSubtypeCategorySlug, getStrongestNameFoodCategorySlug } from "../../app/features/candidates/category-suggestion";
import { decideCategoryAuthority, matchNaverLocalCategory, matchNaverLocalPlace } from "../../app/features/candidates/naver-local-category";

const terminalSlugs = new Set([
  "bakery-detail",
  "grill",
  "gukbap-detail",
  "home-meal",
  "pocha",
  "ramen-detail",
  "seafood-dish",
]);

function rule(input: { businessName: string; businessSubtype?: string | null }) {
  return classifyCandidate({
    sourceType: "GENERAL_RESTAURANT",
    businessName: input.businessName,
    businessSubtype: input.businessSubtype,
    address: "광주광역시 서구 군분로159번길 15-25",
  });
}

describe("NAVER local category authority", () => {
  it("automatically classifies a generic general restaurant when NAVER confirms its name, location, and specific category", () => {
    const candidate = rule({ businessName: "테스트 식당", businessSubtype: "기타" });
    const naver = matchNaverLocalCategory({
      businessName: "테스트 식당",
      address: "광주광역시 동구 테스트로 1",
      latitude: 35.15,
      longitude: 126.92,
      regionCode: "GWANGJU",
      terminalSlugs,
      results: [{
        name: "테스트식당",
        category: "음식점>일식>라멘",
        address: "광주광역시 동구 테스트로 1",
        latitude: 35.15,
        longitude: 126.92,
      }],
    });

    expect(decideCategoryAuthority({
      rule: candidate,
      subtypeSlug: null,
      nameSlug: null,
      naver,
    })).toMatchObject({ categorySlug: "ramen-detail", confidence: "HIGH", confidenceScore: 80, automatic: true });
  });

  it("uses an exact name/address match and specific meat category when the source agrees", () => {
    const candidate = rule({ businessName: "신 돼지세끼", businessSubtype: "식육(숯불구이)" });
    const naver = matchNaverLocalCategory({
      businessName: "신 돼지세끼",
      address: "광주광역시 서구 군분로159번길 15-25",
      latitude: 35.14484,
      longitude: 126.88617,
      regionCode: "GWANGJU",
      terminalSlugs,
      results: [{
        name: "신돼지세끼 본점",
        category: "음식점>한식>육류,고기요리",
        address: "광주광역시 서구 군분로159번길 15-25",
        latitude: 35.14484,
        longitude: 126.88617,
      }],
    });

    expect(naver).toMatchObject({
      status: "VERIFIED",
      mappedCategorySlug: "grill",
      matchScore: 60,
      specificityScore: 20,
      evidenceCodes: expect.arrayContaining(["NAVER_BRANCH_NORMALIZED_NAME", "NAVER_EXACT_ADDRESS", "NAVER_SPECIFIC_CATEGORY"]),
    });
    expect(decideCategoryAuthority({
      rule: candidate,
      subtypeSlug: getAuthoritativeSubtypeCategorySlug({ sourceType: "GENERAL_RESTAURANT", businessName: "신 돼지세끼", businessSubtype: "식육(숯불구이)" }, candidate),
      nameSlug: getStrongestNameFoodCategorySlug({ sourceType: "GENERAL_RESTAURANT", businessName: "신 돼지세끼", businessSubtype: "식육(숯불구이)" }),
      naver,
    })).toMatchObject({ categorySlug: "grill", confidence: "HIGH", confidenceScore: 100, automatic: true });
  });

  it("keeps a concrete 정종·대포집·소주방 subtype when NAVER only returns a broad restaurant category", () => {
    const candidate = rule({ businessName: "인생역전", businessSubtype: "정종/대포집/소주방" });
    const naver = matchNaverLocalCategory({
      businessName: "인생역전",
      address: "광주광역시 광산구 임방울대로 825",
      latitude: 35.22091,
      longitude: 126.84989,
      regionCode: "GWANGJU",
      terminalSlugs,
      results: [{
        name: "인생역전",
        category: "음식점>한식",
        address: "광주광역시 광산구 임방울대로 825",
        latitude: 35.22091,
        longitude: 126.84989,
      }],
    });

    expect(naver).toMatchObject({ status: "VERIFIED", mappedCategorySlug: null, specificityScore: 0 });
    expect(decideCategoryAuthority({
      rule: candidate,
      subtypeSlug: "pocha",
      nameSlug: null,
      naver,
    })).toMatchObject({ categorySlug: "pocha", automatic: false });
  });

  it("keeps a concrete seafood name over a broad NAVER category", () => {
    const candidate = rule({ businessName: "풍천장어구이", businessSubtype: "한식" });
    const naver = matchNaverLocalCategory({
      businessName: "풍천장어구이",
      address: "광주광역시 서구 군분로159번길 15-25",
      latitude: null,
      longitude: null,
      regionCode: "GWANGJU",
      terminalSlugs,
      results: [{
        name: "풍천 장어구이",
        category: "음식점>한식",
        address: "광주광역시 서구 군분로159번길 15-25",
        latitude: 35.14484,
        longitude: 126.88617,
      }],
    });

    expect(getStrongestNameFoodCategorySlug({ sourceType: "GENERAL_RESTAURANT", businessName: "풍천장어구이", businessSubtype: "한식" })).toBe("seafood-dish");
    expect(decideCategoryAuthority({
      rule: candidate,
      subtypeSlug: null,
      nameSlug: "seafood-dish",
      naver,
    })).toMatchObject({ categorySlug: "seafood-dish", automatic: false });
  });

  it("does not automatically apply when a verified specific NAVER category conflicts with a concrete source subtype", () => {
    const candidate = rule({ businessName: "동명식당", businessSubtype: "식육(숯불구이)" });
    const naver = matchNaverLocalCategory({
      businessName: "동명식당",
      address: "광주광역시 동구 예술길 1",
      latitude: null,
      longitude: null,
      regionCode: "GWANGJU",
      terminalSlugs,
      results: [{
        name: "동명식당",
        category: "음식점>카페/디저트>베이커리",
        address: "광주광역시 동구 예술길 1",
        latitude: 35.15,
        longitude: 126.92,
      }],
    });

    expect(decideCategoryAuthority({
      rule: candidate,
      subtypeSlug: "grill",
      nameSlug: null,
      naver,
    })).toMatchObject({ categorySlug: "grill", confidence: "CONFLICT", automatic: false });
  });

  it("keeps collisions and out-of-region results out of automatic updates", () => {
    const ambiguous = matchNaverLocalCategory({
      businessName: "동명식당",
      address: "광주광역시 동구 예술길 1",
      latitude: null,
      longitude: null,
      regionCode: "GWANGJU",
      terminalSlugs,
      results: [
        { name: "동명식당", category: "음식점>한식>백반,가정식", address: "광주광역시 동구 예술길 1", latitude: 35.15, longitude: 126.92 },
        { name: "동명식당", category: "음식점>한식>육류,고기요리", address: "광주광역시 동구 예술길 1", latitude: 35.15, longitude: 126.92 },
      ],
    });
    const outOfScope = matchNaverLocalCategory({
      businessName: "목포식당",
      address: "전라남도 목포시 영산로 1",
      latitude: null,
      longitude: null,
      regionCode: "JEONNAM",
      terminalSlugs,
      results: [{ name: "목포식당", category: "음식점>한식>백반,가정식", address: "광주광역시 동구 예술길 1", latitude: 35.15, longitude: 126.92 }],
    });

    expect(ambiguous).toMatchObject({ status: "AMBIGUOUS", mappedCategorySlug: null });
    expect(outOfScope).toMatchObject({ status: "OUT_OF_SCOPE", mappedCategorySlug: null });
  });

  it("accepts a coordinate match within 100m when road-address formatting differs", () => {
    const match = matchNaverLocalCategory({
      businessName: "광주국밥",
      address: "광주광역시 서구 군분로 15",
      latitude: 35.14484,
      longitude: 126.88617,
      regionCode: "GWANGJU",
      terminalSlugs,
      results: [{
        name: "광주 국밥",
        category: "음식점>한식>국밥",
        address: "광주광역시 서구 화정동 15",
        latitude: 35.1452,
        longitude: 126.88617,
      }],
    });

    expect(match).toMatchObject({
      status: "VERIFIED",
      mappedCategorySlug: "gukbap-detail",
      evidenceCodes: expect.arrayContaining(["NAVER_COORDINATES_WITHIN_100M"]),
    });
  });

describe("NAVER verified local place matching", () => {
  const input = {
    businessName: "빵빵식육식당",
    address: "광주광역시 북구 청계로 48",
    latitude: 35.2,
    longitude: 126.9,
    regionCode: "GWANGJU" as const,
  };

  it("returns the single verified provider row and public place link needed for source attribution", () => {
    const match = matchNaverLocalPlace({
      ...input,
      results: [{
        name: "빵빵 식육식당",
        category: "음식점>한식>육류,고기요리",
        address: "광주광역시 북구 청계로 48",
        latitude: 35.2,
        longitude: 126.9,
        link: "https://m.place.naver.com/restaurant/123456789/home",
      }],
    });

    expect(match).toMatchObject({
      status: "VERIFIED",
      matchedName: "EXACT",
      sameAddress: true,
      closeCoordinates: true,
      evidenceCodes: ["NAVER_EXACT_NAME", "NAVER_EXACT_ADDRESS"],
      result: { link: "https://m.place.naver.com/restaurant/123456789/home" },
    });
  });

  it("does not expose a candidate when multiple verified rows collide", () => {
    const resultRow = {
      name: "빵빵식육식당",
      category: "음식점>한식",
      address: "광주광역시 북구 청계로 48",
      latitude: 35.2,
      longitude: 126.9,
      link: "https://m.place.naver.com/restaurant/123456789/home",
    };
    expect(matchNaverLocalPlace({ ...input, results: [resultRow, resultRow] })).toMatchObject({ status: "AMBIGUOUS", result: null });
  });
});

});
