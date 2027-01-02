import { createHash } from "node:crypto";
import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { createDb } from "../../app/db/client.server";
import { adminAuditLogs, businessLicenseExclusions, businessLicenses, placeReviewWorkItems, places, users } from "../../app/db/schema";
import { excludeCandidates, upsertBusinessLicense } from "../../app/features/candidates/candidate.server";
import type { NormalizedLicense } from "../../app/features/candidates/public-data";
import { mergePlaces } from "../../app/features/places/place-merge.server";
import { listPlaceReviewWorkItems } from "../../app/features/places/place-review-query.server";
import { restoreExcludedReviewItems } from "../../app/features/places/place-review-restore.server";
import { advancePlaceReviewWorkItems, excludePlaceReviewItems, newReviewWorkItemValues } from "../../app/features/places/place-review-work-items.server";
import { enrollPrivatePlaceIntake } from "../../scripts/place-intake-enrollment.mjs";

const now = "2027-01-01T10:00:00.000Z";
const later = "2027-01-02T10:00:00.000Z";
const reason = "현장에서 영업 중인 것을 확인해 제외 판단을 되돌립니다.";

async function setup() {
  const db = createDb(env.DB);
  const suffix = crypto.randomUUID();
  const actorUserId = `restore-admin-${suffix}`;
  await db.insert(users).values({
    id: actorUserId, email: `${actorUserId}@example.test`, displayName: "검수 관리자", role: "ADMIN",
    passwordHash: null, passwordSalt: null, emailVerifiedAt: now, createdAt: now, updatedAt: now,
  });
  const candidate = async (businessName: string, patch: Partial<NormalizedLicense> = {}) => {
    const { id } = await upsertBusinessLicense(db, {
      sourceType: "GENERAL_RESTAURANT", sourceManagementNo: `restore-${crypto.randomUUID()}`, businessName: `${businessName}`, businessSubtype: "한식",
      salesStatusCode: "01", salesStatusName: "영업/정상", detailStatusCode: "01", detailStatusName: "영업", normalizedStatus: "OPEN",
      lotAddress: null, roadAddress: "광주광역시 동구 예술길 1 (동명동)", phone: null, sourceX: null, sourceY: null,
      latitude: 35.15, longitude: 126.92, regionCode: "GWANGJU", sourceUpdatedAt: now, rawPayload: "{}", ...patch,
    }, now);
    return (await db.query.placeReviewWorkItems.findFirst({ where: eq(placeReviewWorkItems.businessLicenseId, id) }))!;
  };
  const exclude = (workItemId: string, at = now) => excludePlaceReviewItems(db, {
    workItemIds: [workItemId], actorUserId, code: "ADMIN_REVIEW_EXCLUDE", note: "폐업으로 보임", now: at,
  });
  const version = async (workItemId: string) =>
    (await db.query.placeReviewWorkItems.findFirst({ where: eq(placeReviewWorkItems.id, workItemId) }))?.stageVersion ?? 0;
  const restore = async (workItemId: string, patch: Partial<Parameters<typeof restoreExcludedReviewItems>[1]> = {}) =>
    restoreExcludedReviewItems(db, { workItemIds: [workItemId], expectedVersions: { [workItemId]: await version(workItemId) }, actorUserId, reason, now: later, ...patch });
  const excludedList = async (query: string) =>
    (await listPlaceReviewWorkItems(db, { step: 1, page: 1, pageSize: 25, status: "excluded", region: null, query })).rows;
  const place = async (name: string, patch: Partial<typeof places.$inferInsert> = {}) => {
    const placeId = `restore-place-${crypto.randomUUID()}`;
    await db.insert(places).values({
      id: placeId, slug: placeId, name, status: "DRAFT", address: "광주광역시 동구 서석로 1",
      neighborhood: "서석동", latitude: 35.146, longitude: 126.923, searchText: name, createdAt: now, updatedAt: now, ...patch,
    });
    const item = newReviewWorkItemValues({ placeId, sourceKind: "PLACE_SUGGESTION", now });
    await db.insert(placeReviewWorkItems).values(item);
    return { placeId, item };
  };
  const items = (businessLicenseId: string) => db.query.placeReviewWorkItems.findMany({ where: eq(placeReviewWorkItems.businessLicenseId, businessLicenseId) });
  return { db, suffix, actorUserId, candidate, place, exclude, version, restore, excludedList, items };
}

