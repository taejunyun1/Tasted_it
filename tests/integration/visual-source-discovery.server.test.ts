import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { createDb } from "../../app/db/client.server";
import { adminAuditLogs, businessLicenses, naverLocalCategoryVerifications, placeSourceLinks, places } from "../../app/db/schema";
import { handleVisualSourceDiscoveryRequest, runVisualSourceDiscovery, VISUAL_SOURCE_DISCOVERY_PATH } from "../../app/features/operations/visual-source-discovery.server";

const now = "2026-12-07T12:00:00.000Z";

async function fixture(input?: { verification?: boolean }) {
  const db = createDb(env.DB);
  const id = `visual-place-${crypto.randomUUID()}`;
  const licenseId = `visual-license-${crypto.randomUUID()}`;
  await db.insert(places).values({
    id,
    slug: id,
    name: "빵빵식육식당",
    status: "PUBLISHED",
    address: "광주광역시 북구 청계로 48",
    neighborhood: "용봉동",
    latitude: 35.2,
    longitude: 126.9,
    searchText: "빵빵식육식당",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(businessLicenses).values({
    id: licenseId,
    sourceType: "GENERAL_RESTAURANT",
    sourceManagementNo: licenseId,
    businessName: "빵빵식육식당",
    businessSubtype: "한식",
    normalizedStatus: "OPEN",
    roadAddress: "광주광역시 북구 청계로 48",
    latitude: 35.2,
    longitude: 126.9,
    regionCode: "GWANGJU",
    rawPayload: "{}",
    reviewStatus: "APPROVED",
    firstSeenAt: now,
    lastSeenAt: now,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(placeSourceLinks).values({ id: crypto.randomUUID(), placeId: id, businessLicenseId: licenseId, isPrimary: true, createdAt: now });
  if (input?.verification !== false) {
    await db.insert(naverLocalCategoryVerifications).values({
      businessLicenseId: licenseId,
      status: "VERIFIED",
      matchScore: 60,
      specificityScore: 20,
      confidenceScore: 80,
      evidenceCodesJson: JSON.stringify(["NAVER_EXACT_NAME", "NAVER_EXACT_ADDRESS", "NAVER_SPECIFIC_CATEGORY"]),
      ruleVersion: "naver-category-v3-local-dining",
      inputFingerprint: "fixture",
      queriedAt: now,
      createdAt: now,
      updatedAt: now,
    });
  }
  return { db, id, licenseId };
}

const providerRow = {
  name: "빵빵 식육식당",
  category: "음식점>한식>육류,고기요리",
  address: "광주광역시 북구 청계로 48",
  latitude: 35.2,
  longitude: 126.9,
  link: "https://m.place.naver.com/restaurant/123456789/home",
};

describe("visual source discovery", () => {
  it("discovers a NAVER photo source only for a previously verified exact license-place subject", async () => {
    const target = await fixture();
    const adapter = { search: vi.fn(async () => [providerRow]) };

    const result = await runVisualSourceDiscovery(target.db, { placeIds: [target.id], now, adapter });

    expect(result).toMatchObject({ requested: 1, scanned: 1, matched: 1, noPlaceLink: 0, ineligible: 0, providerErrors: 0 });
    expect(adapter.search).toHaveBeenCalledWith(
      { businessName: "빵빵식육식당", address: "광주광역시 북구 청계로 48", regionCode: "GWANGJU" },
      { source: "VISUAL_SOURCE_DISCOVERY" },
    );
    expect(result.results[0]).toMatchObject({
      placeId: target.id,
      businessLicenseId: target.licenseId,
      status: "MATCHED",
      naverPlaceId: "123456789",
      photoUrl: "https://map.naver.com/p/entry/place/123456789?placePath=%2Fphoto",
      evidenceCodes: ["NAVER_EXACT_NAME", "NAVER_EXACT_ADDRESS"],
    });
    await expect(target.db.query.adminAuditLogs.findFirst({ where: eq(adminAuditLogs.action, "VISUAL_SOURCE_DISCOVERY") }))
      .resolves.toMatchObject({ targetType: "OPERATIONS" });
  });

  it("does not call the provider when prior exact verification evidence is missing", async () => {
    const target = await fixture({ verification: false });
    const adapter = { search: vi.fn(async () => [providerRow]) };

    const result = await runVisualSourceDiscovery(target.db, { placeIds: [target.id], now, adapter });

    expect(result).toMatchObject({ scanned: 1, matched: 0, ineligible: 1 });
    expect(result.results[0]).toMatchObject({ status: "INELIGIBLE", reasonCode: "PRIOR_VERIFICATION_MISSING" });
    expect(adapter.search).not.toHaveBeenCalled();
  });

  it("keeps an exact verified match unusable when the provider link is not a NAVER place entry", async () => {
    const target = await fixture();
    const adapter = { search: vi.fn(async () => [{ ...providerRow, link: "https://example.com/restaurant" }]) };

    const result = await runVisualSourceDiscovery(target.db, { placeIds: [target.id], now, adapter });

    expect(result.results[0]).toMatchObject({ status: "NO_PLACE_LINK", naverPlaceId: null, photoUrl: null });
    expect(result.noPlaceLink).toBe(1);
  });


  it("uses an exact Kakao food/cafe candidate as visual provenance when selected", async () => {
    const target = await fixture();
    const kakaoSearch = vi.fn(async () => ({ documents: [{
      id: "123456789",
      name: "빵빵 식육식당",
      categoryGroupCode: "FD6",
      address: "광주광역시 북구 용봉동 1403-1 1층",
      roadAddress: "광주광역시 북구 청계로 48 1층",
      longitude: 126.9,
      latitude: 35.2,
      phone: null,
      placeUrl: "https://place.map.kakao.com/123456789",
    }] }));
    const adapter = { search: vi.fn(async () => []) };

    const result = await runVisualSourceDiscovery(target.db, { placeIds: [target.id], now, adapter, provider: "KAKAO", kakaoSearch });

    expect(kakaoSearch).toHaveBeenCalledWith(expect.objectContaining({
      query: "빵빵식육식당",
      longitude: 126.9,
      latitude: 35.2,
      includePlaceUrl: true,
    }));
    expect(adapter.search).not.toHaveBeenCalled();
    expect(result.results[0]).toMatchObject({
      status: "MATCHED",
      provider: "KAKAO",
      kakaoPlaceId: "123456789",
      photoUrl: "https://place.map.kakao.com/123456789",
      evidenceCodes: ["KAKAO_EXACT_NAME", "KAKAO_COORDINATES_WITHIN_100M"],
    });
  });

  it("uses one bounded wide keyword call with radius 1000 and size 15 when selected", async () => {
    const target = await fixture();
    const kakaoSearch = vi.fn(async () => ({ documents: [] }));

    const result = await runVisualSourceDiscovery(target.db, {
      placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "KAKAO", kakaoStrategy: "keyword-wide", kakaoSearch,
    });

    expect(kakaoSearch).toHaveBeenCalledOnce();
    expect(kakaoSearch).toHaveBeenCalledWith(expect.objectContaining({ radius: 1_000, size: 15, includePlaceUrl: true }));
    expect(result).toMatchObject({ scanned: 1, noMatch: 1, kakaoCalls: 1 });
  });

  it("uses bounded Kakao category recovery for an exact verified candidate", async () => {
    const target = await fixture();
    const food = {
      id: "123456789", name: "빵빵식육식당", categoryGroupCode: "FD6",
      address: "광주광역시 북구 청계로 48", roadAddress: "광주광역시 북구 청계로 48",
      longitude: 126.9, latitude: 35.2, phone: null, placeUrl: "https://place.map.kakao.com/123456789",
    };
    const kakaoSearch = vi.fn(async (input: { categoryGroupCode?: string }) => ({
      documents: input.categoryGroupCode === "FD6" ? [food, { ...food }] : [],
    }));

    const result = await runVisualSourceDiscovery(target.db, {
      placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "KAKAO", kakaoStrategy: "category", kakaoSearch,
    });

    expect(kakaoSearch).toHaveBeenCalledTimes(2);
    expect(kakaoSearch).toHaveBeenNthCalledWith(1, expect.objectContaining({ categoryGroupCode: "FD6", radius: 150, includePlaceUrl: true }));
    expect(kakaoSearch).toHaveBeenNthCalledWith(2, expect.objectContaining({ categoryGroupCode: "CE7", radius: 150, includePlaceUrl: true }));
    expect(result).toMatchObject({ matched: 1, kakaoCalls: 2 });
    expect(result.results[0]).toMatchObject({
      status: "MATCHED", kakaoPlaceId: "123456789", evidenceCodes: ["KAKAO_EXACT_NAME", "KAKAO_EXACT_ADDRESS"],
    });
  });



  it("uses a bounded Kakao blog result as visual provenance when name and exact road evidence match", async () => {
    const target = await fixture();
    const kakaoBlogSearch = vi.fn(async () => ({ documents: [{
      title: "빵빵식육식당 방문기",
      contents: "청계로 48에서 방문한 사진 후기",
      url: "https://example.tistory.com/123",
      thumbnail: "http://search3.kakaocdn.net/argon/130x130_85_c/example",
      datetime: "2026-12-01T10:00:00.000+09:00",
    }] }));

    const result = await runVisualSourceDiscovery(target.db, {
      placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "KAKAO", kakaoStrategy: "kakao-blog", kakaoBlogSearch,
    });

    expect(kakaoBlogSearch).toHaveBeenCalledWith({ query: "빵빵식육식당 북구 청계로 48" });
    expect(result).toMatchObject({ matched: 1, kakaoCalls: 0, kakaoBlogCalls: 1 });
    expect(result.results[0]).toMatchObject({
      status: "MATCHED",
      naverCategory: "KAKAO_BLOG",
      photoUrl: "https://example.tistory.com/123",
      evidenceCodes: ["KAKAO_BLOG_EXACT_NAME", "KAKAO_BLOG_EXACT_ADDRESS"],
    });
    expect(result.results[0].blogCandidates?.[0]).toMatchObject({
      thumbnailUrl: "https://search3.kakaocdn.net/argon/130x130_85_c/example",
      nameEvidence: "EXACT",
      locationEvidence: "EXACT_ADDRESS",
    });
  });

  it("uses a region-only Kakao blog query for the relaxed recovery strategy", async () => {
    const target = await fixture();
    const kakaoBlogSearch = vi.fn(async () => ({ documents: [] }));

    const result = await runVisualSourceDiscovery(target.db, {
      placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "KAKAO", kakaoStrategy: "kakao-blog-relaxed", kakaoBlogSearch,
    });

    expect(kakaoBlogSearch).toHaveBeenCalledWith({ query: "빵빵식육식당 북구" });
    expect(result).toMatchObject({ matched: 0, kakaoCalls: 0, kakaoBlogCalls: 1 });
  });

  it("uses a bounded Kakao cafe result with cafe evidence codes and accepts cafe.daum.net hosts", async () => {
    const target = await fixture();
    const kakaoBlogSearch = vi.fn(async () => ({ documents: [] }));
    const kakaoCafeSearch = vi.fn(async () => ({ documents: [{
      title: "빵빵식육식당 다녀왔어요",
      contents: "청계로 48 맛집 후기",
      url: "https://cafe.daum.net/examplecafe/abcd/42",
      thumbnail: "",
      datetime: "2026-12-02T10:00:00.000+09:00",
    }] }));

    const result = await runVisualSourceDiscovery(target.db, {
      placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "KAKAO", kakaoStrategy: "kakao-cafe", kakaoBlogSearch, kakaoCafeSearch,
    });

    expect(kakaoCafeSearch).toHaveBeenCalledWith({ query: "빵빵식육식당 북구 청계로 48" });
    expect(kakaoBlogSearch).not.toHaveBeenCalled();
    expect(result).toMatchObject({ matched: 1, kakaoCalls: 0, kakaoBlogCalls: 1 });
    expect(result.results[0]).toMatchObject({
      status: "MATCHED",
      naverCategory: "KAKAO_CAFE",
      photoUrl: "https://cafe.daum.net/examplecafe/abcd/42",
      evidenceCodes: ["KAKAO_CAFE_EXACT_NAME", "KAKAO_CAFE_EXACT_ADDRESS"],
    });
  });

  it("uses a region-only Kakao cafe query for the relaxed cafe strategy", async () => {
    const target = await fixture();
    const kakaoCafeSearch = vi.fn(async () => ({ documents: [] }));

    const result = await runVisualSourceDiscovery(target.db, {
      placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "KAKAO", kakaoStrategy: "kakao-cafe-relaxed", kakaoCafeSearch,
    });

    expect(kakaoCafeSearch).toHaveBeenCalledWith({ query: "빵빵식육식당 북구" });
    expect(result).toMatchObject({ matched: 0, kakaoCalls: 0, kakaoBlogCalls: 1 });
  });

  it("preserves Kakao image candidates with scan diagnostics instead of text matching", async () => {
    const target = await fixture();
    const kakaoImageSearch = vi.fn(async () => ({ documents: [{
      collection: "blog",
      datetime: "2026-11-02T10:00:00.000+09:00",
      displaySitename: "티스토리",
      docUrl: "https://example.tistory.com/42",
      imageUrl: "https://img.example.com/food.jpg",
      width: 800,
      height: 600,
    }, {
      collection: "cafe",
      datetime: "2026-11-01T10:00:00.000+09:00",
      displaySitename: "다음카페",
      docUrl: "http://cafe.example.com/insecure",
      imageUrl: "http://img.example.com/insecure.jpg",
      width: 400,
      height: 300,
    }] }));

    const result = await runVisualSourceDiscovery(target.db, {
      placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "KAKAO", kakaoStrategy: "kakao-image", kakaoImageSearch,
    });

    expect(kakaoImageSearch).toHaveBeenCalledWith({ query: "빵빵식육식당 북구 청계로 48" });
    const row = result.results[0];
    expect(row.status).toBe("NO_MATCH");
    expect(row.imageCandidates).toHaveLength(1);
    expect(row.imageCandidates?.[0]).toMatchObject({ docUrl: "https://example.tistory.com/42", imageUrl: "https://img.example.com/food.jpg", width: 800 });
    expect(row.scanDiagnostics).toMatchObject({ providerResults: 2 });
    expect(result.kakaoBlogCalls).toBe(1);
  });

  it("uses a bounded Kakao vclip result and canonicalizes YouTube watch links", async () => {
    const target = await fixture();
    const kakaoVclipSearch = vi.fn(async () => ({ documents: [{
      title: "빵빵식육식당 청계로 48 리뷰 영상",
      contents: "",
      url: "https://www.youtube.com/watch?v=abc123XYZ89&t=42",
      thumbnail: "",
      datetime: "2026-12-02T10:00:00.000+09:00",
    }] }));

    const result = await runVisualSourceDiscovery(target.db, {
      placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "KAKAO", kakaoStrategy: "kakao-vclip", kakaoVclipSearch,
    });

    expect(kakaoVclipSearch).toHaveBeenCalledWith({ query: "빵빵식육식당 북구 청계로 48" });
    expect(result.results[0]).toMatchObject({
      status: "MATCHED",
      naverCategory: "KAKAO_VCLIP",
      photoUrl: "https://www.youtube.com/watch?v=abc123XYZ89",
      evidenceCodes: ["KAKAO_VCLIP_EXACT_NAME", "KAKAO_VCLIP_EXACT_ADDRESS"],
    });
  });

  it("uses an exact-name exact-address NAVER blog post as reviewable visual provenance", async () => {
    const target = await fixture();
    // production NAVER responses highlight every query term with <b> tags
    const naverBlogSearch = vi.fn(async () => [{
      title: "<b>빵빵식육식당</b> 방문기",
      link: "https://blog.naver.com/example/223000000001",
      description: "<b>청계로</b> <b>48</b>에서 방문한 사진 후기",
      postdate: "20261201",
    }]);

    const result = await runVisualSourceDiscovery(target.db, {
      placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "NAVER", naverStrategy: "blog", naverBlogSearch,
    });

    expect(naverBlogSearch).toHaveBeenCalledWith(
      { businessName: "빵빵식육식당", address: "광주광역시 북구 청계로 48", regionCode: "GWANGJU" },
      { source: "VISUAL_SOURCE_DISCOVERY" },
    );
    expect(result.results[0]).toMatchObject({
      status: "MATCHED",
      naverCategory: "NAVER_BLOG",
      photoUrl: "https://m.blog.naver.com/example/223000000001",
      evidenceCodes: ["NAVER_BLOG_EXACT_NAME", "NAVER_BLOG_EXACT_ADDRESS"],
    });
    expect(result.results[0].blogCandidates?.[0]).toMatchObject({ nameEvidence: "EXACT", locationEvidence: "EXACT_ADDRESS" });
  });

  it("keeps a NAVER blog post without exact road-number evidence as review-only", async () => {
    const target = await fixture();
    const naverBlogSearch = vi.fn(async () => [{
      title: "<b>빵빵식육식당</b> 방문기",
      link: "https://blog.naver.com/example/223000000001",
      description: "<b>청계로</b>에서 방문한 후기",
      postdate: "20261201",
    }]);

    const result = await runVisualSourceDiscovery(target.db, {
      placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "NAVER", naverStrategy: "blog", naverBlogSearch,
    });

    expect(result.results[0]).toMatchObject({ status: "LIKELY", photoUrl: null });
    expect(result.results[0].blogCandidates?.[0]).toMatchObject({ locationEvidence: "ROAD_ONLY" });
  });

  it("keeps a contained Kakao name as review evidence rather than an automatic match", async () => {
    const target = await fixture();
    const weak = {
      id: "123456789", name: "식육식당", categoryGroupCode: "FD6",
      address: "광주광역시 북구 청계로 48", roadAddress: "광주광역시 북구 청계로 48",
      longitude: 126.9006, latitude: 35.2, phone: null, placeUrl: "https://place.map.kakao.com/123456789",
    };
    const kakaoSearch = vi.fn(async () => ({ documents: [weak] }));

    const result = await runVisualSourceDiscovery(target.db, {
      placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "KAKAO", kakaoStrategy: "category", kakaoSearch,
    });

    expect(result.results[0]).toMatchObject({ status: "LIKELY", photoUrl: null });
    expect(result.results[0].reviewCandidates[0]).toMatchObject({
      kakaoPlaceId: "123456789", nameEvidence: "CONTAINED", locationEvidence: "EXACT_ADDRESS",
      placeUrl: "https://place.map.kakao.com/123456789",
    });
  });

  it("preserves the Kakao candidate phone in review evidence", async () => {
    const target = await fixture();
    const row = {
      id: "123456789", name: "식육식당", categoryGroupCode: "FD6",
      address: "광주광역시 북구 청계로 48", roadAddress: "광주광역시 북구 청계로 48",
      longitude: 126.9006, latitude: 35.2, phone: "062-262-4100", placeUrl: "https://place.map.kakao.com/123456789",
    };
    const kakaoSearch = vi.fn(async () => ({ documents: [row] }));

    const result = await runVisualSourceDiscovery(target.db, {
      placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "KAKAO", kakaoStrategy: "category", kakaoSearch,
    });

    expect(result.results[0].reviewCandidates[0]).toMatchObject({ phone: "062-262-4100" });
  });

  it("does not use an ambiguous Kakao candidate even when it has a place URL", async () => {
    const target = await fixture();
    const row = {
      id: "123456789", name: "빵빵식육식당", categoryGroupCode: "FD6",
      address: "광주광역시 북구 청계로 48", roadAddress: "광주광역시 북구 청계로 48",
      longitude: 126.9, latitude: 35.2, phone: null, placeUrl: "https://place.map.kakao.com/123456789",
    };
    const kakaoSearch = vi.fn(async () => ({ documents: [row, { ...row, id: "987654321", placeUrl: "https://place.map.kakao.com/987654321" }] }));

    const result = await runVisualSourceDiscovery(target.db, { placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "KAKAO", kakaoSearch });

    expect(result.results[0]).toMatchObject({ status: "AMBIGUOUS", photoUrl: null });
  });

  it("stops before the first Kakao call when the monthly visual-source budget is exhausted", async () => {
    const target = await fixture();
    await target.db.insert(adminAuditLogs).values({
      id: crypto.randomUUID(), actorUserId: null, action: "VISUAL_SOURCE_DISCOVERY", targetType: "OPERATIONS", targetId: crypto.randomUUID(),
      afterState: JSON.stringify({ provider: "KAKAO", kakaoCalls: 3000 }), createdAt: now,
    });
    const kakaoSearch = vi.fn();

    await expect(runVisualSourceDiscovery(target.db, { placeIds: [target.id], now, adapter: { search: vi.fn() }, provider: "KAKAO", kakaoSearch }))
      .rejects.toThrow("KAKAO_VISUAL_SOURCE_MONTHLY_LIMIT");
    expect(kakaoSearch).not.toHaveBeenCalled();
  });

  it("hides the endpoint without a token and validates bounded authorized payloads", async () => {
    const testEnv = { ...env, INTERNAL_OPS_TOKEN: "internal-token", NAVER_LOCAL_SEARCH_ENABLED: "false", NAVER_API_HUB_KEY_ID: "", NAVER_API_HUB_KEY: "" };
    const make = (body: unknown, token?: string) => new Request(`https://example.test${VISUAL_SOURCE_DISCOVERY_PATH}`, {
      method: "POST",
      headers: token ? { "x-internal-ops-token": token } : {},
      body: JSON.stringify(body),
    });

    expect((await handleVisualSourceDiscoveryRequest(make({ placeIds: ["x"] }), testEnv))?.status).toBe(404);
    expect((await handleVisualSourceDiscoveryRequest(make({ placeIds: [] }, "internal-token"), testEnv))?.status).toBe(400);
    expect((await handleVisualSourceDiscoveryRequest(make({ placeIds: ["x"] }, "internal-token"), testEnv))?.status).toBe(503);
  });
});
