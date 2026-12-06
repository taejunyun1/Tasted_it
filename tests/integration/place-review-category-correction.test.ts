import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { createDb } from "../../app/db/client.server";
import { categories, placeReviewWorkItems, places } from "../../app/db/schema";
import { correctFinalReviewItemCategories } from "../../app/features/places/place-review-category.server";
import { newReviewWorkItemValues } from "../../app/features/places/place-review-work-items.server";

const now = "2026-12-06T13:30:00.000Z";
const actorUserId = "category-correction-test-admin";
const db = createDb(env.DB);

async function adminUser() {
  await env.DB.prepare("INSERT OR IGNORE INTO users(id,email,display_name,role,email_verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .bind(actorUserId, "category-correction-admin@example.test", "category correction admin", "ADMIN", now, now, now).run();
}

async function category(slug: string, parentId?: string) {
  const id = `cat-${slug}`;
  await db.insert(categories).values({ id, slug, name: slug, emoji: "•", parentId, sortOrder: 0, isActive: true, createdAt: now, updatedAt: now });
  return id;
}

async function finalWorkItem(selectedCategoryId: string, stage: "FINAL_APPROVAL" | "DUPLICATE_REVIEW" = "FINAL_APPROVAL") {
  const placeId = crypto.randomUUID();
  await db.insert(places).values({ id: placeId, slug: placeId, name: `합성 장소 ${placeId}`, status: "DRAFT",
    address: "광주광역시 동구 합성로 10", neighborhood: "합성동", latitude: 35.15, longitude: 126.92,
    searchText: "합성 장소", createdAt: now, updatedAt: now });
  const item = newReviewWorkItemValues({ placeId, sourceKind: "PLACE_SUGGESTION", now });
  await db.insert(placeReviewWorkItems).values({ ...item, stage, status: "ACTIVE", stageVersion: 4, selectedCategoryId });
  return item.id;
}

describe("final review category correction", () => {
  it("corrects an active final-approval item without changing its review stage", async () => {
    await adminUser();
    const oldCategory = await category(`old-${crypto.randomUUID()}`);
    const newCategory = await category(`new-${crypto.randomUUID()}`);
    const workItemId = await finalWorkItem(oldCategory);

    const result = await correctFinalReviewItemCategories(db, {
      corrections: [{ workItemId, categoryId: newCategory, reason: "공식 인허가와 원문 메뉴를 다시 대조해 더 구체적인 음식 분류로 정정합니다." }],
      actorUserId, now,
    });

    expect(result).toEqual({ corrected: [workItemId], skipped: [] });
    expect(await env.DB.prepare("SELECT stage,status,stage_version,selected_category_id,category_override_reason FROM place_review_work_items WHERE id=?").bind(workItemId).first())
      .toMatchObject({ stage: "FINAL_APPROVAL", status: "ACTIVE", stage_version: 5, selected_category_id: newCategory });
    expect(await env.DB.prepare("SELECT count(*) n FROM admin_audit_logs WHERE action='PLACE_REVIEW_CATEGORY_CORRECTED' AND target_id=?").bind(workItemId).first<number>("n")).toBe(1);
  });

  it("rejects non-final, unchanged, parent, and short-reason corrections", async () => {
    await adminUser();
    const leaf = await category(`leaf-${crypto.randomUUID()}`);
    const parent = await category(`parent-${crypto.randomUUID()}`);
    await category(`child-${crypto.randomUUID()}`, parent);
    const unchangedId = await finalWorkItem(leaf);
    const parentTargetId = await finalWorkItem(leaf);
    const shortReasonId = await finalWorkItem(leaf);
    const duplicateId = await finalWorkItem(leaf, "DUPLICATE_REVIEW");

    const result = await correctFinalReviewItemCategories(db, { actorUserId, now, corrections: [
      { workItemId: unchangedId, categoryId: leaf, reason: "동일한 분류로 바꾸려는 시도입니다." },
      { workItemId: parentTargetId, categoryId: parent, reason: "상위 분류로 이동하려는 시도입니다." },
      { workItemId: shortReasonId, categoryId: leaf, reason: "짧음" },
      { workItemId: duplicateId, categoryId: leaf, reason: "중복 검토 단계에서는 이 함수로 정정하지 않습니다." },
    ] });

    expect(result.corrected).toEqual([]);
    expect(result.skipped.map((item) => item.code)).toEqual(["CATEGORY_UNCHANGED", "CATEGORY_INACTIVE", "CATEGORY_CORRECTION_REASON_REQUIRED", "NOT_ACTIVE"]);
  });
});