describe("restoring excluded review items", () => {
  it("returns an excluded candidate to the first stage and keeps the exclusion as history", async () => {
    const f = await setup();
    const name = `되돌릴 식당 ${f.suffix}`;
    const item = await f.candidate(name);
    await f.db.update(placeReviewWorkItems).set({ stage: "NAVER_VERIFICATION" }).where(eq(placeReviewWorkItems.id, item.id));
    await f.exclude(item.id);
    expect(await f.excludedList(name)).toEqual([expect.objectContaining({ workItemId: item.id, exclusion: { note: "폐업으로 보임", at: now } })]);

    await expect(f.restore(item.id)).resolves.toEqual({ restored: [item.id], skipped: [] });

    const rows = await f.items(item.businessLicenseId!);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === item.id)).toMatchObject({ status: "EXCLUDED", stage: "NAVER_VERIFICATION", holdNote: "폐업으로 보임" });
    const reopened = rows.find((row) => row.id !== item.id)!;
    expect(reopened).toMatchObject({ status: "ACTIVE", stage: "SOURCE_REVIEW", stageVersion: 0, sourceKind: "PUBLIC_DATA", holdCode: null, holdNote: null });
    const audit = await f.db.query.adminAuditLogs.findFirst({ where: eq(adminAuditLogs.targetId, reopened.id) });
    expect(audit).toMatchObject({ action: "PLACE_REVIEW_EXCLUSION_REOPENED", actorUserId: f.actorUserId });
    expect(JSON.parse(audit!.afterState!)).toMatchObject({ reason });

    expect(await f.excludedList(name)).toEqual([]);
    await expect(advancePlaceReviewWorkItems(f.db, {
      workItemIds: [reopened.id], expectedStage: "SOURCE_REVIEW", expectedVersions: { [reopened.id]: 0 }, actorUserId: f.actorUserId, now: later,
    })).resolves.toMatchObject({ advanced: [reopened.id] });
  });

  it("refuses a second restore, a stale screen, a short reason and an item that is not excluded", async () => {
    const f = await setup();
    const item = await f.candidate(`한 번만 식당 ${f.suffix}`);
    await expect(f.restore(item.id)).resolves.toEqual({ restored: [], skipped: [{ workItemId: item.id, code: "REVIEW_NOT_EXCLUDED" }] });
    await f.exclude(item.id);
    await expect(f.restore(item.id, { reason: "실수" })).rejects.toThrow("RESTORE_REASON_REQUIRED");
    await expect(f.restore(item.id, { expectedVersions: { [item.id]: 7 } })).resolves.toMatchObject({ skipped: [{ code: "STALE_WORK_ITEM" }] });
    await expect(f.restore("missing")).resolves.toMatchObject({ restored: [], skipped: [{ workItemId: "missing", code: "STALE_WORK_ITEM" }] });

    const both = await Promise.all([f.restore(item.id), f.restore(item.id)]);
    expect(both.flatMap((result) => result.restored)).toEqual([item.id]);
    expect(both.flatMap((result) => result.skipped)).toEqual([{ workItemId: item.id, code: "ACTIVE_REVIEW_EXISTS" }]);
    expect(await f.items(item.businessLicenseId!)).toHaveLength(2);
  });

  it("does not bring back what the automatic policy still excludes", async () => {
    const f = await setup();
    const item = await f.candidate(`파리바게뜨 ${f.suffix.slice(0, 4)}점`);
    expect(item).toMatchObject({ status: "EXCLUDED", holdCode: "AUTO_LOCAL_DINING_EXCLUSION", stageVersion: 1 });
    await expect(f.restore(item.id)).resolves.toEqual({
      restored: [], skipped: [{ workItemId: item.id, code: "AUTO_LOCAL_DINING_EXCLUSION" }],
    });
    expect(await f.items(item.businessLicenseId!)).toHaveLength(1);
    await expect(f.db.query.businessLicenseExclusions.findFirst({ where: eq(businessLicenseExclusions.businessLicenseId, item.businessLicenseId!) }))
      .resolves.toMatchObject({ status: "ACTIVE" });
  });

  it("does not bring back a closed or already published candidate", async () => {
    const f = await setup();
    for (const change of [{ normalizedStatus: "CLOSED" as const }, { reviewStatus: "APPROVED" as const }]) {
      const item = await f.candidate(`끝난 식당 ${crypto.randomUUID()}`);
      await f.exclude(item.id);
      await f.db.update(businessLicenses).set(change).where(eq(businessLicenses.id, item.businessLicenseId!));
      await expect(f.restore(item.id)).resolves.toMatchObject({ restored: [], skipped: [{ code: "RESTORE_SUBJECT_CLOSED" }] });
    }
  });

  it("frees an older candidate whose exclusion blocks its active item", async () => {
    const f = await setup();
    const name = `예전 제외 식당 ${f.suffix}`;
    const item = await f.candidate(name);
    await excludeCandidates(f.db, { candidateIds: [item.businessLicenseId!], category: "POLICY", note: "지도 운영 정책", actorUserId: f.actorUserId, now });
    const advance = () => advancePlaceReviewWorkItems(f.db, {
      workItemIds: [item.id], expectedStage: "SOURCE_REVIEW", expectedVersions: { [item.id]: 0 }, actorUserId: f.actorUserId, now: later,
    });
    await expect(advance()).resolves.toMatchObject({ skipped: [{ code: "ACTIVE_EXCLUSION" }] });
    expect(await f.excludedList(name)).toEqual([expect.objectContaining({
      workItemId: item.id, blockCodes: ["ACTIVE_EXCLUSION"], exclusion: { note: "지도 운영 정책", at: now },
    })]);

    await expect(f.restore(item.id)).resolves.toEqual({ restored: [item.id], skipped: [] });

    expect(await f.items(item.businessLicenseId!)).toEqual([expect.objectContaining({ id: item.id, status: "ACTIVE" })]);
    await expect(f.db.query.businessLicenseExclusions.findFirst({ where: eq(businessLicenseExclusions.businessLicenseId, item.businessLicenseId!) }))
      .resolves.toMatchObject({ status: "OVERRIDDEN", overriddenBy: f.actorUserId, overriddenAt: later });
    const audit = await f.db.query.adminAuditLogs.findFirst({ where: and(
      eq(adminAuditLogs.targetId, item.businessLicenseId!), eq(adminAuditLogs.action, "RESTORE_CANDIDATE_EXCLUSION"),
    ) });
    expect(JSON.parse(audit!.afterState!)).toEqual({ status: "PENDING", reason });
    expect(await f.excludedList(name)).toEqual([]);
    await expect(advance()).resolves.toMatchObject({ advanced: [item.id] });
  });

  it("returns a private place as a liveness recheck and leaves a published one alone", async () => {
    const f = await setup();
    const { placeId, item: original } = await f.place("검수 장소", { status: "PUBLISHED" });
    await f.exclude(original.id);
    await expect(f.restore(original.id)).resolves.toMatchObject({ skipped: [{ code: "RESTORE_SUBJECT_CLOSED" }] });

    await f.db.update(places).set({ status: "DRAFT" }).where(eq(places.id, placeId));
    await expect(f.restore(original.id)).resolves.toEqual({ restored: [original.id], skipped: [] });
    await expect(f.db.query.placeReviewWorkItems.findFirst({ where: and(eq(placeReviewWorkItems.placeId, placeId), eq(placeReviewWorkItems.status, "ACTIVE")) }))
      .resolves.toMatchObject({ sourceKind: "LIVENESS_RECHECK", stage: "SOURCE_REVIEW", stageVersion: 0 });
  });

  it("does not bring back a closed place or one that was merged into another", async () => {
    const f = await setup();
    const closed = await f.place("폐업 장소", { status: "HIDDEN", closedAt: now });
    const absorbed = await f.place("흡수된 장소");
    const survivor = await f.place("남은 장소");
    await f.exclude(closed.item.id);
    await f.exclude(absorbed.item.id);
    await mergePlaces(f.db, { sourcePlaceId: absorbed.placeId, targetPlaceId: survivor.placeId, actorUserId: f.actorUserId, reason: "같은 식당", now });
    for (const { item } of [closed, absorbed]) {
      await expect(f.restore(item.id)).resolves.toEqual({ restored: [], skipped: [{ workItemId: item.id, code: "RESTORE_SUBJECT_CLOSED" }] });
    }
  });

  it("does not let an older screen undo a newer exclusion", async () => {
    const f = await setup();
    const name = `다시 제외한 식당 ${f.suffix}`;
    const first = await f.candidate(name);
    await f.exclude(first.id);
    await f.restore(first.id);
    const second = (await f.items(first.businessLicenseId!)).find((row) => row.status === "ACTIVE")!;
    await f.exclude(second.id, later);
    await expect(f.restore(first.id)).resolves.toEqual({ restored: [], skipped: [{ workItemId: first.id, code: "STALE_WORK_ITEM" }] });
    expect((await f.excludedList(name)).map((row) => row.workItemId)).toEqual([second.id]);
    await expect(f.restore(second.id)).resolves.toMatchObject({ restored: [second.id] });
  });

  it("does not let a screen that showed an old blocked candidate undo a newer exclusion of the same item", async () => {
    const f = await setup();
    const item = await f.candidate(`막힌 뒤 제외한 식당 ${f.suffix}`);
    await excludeCandidates(f.db, { candidateIds: [item.businessLicenseId!], category: "POLICY", note: "옛 제외", actorUserId: f.actorUserId, now });
    const seen = await f.version(item.id);
    await f.exclude(item.id);
    await expect(f.restore(item.id, { expectedVersions: { [item.id]: seen } })).resolves.toEqual({ restored: [], skipped: [{ workItemId: item.id, code: "STALE_WORK_ITEM" }] });
    expect(await f.items(item.businessLicenseId!)).toEqual([expect.objectContaining({ id: item.id, status: "EXCLUDED" })]);
  });

  it("records only one administrator when two free the same blocked candidate at once", async () => {
    const f = await setup();
    const item = await f.candidate(`동시에 푼 식당 ${f.suffix}`);
    await excludeCandidates(f.db, { candidateIds: [item.businessLicenseId!], category: "POLICY", note: "옛 제외", actorUserId: f.actorUserId, now });
    const both = await Promise.all([f.restore(item.id), f.restore(item.id)]);
    expect(both.flatMap((result) => result.restored)).toEqual([item.id]);
    expect(both.flatMap((result) => result.skipped)).toEqual([{ workItemId: item.id, code: "REVIEW_NOT_EXCLUDED" }]);
    expect(await f.db.query.adminAuditLogs.findMany({ where: and(
      eq(adminAuditLogs.targetId, item.businessLicenseId!), eq(adminAuditLogs.action, "RESTORE_CANDIDATE_EXCLUSION"),
    ) })).toHaveLength(1);
  });

  it("keeps an intake item excluded, because a new item would lose the link that guards publishing", async () => {
    const f = await setup();
    const name = `반입 식당 ${f.suffix}`;
    const item = await f.candidate(name);
    const subject = { name, address: "광주광역시 동구 예술길 1 (동명동)", latitude: 35.15, longitude: 126.92 };
    const intake = JSON.stringify({ format: "retaste-place-intake-v1", label: "합성 반입", rows: [{
      ...subject, position: 1, neighborhood: "동명동", categoryLabel: "양식", categorySlug: "western-general", kind: "DINING",
      source: "SHARED_MAP", selection: "CANDIDATE", reason: null, note: null, photo: "NOT_SUPPLIED",
    }] });
    const hash = (value: string) => createHash("sha256").update(value).digest("hex");
    const enrollment = JSON.stringify({ format: "retaste-intake-enrollment-v1", intakeSha256: hash(intake), entries: [
      { mode: "LINK", position: 1, workItemId: item.id, licenseId: item.businessLicenseId, stageVersion: 0, subject },
    ] });
    await enrollPrivatePlaceIntake(env.DB, intake, enrollment, { actorUserId: f.actorUserId, approvedPlanSha256: hash(enrollment) });
    await f.exclude(item.id);
    await expect(f.restore(item.id)).resolves.toEqual({ restored: [], skipped: [{ workItemId: item.id, code: "RESTORE_INTAKE_LINKED" }] });
    expect(await f.items(item.businessLicenseId!)).toHaveLength(1);
  });

  it("shows why an older candidate is blocked even when no note was left", async () => {
    const f = await setup();
    const name = `메모 없는 식당 ${f.suffix}`;
    const item = await f.candidate(name);
    await excludeCandidates(f.db, { candidateIds: [item.businessLicenseId!], category: "BAD_OR_DUPLICATE_DATA", note: "", actorUserId: f.actorUserId, now });
    expect(await f.excludedList(name)).toEqual([expect.objectContaining({
      workItemId: item.id, blockCodes: ["ACTIVE_EXCLUSION"], exclusion: { note: "중복·잘못된 데이터", at: now },
    })]);
  });

  it("does not ask for evidence on an excluded item", async () => {
    const f = await setup();
    const { item } = await f.place(`근거 없는 장소 ${f.suffix}`);
    await f.db.update(placeReviewWorkItems).set({ stage: "NAVER_VERIFICATION" }).where(eq(placeReviewWorkItems.id, item.id));
    await f.exclude(item.id);
    expect(await f.excludedList(item.id)).toEqual([expect.objectContaining({ workItemId: item.id, blockCodes: ["ADMIN_REVIEW_EXCLUDE"] })]);
  });

  it("fills a page of 100 within the 100 parameters D1 allows", async () => {
    const f = await setup();
    const [first, ...rest] = Array.from({ length: 101 }, (_, index) => `full-page-${f.suffix}-${index}`).flatMap((id) => [
      f.db.insert(places).values({
        id, slug: id, name: `가득 찬 쪽 ${f.suffix}`, status: "DRAFT", address: "광주광역시 동구 서석로 1", neighborhood: "서석동",
        latitude: 35.146, longitude: 126.923, searchText: id, createdAt: now, updatedAt: now,
      }),
      f.db.insert(placeReviewWorkItems).values(newReviewWorkItemValues({ placeId: id, sourceKind: "PLACE_SUGGESTION", now })),
    ]);
    await f.db.batch([first!, ...rest]);
    const page = async (status: "pending" | "excluded") =>
      (await listPlaceReviewWorkItems(f.db, { step: 1, page: 1, pageSize: 100, status, region: null, query: f.suffix })).rows.length;
    expect(await page("pending")).toBe(100);
    await env.DB.prepare("UPDATE place_review_work_items SET status='EXCLUDED' WHERE place_id LIKE ?").bind(`full-page-${f.suffix}-%`).run();
    expect(await page("excluded")).toBe(100);
  });

  it("lists only the latest exclusion of a subject, an administrator's before automatic ones", async () => {
    const f = await setup();
    const tag = f.suffix.slice(0, 8);
    const manual = await f.candidate(`목록 식당 ${tag}`);
    const automatic = await f.candidate(`파리바게뜨 목록 식당 ${tag}점`);
    await f.db.update(placeReviewWorkItems).set({ updatedAt: "2027-01-03T10:00:00.000Z" }).where(eq(placeReviewWorkItems.id, automatic.id));
    const { item: older } = await f.place(`예전 자동 제외 목록 식당 ${tag}`);
    await f.db.update(placeReviewWorkItems).set({ status: "EXCLUDED", holdCode: "AUTO_NON_FOOD", updatedAt: "2027-01-04T10:00:00.000Z" }).where(eq(placeReviewWorkItems.id, older.id));
    await f.exclude(manual.id);
    await f.restore(manual.id);
    const again = (await f.items(manual.businessLicenseId!)).find((row) => row.status === "ACTIVE")!;
    await f.exclude(again.id, later);

    const rows = await f.excludedList(`목록 식당 ${tag}`);
    expect(rows.map((row) => [row.workItemId, ...row.blockCodes])).toEqual([
      [again.id, "ADMIN_REVIEW_EXCLUDE"], [older.id, "ACTIVE_EXCLUSION"], [automatic.id, "AUTO_LOCAL_DINING_EXCLUSION"],
    ]);
  });
});
