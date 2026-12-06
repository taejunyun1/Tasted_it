import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { createDb } from "../../app/db/client.server";
import { adminAuditLogs, categories, placeIntakeReviewLinks, placeLivenessStates, placeReviewWorkItems, places, users } from "../../app/db/schema";
import { handleIntakeNaverVerificationRequest, INTAKE_NAVER_VERIFY_PATH, runIntakeNaverVerification } from "../../app/features/operations/intake-naver-verification.server";
import { newReviewWorkItemValues } from "../../app/features/places/place-review-work-items.server";

const now = "2026-12-06T12:00:00.000Z";

async function bakeryCategoryId(db: ReturnType<typeof createDb>) {
  const existing = await db.query.categories.findFirst({ where: eq(categories.slug, "bakery-detail") });
  if (existing) return existing.id;
  const id = `category-bakery-detail-${crypto.randomUUID()}`;
  await db.insert(categories).values({ id, slug: "bakery-detail", name: "베이커리", emoji: "🥐", isActive: true, sortOrder: 0, createdAt: now, updatedAt: now });
  return id;
}

async function createIntakePlaceFixture() {
  const db = createDb(env.DB);
  const id = `intake-naver-place-${crypto.randomUUID()}`;
  const actorUserId = `intake-admin-${crypto.randomUUID()}`;
  await db.insert(users).values({ id: actorUserId, email: `${actorUserId}@example.test`, displayName: "반입 관리자", role: "ADMIN", passwordHash: null, passwordSalt: null, emailVerifiedAt: now, createdAt: now, updatedAt: now });
  await db.insert(places).values({
    id,
    slug: id,
    name: "동명 베이커리",
    status: "DRAFT",
    address: "광주광역시 동구 동명로 10",
    neighborhood: "동명동",
    latitude: 35.15,
    longitude: 126.92,
    searchText: "동명 베이커리",
    createdAt: now,
    updatedAt: now,
  });
  const batchId = crypto.randomUUID().replaceAll("-", "").repeat(2);
  await env.DB.prepare("INSERT INTO place_intake_batches (id,label,expected_count,state,created_at) VALUES (?,?,?,?,?)")
    .bind(batchId, "검증 테스트", 1, "STAGING", now).run();
  await env.DB.prepare(`INSERT INTO place_intake_entries
    (batch_id,position,name,address,neighborhood,latitude,longitude,category_label,category_slug,kind,source,region_code,selection,reason,note,photo)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(batchId, 1, "동명 베이커리", "광주광역시 동구 동명로 10", "동명동", 35.15, 126.92, "베이커리", "bakery-detail", "DINING", "USER_SUPPLIED", "GWANGJU", "CANDIDATE", "검증 테스트", null, "NOT_SUPPLIED").run();
  await env.DB.prepare("UPDATE place_intake_batches SET state='READY' WHERE id=?").bind(batchId).run();
  const item = newReviewWorkItemValues({ placeId: id, sourceKind: "PLACE_SUGGESTION", now });
  await db.insert(placeReviewWorkItems).values(item);
  await db.insert(placeIntakeReviewLinks).values({
    batchId,
    position: 1,
    workItemId: item.id,
    mode: "CREATE",
    actorUserId,
    enrolledAt: now,
    subjectName: "동명 베이커리",
    subjectAddress: "광주광역시 동구 동명로 10",
    subjectLatitude: 35.15,
    subjectLongitude: 126.92,
  });
  await db.update(placeReviewWorkItems).set({ stage: "NAVER_VERIFICATION", stageVersion: 1 }).where(eq(placeReviewWorkItems.id, item.id));
  return { db, placeId: id, workItemId: item.id };
}

describe("explicit intake NAVER verification", () => {
  it("verifies a bounded CREATE slice, records audit evidence, and advances only through the existing gates", async () => {
    const fixture = await createIntakePlaceFixture();
    await bakeryCategoryId(fixture.db);
    const adapter = { search: vi.fn(async () => [{ name: "동명 베이커리", category: "음식점>베이커리", address: "광주광역시 동구 동명로 10", latitude: 35.15, longitude: 126.92 }]) };

    const result = await runIntakeNaverVerification(fixture.db, {
      intakeMode: "CREATE",
      limit: 5,
      now,
      adapter,
      confidentAdvanceEnabled: true,
    });

    expect(result).toMatchObject({ intakeMode: "CREATE", selected: 1, scanned: 1, passed: 1, failed: 0, runErrors: 0 });
    expect(adapter.search).toHaveBeenCalledTimes(1);
    const item = await fixture.db.query.placeReviewWorkItems.findFirst({ where: eq(placeReviewWorkItems.id, fixture.workItemId) });
    const liveness = await fixture.db.query.placeLivenessStates.findFirst({ where: eq(placeLivenessStates.placeId, fixture.placeId) });
    expect(item?.status).toBe("ACTIVE");
    expect(item?.selectedCategoryId).toBeTruthy();
    expect(item?.selectedCategoryId).toBe(liveness?.naverMappedCategoryId);
    expect(["CATEGORY_CONFIRMATION", "DUPLICATE_REVIEW", "FINAL_APPROVAL"]).toContain(item?.stage);
    expect(liveness).toMatchObject({ naverStatus: "MATCHED" });
    await expect(fixture.db.query.adminAuditLogs.findFirst({ where: eq(adminAuditLogs.action, "INTAKE_NAVER_VERIFICATION") }))
      .resolves.toMatchObject({ targetType: "PLACE_REVIEW", targetId: "intake-create" });
  });

  it("hides the internal endpoint without a valid token and rejects malformed authorized payloads", async () => {
    const testEnv = {
      ...env,
      INTERNAL_OPS_TOKEN: "internal-token",
      NAVER_LOCAL_SEARCH_ENABLED: "false",
      NAVER_API_HUB_KEY_ID: "",
      NAVER_API_HUB_KEY: "",
    };
    const unauthenticated = await handleIntakeNaverVerificationRequest(new Request(`https://example.test${INTAKE_NAVER_VERIFY_PATH}`, { method: "POST", body: JSON.stringify({ intakeMode: "CREATE" }) }), testEnv);
    expect(unauthenticated?.status).toBe(404);

    const malformed = await handleIntakeNaverVerificationRequest(new Request(`https://example.test${INTAKE_NAVER_VERIFY_PATH}`, {
      method: "POST",
      headers: { "x-internal-ops-token": "internal-token" },
      body: JSON.stringify({ intakeMode: "CREATE", limit: 26 }),
    }), testEnv);
    expect(malformed?.status).toBe(400);
    await expect(malformed?.json()).resolves.toMatchObject({ error: { code: "INVALID_REQUEST" } });

    const disabled = await handleIntakeNaverVerificationRequest(new Request(`https://example.test${INTAKE_NAVER_VERIFY_PATH}`, {
      method: "POST",
      headers: { "x-internal-ops-token": "internal-token" },
      body: JSON.stringify({ intakeMode: "CREATE", limit: 1 }),
    }), testEnv);
    expect(disabled?.status).toBe(503);
    await expect(disabled?.json()).resolves.toMatchObject({ error: { code: "NAVER_LOCAL_SEARCH_DISABLED" } });
  });
});
