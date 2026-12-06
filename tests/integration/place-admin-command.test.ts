import { env } from "cloudflare:workers";
import { eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { createDb } from "../../app/db/client.server";
import { adminAuditLogs, businessLicenses, categories, placeCorrectionRequests, placeReviewDuplicateResolutions, placeReviewWorkItems, placeRevisions, placeSourceLinks, places } from "../../app/db/schema";
import { syncPublicDataBatch } from "../../app/features/candidates/sync.server";
import { prepareAdminOperation } from "../../app/features/operations/admin-operation.server";
import { LOCAL_DINING_POLICY_VERSION } from "../../app/features/places/local-dining-policy";
import { confirmLocalDiningReview } from "../../app/features/places/local-dining-review.server";
import { commitPlaceAdminOperation, getPlaceAdminOperation, preparePlaceAdminOperation } from "../../app/features/places/place-admin.server";
import { applyPlaceCorrection, createPlaceCorrectionRequest, transitionPlaceCorrection, verifyPlaceCorrectionRequest } from "../../app/features/places/place-correction.server";
import { runAutoReviewPipeline } from "../../app/features/places/place-review-auto-pipeline.server";
import { confirmReviewItemCategories } from "../../app/features/places/place-review-category.server";
import { approveManualReviewEvidence } from "../../app/features/places/place-review-naver.server";
import { publishReviewedPlaces } from "../../app/features/places/place-review-publication.server";
import { listPlaceReviewWorkItems } from "../../app/features/places/place-review-query.server";
import { advancePlaceReviewWorkItems, newReviewWorkItemValues } from "../../app/features/places/place-review-work-items.server";
import { resolvePlaceLivenessCase } from "../../app/features/places/place-revalidation.server";
import { getPlaceBySlug, listPlaces, listRecommendationCandidates } from "../../app/features/places/place.server";
import { getPublicReviewerVisits } from "../../app/features/ratings/reviewer-moderation.server";
import { getReviewerPhotoPreview } from "../../app/features/ratings/reviewer-photo-access.server";
import { loader as photoLoader } from "../../app/routes/reviewer-photo";
import { getStudentSubject } from "../../app/features/students/subjects.server";
import { seedApprovedReviewerVote } from "./reviewer-public-fixtures";

const now = "2026-11-14T09:00:00.000Z";
const reason = "합성 관리 변경 사유";
const diningReason = "현장에서 좌석과 식사 제공을 확인했으며 독립적으로 운영하는 지역 식당입니다.";
const db = createDb(env.DB);

async function user(role: "USER" | "ADMIN" = "USER") {
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO users(id,email,display_name,role,email_verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .bind(id, `${id}@example.test`, "private-display-name", role, now, now, now).run();
  return id;
}

async function admin(fresh = true) {
  const actorUserId = await user("ADMIN"), sessionId = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)")
    .bind(sessionId, actorUserId, "2099-01-01T00:00:00.000Z", now).run();
  if (fresh) await env.DB.prepare("INSERT INTO admin_session_assurances(session_id,actor_user_id,method,verified_at,expires_at) VALUES(?,?,'PASSWORD',?,?)")
    .bind(sessionId, actorUserId, now, "2026-11-14T09:10:00.000Z").run();
  return { actorUserId, sessionId, now };
}

async function place(status: "PUBLISHED" | "HIDDEN" = "PUBLISHED") {
  const id = crypto.randomUUID(), name = `합성 식당 ${id}`;
  await db.insert(places).values({ id, slug: id, name, status, address: "광주광역시 동구 동명로 10 (동명동)",
    neighborhood: "동명동", latitude: 35.15, longitude: 126.92, searchText: name, createdAt: now, updatedAt: now });
  return id;
}

async function closureRequest(placeId: string, options: { verified?: boolean; type?: "CLOSED" | "RIGHTS" } = {}) {
  const requestId = crypto.randomUUID();
  await db.insert(placeCorrectionRequests).values({
    id: requestId, placeId, requesterEmail: "correction-requester@example.test", requesterRelation: "방문자",
    requestType: options.type ?? "CLOSED", status: options.verified === false ? "PENDING_VERIFICATION" : "SUBMITTED",
    verifiedAt: options.verified === false ? null : now, requestedChangesJson: '{"status":"HIDDEN"}',
    evidenceNote: "합성 폐업 확인 근거", createdAt: now, updatedAt: now,
  });
  return { requestId, expectedUpdatedAt: now };
}

async function publication(actorUserId: string, kind: "PLACE" | "LICENSE" = "PLACE") {
  const categoryId = crypto.randomUUID();
  await db.insert(categories).values({ id: categoryId, slug: categoryId, name: "한식", emoji: "🍚", sortOrder: 0, createdAt: now, updatedAt: now });
  const id = kind === "PLACE" ? await place("HIDDEN") : crypto.randomUUID();
  if (kind === "LICENSE") await db.insert(businessLicenses).values({
    id, sourceType: "GENERAL_RESTAURANT", sourceManagementNo: id, businessName: `지역식당 ${id}`, businessSubtype: "한식",
    salesStatusCode: "01", salesStatusName: "영업/정상", detailStatusCode: "01", detailStatusName: "영업", normalizedStatus: "OPEN",
    roadAddress: "광주광역시 동구 동명로 10 (동명동)", latitude: 35.15, longitude: 126.92, regionCode: "GWANGJU", sourceUpdatedAt: now,
    rawPayload: "{}", reviewStatus: "PENDING", firstSeenAt: now, lastSeenAt: now, createdAt: now, updatedAt: now,
  });
  const item = newReviewWorkItemValues(kind === "PLACE" ? { placeId: id, sourceKind: "PLACE_SUGGESTION", now } : { businessLicenseId: id, sourceKind: "PUBLIC_DATA", now });
  await db.insert(placeReviewWorkItems).values({ ...item, stage: "CATEGORY_CONFIRMATION", selectedCategoryId: categoryId });
  await confirmLocalDiningReview(db, { workItemIds: [item.id], expectedVersions: { [item.id]: 0 }, actorUserId, reason: diningReason, confirmed: true, now });
  await db.update(placeReviewWorkItems).set({ stage: "FINAL_APPROVAL" }).where(eq(placeReviewWorkItems.id, item.id));
  return { id, workItemId: item.id, categoryId };
}

async function enrollIntake(actorUserId: string, workItemId: string, mode: "CREATE" | "LINK",
  subject: { name: string; address: string; latitude: number; longitude: number }, region: "GWANGJU" | "JEONBUK") {
  const batchId = (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO place_intake_batches VALUES(?,'합성 장소 반입',1,'STAGING',?)").bind(batchId, now),
    env.DB.prepare(`INSERT INTO place_intake_entries
      (batch_id,position,name,address,neighborhood,latitude,longitude,category_slug,kind,source,region_code,selection,photo)
      VALUES(?,1,?,?,'합성동',?,?,'cafe','CAFE','USER_SUPPLIED',?,'CANDIDATE','NOT_SUPPLIED')`)
      .bind(batchId, subject.name, subject.address, subject.latitude, subject.longitude, region),
    env.DB.prepare("UPDATE place_intake_batches SET state='READY' WHERE id=?").bind(batchId),
    env.DB.prepare("INSERT INTO place_intake_review_links VALUES(?,1,?,?,?,?,?,?,?,?)")
      .bind(batchId, workItemId, mode, actorUserId, now, subject.name, subject.address, subject.latitude, subject.longitude),
  ]);
}

async function intakeDraft(actorUserId: string, region: "GWANGJU" | "JEONBUK" = "JEONBUK") {
  const id = crypto.randomUUID(), categoryId = crypto.randomUUID();
  const subject = { name: `합성 카페 ${id}`, ...(region === "JEONBUK"
    ? { address: "전북특별자치도 전주시 완산구 합성로 10", latitude: 35.81, longitude: 127.14 }
    : { address: "광주광역시 동구 합성로 10", latitude: 35.15, longitude: 126.92 }) };
  const item = newReviewWorkItemValues({ placeId: id, sourceKind: "PLACE_SUGGESTION", now });
  await db.insert(categories).values({ id: categoryId, slug: categoryId, name: "카페", emoji: "☕", sortOrder: 0, createdAt: now, updatedAt: now });
  await db.insert(places).values({ id, slug: id, ...subject, status: "DRAFT", neighborhood: "합성동",
    searchText: subject.name, createdAt: now, updatedAt: now });
  await db.insert(placeReviewWorkItems).values(item);
  await enrollIntake(actorUserId, item.id, "CREATE", subject, region);
  return { id, workItemId: item.id, categoryId, subject };
}

async function advancePublicationReview(actorUserId: string, target: { workItemId: string; categoryId: string }) {
  const { workItemId, categoryId } = target;
  const input = { workItemIds: [workItemId], actorUserId, now };
  const versions = async () => ({ [workItemId]: Number((await workItemRow(workItemId))?.stage_version) });
  const advance = async (expectedStage: Parameters<typeof advancePlaceReviewWorkItems>[1]["expectedStage"]) => {
    const result = await advancePlaceReviewWorkItems(db, { ...input, expectedStage, expectedVersions: await versions() });
    expect(result).toEqual({ advanced: [workItemId], skipped: [] });
  };
  await advance("SOURCE_REVIEW");
  await approveManualReviewEvidence(db, { workItemId, expectedStageVersion: (await versions())[workItemId]!, actorUserId, reason: diningReason, now });
  await confirmLocalDiningReview(db, { ...input, expectedVersions: await versions(), reason: diningReason, confirmed: true });
  expect(await confirmReviewItemCategories(db, { actorUserId, now, selections: [{ workItemId, categoryId, reason: "" }] }))
    .toMatchObject({ confirmed: [workItemId], skipped: [] });
  await advance("DUPLICATE_REVIEW");
  return (await versions())[workItemId]!;
}

async function mergeFixture() {
  const sourcePlaceId = await place(), targetPlaceId = await place(), userId = await user(), eventId = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO vote_events(id,place_id,user_id,value,event_type,source,created_at) VALUES(?,?,?,1,'CREATE','GENERAL',?)")
    .bind(eventId, sourcePlaceId, userId, now).run();
  await env.DB.prepare("INSERT INTO current_votes(place_id,user_id,event_id,value,updated_at) VALUES(?,?,?,1,?)")
    .bind(sourcePlaceId, userId, eventId, now).run();
  await env.DB.prepare("INSERT INTO saved_places(user_id,place_id,created_at) VALUES(?,?,?)").bind(userId, sourcePlaceId, now).run();
  return { sourcePlaceId, targetPlaceId, userId, eventId };
}

async function placeRow(id: string) {
  return env.DB.prepare("SELECT * FROM places WHERE id=?").bind(id).first();
}

async function workItemRow(id: string) {
  return env.DB.prepare("SELECT * FROM place_review_work_items WHERE id=?").bind(id).first();
}

async function receiptCount(operationId: string) {
  return env.DB.prepare("SELECT count(*) AS n FROM admin_operation_commits WHERE operation_id=?").bind(operationId).first<number>("n");
}

async function auditCount(operationId: string) {
  return env.DB.prepare("SELECT count(*) AS n FROM admin_audit_logs WHERE action='ADMIN_OPERATION_COMMITTED' AND target_type='ADMIN_OPERATION' AND target_id=?")
    .bind(operationId).first<number>("n");
}

async function expectPending(operationId: string) {
  expect(await receiptCount(operationId)).toBe(0);
  expect(await auditCount(operationId)).toBe(0);
  expect(await env.DB.prepare("SELECT status FROM admin_operations WHERE id=?").bind(operationId).first("status")).toBe("PENDING");
}

describe("single-place administrative operations", () => {
  it("recalls one approved place across public discovery, visits and direct photos only after confirmation", async () => {
    const actor = await admin(), placeId = await place(), reviewerId = await user();
    await env.DB.prepare("UPDATE users SET role='REVIEWER' WHERE id=?").bind(reviewerId).run();
    const eventId = crypto.randomUUID();
    const { reviewId } = await seedApprovedReviewerVote(db, { reviewerId, placeId, eventId, value: 1, now, withPhoto: true });
    const photoId = `photo-${eventId}`, objectKey = `reviews/${reviewId}/fixture.jpg`;
    await env.REVIEW_PHOTOS.put(objectKey, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    const publicPhoto = () => photoLoader({ request: new Request(`https://fixture.test/review-photos/${photoId}`), params: { photoId } } as never);
    const detailStatus = async () => {
      try { await getPlaceBySlug(db, placeId); return 200; }
      catch (error) { if (error instanceof Response) return error.status; throw error; }
    };
    const discovery = async () => ({
      detail: await detailStatus(),
      search: (await listPlaces(db, { query: placeId })).map(row => row.id),
      candidates: (await listRecommendationCandidates(db, { query: placeId })).map(row => row.id),
      visits: (await getPublicReviewerVisits(db, reviewerId)).map(row => row.id),
      photoStatus: (await publicPhoto()).status,
    });
    const visible = { detail: 200, search: [placeId], candidates: [placeId], visits: [reviewId], photoStatus: 200 };
    expect(await discovery()).toEqual(visible);
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "RECALL", placeId, reason } });
    expect(await discovery()).toEqual(visible);
    await commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId });
    expect(await discovery()).toEqual({ detail: 404, search: [], candidates: [], visits: [], photoStatus: 404 });
    expect(await getReviewerPhotoPreview(db, { photoId, actorUserId: reviewerId })).toMatchObject({ id: photoId });
    expect(await env.REVIEW_PHOTOS.head(objectKey)).toBeTruthy();
    expect(await env.DB.prepare("SELECT status FROM reviewer_visit_reviews WHERE id=?").bind(reviewId).first("status")).toBe("APPROVED");
  });

  it("keeps an enrolled Jeonbuk draft private through all review stages until a confirmed B09 publication", async () => {
    const actor = await admin(), target = await intakeDraft(actor.actorUserId);
    const queue = { step: 1, page: 1, pageSize: 25, status: "pending", region: null } as const;
    const pending = await listPlaceReviewWorkItems(db, { ...queue, query: target.subject.name.toUpperCase() });
    expect(pending.rows).toMatchObject([{ workItemId: target.workItemId, intakeMode: "CREATE", region: "JEONBUK", placeStatus: "DRAFT" }]);
    const byId = await listPlaceReviewWorkItems(db, { ...queue, query: target.workItemId });
    expect(byId.rows).toMatchObject([{ workItemId: target.workItemId }]);
    expect((await listPlaceReviewWorkItems(db, { ...queue, query: "합성%카페" })).rows).toEqual([]);
    await expect(getStudentSubject(db, "PLACE", target.workItemId, now)).rejects.toThrow("STUDENT_TARGET_UNAVAILABLE");
    const expectedVersion = await advancePublicationReview(actor.actorUserId, target);
    const legacy = await publishReviewedPlaces(db, { ...actor, workItemIds: [target.workItemId], expectedVersions: { [target.workItemId]: expectedVersion } });
    expect(legacy).toEqual({ published: [], skipped: [{ workItemId: target.workItemId, code: "PUBLISH_CONFIRM_REQUIRED" }] });
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "PUBLISH", workItemId: target.workItemId, expectedVersion, reason: "" } });
    await expect(getPlaceBySlug(db, target.id)).rejects.toMatchObject({ status: 404 });
    expect(await listPlaces(db, { query: target.id.slice(-12) })).toEqual([]);
    const committed = await commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId });
    expect(committed.result).toMatchObject({ appliedCount: 1, targetId: target.id });
    expect(await getPlaceBySlug(db, target.id)).toMatchObject({ id: target.id, address: target.subject.address });
    expect(await listPlaces(db, { query: target.id.slice(-12) })).toMatchObject([{ id: target.id }]);
  });

  it("blocks an enrolled draft if new dining evidence confirms a different address", async () => {
    const actor = await admin(), target = await intakeDraft(actor.actorUserId);
    const expectedVersion = await advancePublicationReview(actor.actorUserId, target);
    const command = { change: "PUBLISH" as const, workItemId: target.workItemId, expectedVersion, reason: "" };
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command });
    await db.update(places).set({ address: target.subject.address.replace("10", "12") }).where(eq(places.id, target.id));
    await confirmLocalDiningReview(db, { ...actor, workItemIds: [target.workItemId], expectedVersions: { [target.workItemId]: expectedVersion }, reason: diningReason, confirmed: true });
    await expect(commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId })).rejects.toThrow("ADMIN_OPERATION_CONFLICT");
    await expect(preparePlaceAdminOperation(env.DB, { ...actor, command: { ...command, expectedVersion: expectedVersion + 1 } }))
      .rejects.toThrow("PLACE_ADMIN_NOT_ELIGIBLE");
    await expectPending(prepared.operationId);
    await expect(getPlaceBySlug(db, target.id)).rejects.toMatchObject({ status: 404 });
  });

  it("publishes an enrolled draft with an authorized unit correction and preserves the archive and link", async () => {
    const actor = await admin(), target = await intakeDraft(actor.actorUserId);
    const link = env.DB.prepare("SELECT * FROM place_intake_review_links WHERE work_item_id=?").bind(target.workItemId);
    const originalLink = (await link.first<{ batch_id: string; position: number }>())!;
    const archive = env.DB.prepare("SELECT * FROM place_intake_entries WHERE batch_id=? AND position=?").bind(originalLink.batch_id, originalLink.position);
    const originalEntry = await archive.first();
    const address = `${target.subject.address}, 2호`, revisionId = crypto.randomUUID(), approvedPlanSha256 = "f".repeat(64);
    const afterJson = JSON.stringify({ address, batchId: originalLink.batch_id, position: originalLink.position, unit: 2, approvedPlanSha256 });
    await db.update(places).set({ address }).where(eq(places.id, target.id));
    await db.insert(placeRevisions).values({ id: revisionId, placeId: target.id, actorUserId: actor.actorUserId,
      action: "CORRECTION", sourceType: "INTAKE_UNIT_CORRECTION", sourceId: target.workItemId, reason, createdAt: now,
      beforeJson: JSON.stringify({ address: target.subject.address }), afterJson });
    const expectedVersion = await advancePublicationReview(actor.actorUserId, target);
    const ordinary = { change: "PUBLISH" as const, workItemId: target.workItemId, expectedVersion, reason: "" };
    const command = { ...ordinary, intakeUnitCorrection: { revisionId, approvedPlanSha256 } };
    const correction = await db.select().from(placeRevisions).where(eq(placeRevisions.id, revisionId));
    await expect(preparePlaceAdminOperation(env.DB, { ...actor, command: ordinary })).rejects.toThrow("PLACE_ADMIN_NOT_ELIGIBLE");
    const otherActor = await admin();
    await expect(preparePlaceAdminOperation(env.DB, { ...otherActor, command })).rejects.toThrow("PLACE_ADMIN_NOT_ELIGIBLE");
    await expect(preparePlaceAdminOperation(env.DB, { ...actor, command: { ...command, intakeUnitCorrection: { revisionId, approvedPlanSha256: "0".repeat(64) } } }))
      .rejects.toThrow("PLACE_ADMIN_NOT_ELIGIBLE");
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command });
    const input = { ...actor, operationId: prepared.operationId };
    expect(await getPlaceAdminOperation(env.DB, input)).toMatchObject({ status: "PENDING", stale: false,
      targets: [{ id: target.id, address, status: "DRAFT", afterStatus: "PUBLISHED" }] });
    await expect(getPlaceBySlug(db, target.id)).rejects.toMatchObject({ status: 404 });

    await db.update(placeRevisions).set({ reason: "변경된 합성 정정 이력" }).where(eq(placeRevisions.id, revisionId));
    expect(await getPlaceAdminOperation(env.DB, input)).toMatchObject({ status: "PENDING", stale: true });
    await expect(commitPlaceAdminOperation(env.DB, input)).rejects.toThrow("ADMIN_OPERATION_CONFLICT");
    await expectPending(prepared.operationId);
    await db.update(placeRevisions).set({ reason }).where(eq(placeRevisions.id, revisionId));

    expect(await commitPlaceAdminOperation(env.DB, input)).toMatchObject({ result: { change: "PUBLISH", targetId: target.id } });
    expect(await getPlaceAdminOperation(env.DB, input)).toMatchObject({ status: "COMMITTED", targets: [{ id: target.id, address, status: "PUBLISHED" }] });
    expect(await getPlaceBySlug(db, target.id)).toMatchObject({ id: target.id, address });
    expect(await archive.first()).toEqual(originalEntry);
    expect(await link.first()).toEqual(originalLink);
    expect(await db.select().from(placeRevisions).where(eq(placeRevisions.placeId, target.id))).toEqual(correction);
  });

  it("routes an enrolled public-license item through B09 and retains its original public-data source", async () => {
    const actor = await admin(), target = await publication(actor.actorUserId, "LICENSE");
    const subject = { name: `지역식당 ${target.id}`, address: "광주광역시 동구 동명로 10 (동명동)", latitude: 35.15, longitude: 126.92 };
    await enrollIntake(actor.actorUserId, target.workItemId, "LINK", subject, "GWANGJU");
    expect(await getStudentSubject(db, "PLACE", target.workItemId, now)).toMatchObject({ registrationReady: true });
    expect(await publishReviewedPlaces(db, { ...actor, workItemIds: [target.workItemId], expectedVersions: { [target.workItemId]: 1 } }))
      .toEqual({ published: [], skipped: [{ workItemId: target.workItemId, code: "PUBLISH_CONFIRM_REQUIRED" }] });
    const command = { change: "PUBLISH" as const, workItemId: target.workItemId, expectedVersion: 1, reason: "" };
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command });
    expect(await listPlaces(db, { query: target.id.slice(-12) })).toEqual([]);
    const committed = await commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId });
    expect(await listPlaces(db, { query: target.id.slice(-12) })).toMatchObject([{ id: committed.result.targetId }]);
    expect(await workItemRow(target.workItemId)).toMatchObject({ source_kind: "PUBLIC_DATA", business_license_id: target.id, status: "COMPLETED" });
  });

  it("keeps the same public source linked from reimport through B09 publication and S07 correction", async () => {
    const actor = await admin();
    const { actorUserId } = actor;
    const sourceManagementNo = crypto.randomUUID();
    const suffix = sourceManagementNo.slice(-12);
    const firstName = `합성원수집-${suffix}`;
    const importedName = `합성재반입-${suffix}`;
    const correctedName = `합성상호정정-${suffix}`;
    const address = "광주광역시 동구 합성검증로 34 (동명동)";
    const sync = (businessName: string, sourceDate: string, runAt: string) => syncPublicDataBatch(db, {
      serviceKey: "synthetic", sourceType: "GENERAL_RESTAURANT", addressField: "ROAD_NM_ADDR", maxPages: 1, now: runAt,
      fetcher: async () => Response.json({
        response: { header: { resultCode: "0" }, body: { totalCount: 1, items: { item: [{
          MNG_NO: sourceManagementNo, BPLC_NM: businessName, ROAD_NM_ADDR: address, BZSTAT_SE_NM: "한식",
          SALS_STTS_CD: "01", SALS_STTS_NM: "영업/정상", DTL_SALS_STTS_CD: "01", DTL_SALS_STTS_NM: "영업",
          CRD_INFO_X: 191724, CRD_INFO_Y: 183438, LAST_MDFCN_PNT: sourceDate,
        }] } } },
      }),
    });
    const sourceRows = () => db.select().from(businessLicenses).where(eq(businessLicenses.sourceManagementNo, sourceManagementNo));
    const firstAt = "2026-11-12T09:00:00.000Z";
    const first = await sync(firstName, "2026-11-12", firstAt);
    expect(first.run).toMatchObject({ status: "COMPLETED", fetchedCount: 1, insertedCount: 1, updatedCount: 0 });
    const [source] = await sourceRows();
    expect(source).toMatchObject({ businessName: firstName, roadAddress: address, regionCode: "GWANGJU", normalizedStatus: "OPEN" });
    const licenseId = source!.id;
    const reviewRows = () => db.select().from(placeReviewWorkItems).where(eq(placeReviewWorkItems.businessLicenseId, licenseId));
    const linkRows = () => db.select().from(placeSourceLinks).where(eq(placeSourceLinks.businessLicenseId, licenseId));
    const [initialReview] = await reviewRows();
    expect(initialReview).toMatchObject({ sourceKind: "PUBLIC_DATA", status: "ACTIVE", stage: "SOURCE_REVIEW", stageVersion: 0 });
    expect(await listPlaces(db, { query: suffix })).toEqual([]);

    const secondAt = "2026-11-13T09:00:00.000Z";
    const second = await sync(importedName, "2026-11-13", secondAt);
    expect(second.runId).not.toBe(first.runId);
    expect(second.run).toMatchObject({ status: "COMPLETED", fetchedCount: 1, insertedCount: 0, updatedCount: 1 });
    expect(await sourceRows()).toEqual([expect.objectContaining({
      id: licenseId, businessName: importedName, firstSeenAt: firstAt, createdAt: firstAt, lastSeenAt: secondAt, sourceUpdatedAt: "2026-11-13",
    })]);
    expect(await reviewRows()).toEqual([initialReview]);
    expect(await listPlaces(db, { query: suffix })).toEqual([]);

    const workItemId = initialReview!.id;
    const categoryId = crypto.randomUUID();
    await db.insert(categories).values({ id: categoryId, slug: categoryId, name: "한식", emoji: "🍚", sortOrder: 0, createdAt: now, updatedAt: now });
    const expectedVersion = await advancePublicationReview(actorUserId, { workItemId, categoryId });
    const prepared = await preparePlaceAdminOperation(env.DB, {
      ...actor, command: { change: "PUBLISH", workItemId, expectedVersion, reason },
    });
    const operation = { ...actor, operationId: prepared.operationId };
    expect(await getPlaceAdminOperation(env.DB, operation)).toMatchObject({ status: "PENDING", change: "PUBLISH" });
    expect(await listPlaces(db, { query: suffix })).toEqual([]);
    expect(await linkRows()).toEqual([]);
    const committed = await commitPlaceAdminOperation(env.DB, operation);
    const placeId = committed.result.targetId;
    expect(committed.result).toMatchObject({ change: "PUBLISH", appliedCount: 1 });
    expect(await receiptCount(prepared.operationId)).toBe(1);
    expect(await auditCount(prepared.operationId)).toBe(1);
    expect(await reviewRows()).toEqual([expect.objectContaining({ id: workItemId, sourceKind: "PUBLIC_DATA", status: "COMPLETED" })]);
    expect(await listPlaces(db, { query: suffix })).toMatchObject([{ id: placeId, name: importedName, address }]);
    const publishedPlace = await db.query.places.findFirst({ where: eq(places.id, placeId) });
    const slug = publishedPlace!.slug;
    expect(await getPlaceBySlug(db, slug)).toMatchObject({ id: placeId, name: importedName, address });
    const publishedLink = await linkRows();
    expect(publishedLink).toEqual([expect.objectContaining({ placeId, businessLicenseId: licenseId, isPrimary: true })]);
    const approvedSource = await sourceRows();
    expect(approvedSource).toEqual([expect.objectContaining({
      id: licenseId, businessName: importedName, reviewStatus: "APPROVED", reviewedBy: actorUserId,
    })]);

    const requestId = crypto.randomUUID();
    const submittedAt = "2026-11-14T09:01:00.000Z";
    const verifiedAt = "2026-11-14T09:02:00.000Z";
    const reviewAt = "2026-11-14T09:03:00.000Z";
    const appliedAt = "2026-11-14T09:04:00.000Z";
    const reviewReason = "합성 정정 근거 검토";
    const correctionReason = "합성 영업 상호 확인";
    const { token } = await createPlaceCorrectionRequest(db, {
      id: requestId, placeId, requesterUserId: null, requesterEmail: `${requestId}@example.test`, requesterRelation: "방문자",
      requestType: "INFORMATION", requestedChanges: { name: correctedName }, evidenceNote: "합성 상호 정정 근거", now: new Date(submittedAt),
    });
    const correction = { requestId, actorUserId, reason: correctionReason, preservePublicationState: true };
    await expect(applyPlaceCorrection(db, { ...correction, now: submittedAt, expectedUpdatedAt: submittedAt })).rejects.toThrow("CORRECTION_NOT_APPLICABLE");
    expect(await getPlaceBySlug(db, slug)).toMatchObject({ id: placeId, name: importedName });
    await expect(verifyPlaceCorrectionRequest(db, { token, now: new Date(verifiedAt) })).resolves.toEqual({ id: requestId });
    await transitionPlaceCorrection(db, { requestId, actorUserId, status: "REVIEWING", reason: reviewReason, now: reviewAt, expectedUpdatedAt: verifiedAt });
    expect(await getPlaceBySlug(db, slug)).toMatchObject({ id: placeId, name: importedName });
    await applyPlaceCorrection(db, { ...correction, now: appliedAt, expectedUpdatedAt: reviewAt });

    expect(await db.query.placeCorrectionRequests.findFirst({ where: eq(placeCorrectionRequests.id, requestId) })).toMatchObject({
      placeId, status: "APPLIED", verifiedAt, verificationTokenHash: null, reviewedBy: actorUserId, reviewedAt: appliedAt, adminResponse: correctionReason,
    });
    expect(await getPlaceBySlug(db, slug)).toMatchObject({ id: placeId, name: correctedName, address });
    expect(await listPlaces(db, { query: suffix })).toMatchObject([{ id: placeId, name: correctedName, address }]);
    expect(await listPlaces(db, { query: importedName })).toEqual([]);
    expect(await sourceRows()).toEqual(approvedSource);
    expect(await linkRows()).toEqual(publishedLink);

    const revisions = await db.select().from(placeRevisions).where(eq(placeRevisions.sourceId, requestId));
    expect(revisions).toEqual([expect.objectContaining({
      placeId, actorUserId, action: "CORRECTION", sourceType: "CORRECTION_REQUEST", reason: correctionReason, createdAt: appliedAt,
    })]);
    const revision = revisions[0]!;
    expect(JSON.parse(revision.beforeJson!)).toMatchObject({ id: placeId, name: importedName, status: "PUBLISHED" });
    expect(JSON.parse(revision.afterJson)).toMatchObject({ changedFields: { name: correctedName }, publicationState: "PRESERVED" });

    const audits = await db.select().from(adminAuditLogs).where(inArray(adminAuditLogs.targetId, [placeId, requestId, workItemId]));
    expect(audits).toEqual(expect.arrayContaining([
      expect.objectContaining({ actorUserId, action: "PLACE_REVIEW_CONFIRM_LOCAL_DINING", targetId: workItemId, createdAt: now }),
      expect.objectContaining({ actorUserId, action: "PLACE_REVIEW_PUBLISH", targetId: placeId, beforeState: "REVIEWED", afterState: "PUBLISHED", createdAt: now }),
      expect.objectContaining({ actorUserId, action: "TRANSITION_PLACE_CORRECTION", targetId: requestId, createdAt: reviewAt }),
      expect.objectContaining({ actorUserId, action: "APPLY_PLACE_CORRECTION", targetId: placeId, beforeState: revision.beforeJson, afterState: revision.afterJson, createdAt: appliedAt }),
    ]));
    const diningAudit = audits.find((audit) => audit.action === "PLACE_REVIEW_CONFIRM_LOCAL_DINING")!;
    expect(JSON.parse(diningAudit.afterState!)).toMatchObject({ policyVersion: LOCAL_DINING_POLICY_VERSION, reason: diningReason });
  });

  it("keeps newly enrolled drafts out of scheduled NAVER lookups while continuing public-license verification", async () => {
    const actor = await admin(), created = await intakeDraft(actor.actorUserId, "GWANGJU"), linked = await publication(actor.actorUserId, "LICENSE");
    const subject = { name: `지역식당 ${linked.id}`, address: "광주광역시 동구 동명로 10 (동명동)", latitude: 35.15, longitude: 126.92 };
    await enrollIntake(actor.actorUserId, linked.workItemId, "LINK", subject, "GWANGJU");
    await db.update(placeReviewWorkItems).set({ stage: "NAVER_VERIFICATION" }).where(eq(placeReviewWorkItems.id, linked.workItemId));
    const queries: string[] = [];
    await runAutoReviewPipeline(db, { now, confidentAdvanceEnabled: true, naverAdapter: {
      async search(request) { queries.push(request.businessName); return []; },
    } });
    expect(queries).toContain(subject.name);
    expect(queries).not.toContain(created.subject.name);
    expect(await workItemRow(created.workItemId)).toMatchObject({ stage: "NAVER_VERIFICATION", manual_evidence_reason: null });
    expect(await placeRow(created.id)).toMatchObject({ status: "DRAFT" });
  });

  it("previews without publication and commits one durable result that replays", async () => {
    const actor = await admin(), target = await publication(actor.actorUserId);
    const beforePlace = await placeRow(target.id), beforeWorkItem = await workItemRow(target.workItemId);
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "PUBLISH", workItemId: target.workItemId, reason: "" } });
    const input = { ...actor, operationId: prepared.operationId };
    expect(await getPlaceAdminOperation(env.DB, input)).toMatchObject({ status: "PENDING", change: "PUBLISH" });
    expect(await placeRow(target.id)).toEqual(beforePlace);
    expect(await workItemRow(target.workItemId)).toEqual(beforeWorkItem);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM place_categories WHERE place_id=?").bind(target.id).first("n")).toBe(0);
    await expectPending(prepared.operationId);

    const first = await commitPlaceAdminOperation(env.DB, input), replay = await commitPlaceAdminOperation(env.DB, input);
    expect(first).toMatchObject({ replayed: false, result: { change: "PUBLISH", requestedCount: 1, appliedCount: 1, skippedCount: 0, targetId: target.id } });
    expect(replay).toMatchObject({ replayed: true, result: first.result });
    expect(await placeRow(target.id)).toMatchObject({ status: "PUBLISHED" });
    expect(await workItemRow(target.workItemId)).toMatchObject({ status: "COMPLETED" });
    expect(await env.DB.prepare("SELECT category_id FROM place_categories WHERE place_id=? AND is_primary=1").bind(target.id).first("category_id")).toBe(target.categoryId);
    expect(await receiptCount(prepared.operationId)).toBe(1);
    expect(await auditCount(prepared.operationId)).toBe(1);
    expect(await getPlaceAdminOperation(env.DB, input)).toMatchObject({ status: "COMMITTED", result: first.result });
    expect(JSON.stringify(first.result)).not.toMatch(/private-|@example|합성 관리 변경 사유|현장에서/);

    const alreadyPublished = await publication(actor.actorUserId);
    await env.DB.prepare("UPDATE places SET status='PUBLISHED' WHERE id=?").bind(alreadyPublished.id).run();
    await env.DB.prepare("INSERT INTO place_categories(place_id,category_id,is_primary) VALUES(?,?,1)").bind(alreadyPublished.id, target.categoryId).run();
    const reclassify = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "PUBLISH", workItemId: alreadyPublished.workItemId, reason: "" } });
    await commitPlaceAdminOperation(env.DB, { ...actor, operationId: reclassify.operationId });
    expect(await placeRow(alreadyPublished.id)).toMatchObject({ status: "PUBLISHED" });
    expect(await workItemRow(alreadyPublished.workItemId)).toMatchObject({ status: "COMPLETED" });
    expect(await env.DB.prepare("SELECT category_id FROM place_categories WHERE place_id=? AND is_primary=1").bind(alreadyPublished.id).first("category_id")).toBe(alreadyPublished.categoryId);
  });

  it("rechecks existing-place and license publication policy without changing rejected targets", async () => {
    const actor = await admin();
    for (const kind of ["PLACE", "LICENSE"] as const) {
      const target = await publication(actor.actorUserId, kind);
      const beforeItem = await workItemRow(target.workItemId);
      const beforeSubject = kind === "PLACE" ? await placeRow(target.id)
        : await env.DB.prepare("SELECT * FROM business_licenses WHERE id=?").bind(target.id).first();
      const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "PUBLISH", workItemId: target.workItemId, reason: "" } });
      await db.update(categories).set({ isActive: false, updatedAt: now }).where(eq(categories.id, target.categoryId));
      await expect(commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId })).rejects.toThrow();
      expect(await workItemRow(target.workItemId)).toEqual(beforeItem);
      expect(kind === "PLACE" ? await placeRow(target.id)
        : await env.DB.prepare("SELECT * FROM business_licenses WHERE id=?").bind(target.id).first()).toEqual(beforeSubject);
      expect(await env.DB.prepare("SELECT count(*) AS n FROM place_source_links WHERE business_license_id=?").bind(target.id).first("n")).toBe(0);
      await expectPending(prepared.operationId);
      await expect(preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "PUBLISH", workItemId: target.workItemId, reason: "" } })).rejects.toThrow();
    }
    const valid = await publication(actor.actorUserId, "LICENSE");
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "PUBLISH", workItemId: valid.workItemId, reason: "" } });
    const committed = await commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId });
    const linked = (await env.DB.prepare("SELECT place_id FROM place_source_links WHERE business_license_id=?").bind(valid.id).all<{ place_id: string }>()).results;
    expect(linked).toHaveLength(1);
    expect(await placeRow(linked[0]!.place_id)).toMatchObject({ status: "PUBLISHED" });
    expect(await env.DB.prepare("SELECT count(*) AS n FROM places WHERE name=(SELECT business_name FROM business_licenses WHERE id=?)").bind(valid.id).first("n")).toBe(1);
    expect(await env.DB.prepare("SELECT review_status FROM business_licenses WHERE id=?").bind(valid.id).first("review_status")).toBe("APPROVED");
    expect(committed).toMatchObject({ result: { change: "PUBLISH", targetId: linked[0]!.place_id } });
  });

  it("does not treat a hidden duplicate as open after it was absorbed into the publish target", async () => {
    const actor = await admin(), target = await publication(actor.actorUserId);
    const sourcePlaceId = await place("HIDDEN");
    const targetPlace = await placeRow(target.id) as Record<string, unknown>;
    await env.DB.prepare("UPDATE places SET name=?,address=?,latitude=?,longitude=? WHERE id=?")
      .bind(targetPlace.name, targetPlace.address, targetPlace.latitude, targetPlace.longitude, sourcePlaceId).run();
    const publish = { change: "PUBLISH" as const, workItemId: target.workItemId, reason: "" };
    await expect(preparePlaceAdminOperation(env.DB, { ...actor, command: publish })).rejects.toThrow("PLACE_ADMIN_NOT_ELIGIBLE");

    const merge = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "MERGE", sourcePlaceId, targetPlaceId: target.id, reason } });
    await commitPlaceAdminOperation(env.DB, { ...actor, operationId: merge.operationId });

    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command: publish });
    await commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId });
    expect(await placeRow(target.id)).toMatchObject({ status: "PUBLISHED" });
    expect(await placeRow(sourcePlaceId)).toMatchObject({ status: "HIDDEN" });
    expect(await workItemRow(target.workItemId)).toMatchObject({ status: "COMPLETED" });
  });

  it("completes a final review work item when a confirmed merge executes its MERGE resolution", async () => {
    const actor = await admin(), fixture = await mergeFixture();
    const item = newReviewWorkItemValues({ placeId: fixture.sourcePlaceId, sourceKind: "PLACE_SUGGESTION", now });
    await db.insert(placeReviewWorkItems).values({ ...item, stage: "FINAL_APPROVAL", stageVersion: 5 });
    await db.insert(placeReviewDuplicateResolutions).values({
      id: crypto.randomUUID(), workItemId: item.id, candidatePlaceId: fixture.targetPlaceId, decision: "MERGE",
      reason: "같은 상호와 같은 위치의 중복 장소이므로 생존 장소로 병합합니다.", reviewedBy: actor.actorUserId, reviewedAt: now, createdAt: now, updatedAt: now,
    });
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "MERGE", sourcePlaceId: fixture.sourcePlaceId, targetPlaceId: fixture.targetPlaceId, reason } });
    await commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId });
    expect(await workItemRow(item.id)).toMatchObject({ status: "COMPLETED", stage_version: 6 });
    expect(await env.DB.prepare("SELECT count(*) AS n FROM admin_audit_logs WHERE action='PLACE_REVIEW_MERGE' AND target_id=?").bind(item.id).first("n")).toBe(1);
  });

  it("links a public-data review item to an existing place without publishing that place", async () => {
    const actor = await admin(), source = await publication(actor.actorUserId, "LICENSE"), targetPlaceId = await place("HIDDEN");
    await db.insert(placeReviewDuplicateResolutions).values({
      id: crypto.randomUUID(), workItemId: source.workItemId, candidatePlaceId: targetPlaceId, decision: "LINK_EXISTING",
      reason: "공공데이터 사업장이 기존 장소와 같은 상호·위치이므로 새 장소를 만들지 않고 연결합니다.", reviewedBy: actor.actorUserId, reviewedAt: now, createdAt: now, updatedAt: now,
    });
    const command = { change: "LINK_EXISTING" as const, workItemId: source.workItemId, targetPlaceId, expectedVersion: 1, reason };
    const missing = await place();
    await expect(preparePlaceAdminOperation(env.DB, { ...actor, command: { ...command, targetPlaceId: missing } })).rejects.toThrow("PLACE_ADMIN_NOT_ELIGIBLE");
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command });
    await expect(getPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId })).resolves.toMatchObject({
      status: "PENDING", change: "LINK_EXISTING", stale: false, targets: [{ id: targetPlaceId, status: "HIDDEN", afterStatus: "HIDDEN" }],
    });
    const committed = await commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId });
    expect(committed.result).toMatchObject({ change: "LINK_EXISTING", targetId: targetPlaceId, reviewWorkItemId: source.workItemId });
    expect(await placeRow(targetPlaceId)).toMatchObject({ status: "HIDDEN" });
    expect(await db.select().from(placeSourceLinks).where(eq(placeSourceLinks.businessLicenseId, source.id))).toMatchObject([{ placeId: targetPlaceId, isPrimary: true }]);
    expect(await env.DB.prepare("SELECT review_status FROM business_licenses WHERE id=?").bind(source.id).first("review_status")).toBe("APPROVED");
    expect(await workItemRow(source.workItemId)).toMatchObject({ status: "COMPLETED", stage_version: 2 });
    expect(await env.DB.prepare("SELECT count(*) AS n FROM admin_audit_logs WHERE action='PLACE_REVIEW_LINK_EXISTING' AND target_id=?").bind(targetPlaceId).first("n")).toBe(1);
  });

  it("previews merge impact without moving relationships and applies each relationship once", async () => {
    const actor = await admin(), fixture = await mergeFixture();
    const existingAlias = `alias-${crypto.randomUUID()}`;
    await env.DB.prepare("INSERT INTO place_slug_redirects(old_slug,place_id,created_at) VALUES(?,?,?)").bind(existingAlias, fixture.sourcePlaceId, now).run();
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "MERGE", sourcePlaceId: fixture.sourcePlaceId, targetPlaceId: fixture.targetPlaceId, reason } });
    const input = { ...actor, operationId: prepared.operationId };
    expect(await getPlaceAdminOperation(env.DB, input)).toMatchObject({ status: "PENDING", change: "MERGE", impact: {
      generalVotes: 1, memberSaves: 1, generalVotesForwarded: 1, sourceGeneralVotesRemoved: 1, reviewerVotesTransferred: 0,
    } });
    expect(await placeRow(fixture.sourcePlaceId)).toMatchObject({ status: "PUBLISHED" });
    expect(await env.DB.prepare("SELECT place_id FROM saved_places WHERE user_id=?").bind(fixture.userId).first("place_id")).toBe(fixture.sourcePlaceId);
    await expectPending(prepared.operationId);
    const first = await commitPlaceAdminOperation(env.DB, input);
    expect(first).toMatchObject({ replayed: false, result: { change: "MERGE", targetId: fixture.targetPlaceId, sourceId: fixture.sourcePlaceId } });
    expect(await commitPlaceAdminOperation(env.DB, input)).toMatchObject({ replayed: true, result: first.result });
    expect(await placeRow(fixture.sourcePlaceId)).toMatchObject({ status: "HIDDEN" });
    expect(await env.DB.prepare("SELECT place_id FROM saved_places WHERE user_id=?").bind(fixture.userId).first("place_id")).toBe(fixture.targetPlaceId);
    expect(await env.DB.prepare("SELECT value FROM current_votes WHERE user_id=? AND place_id=?").bind(fixture.userId, fixture.targetPlaceId).first("value")).toBe(1);
    expect(await env.DB.prepare("SELECT place_id FROM vote_events WHERE id=?").bind(fixture.eventId).first("place_id")).toBe(fixture.sourcePlaceId);
    expect(await env.DB.prepare("SELECT place_id FROM place_slug_redirects WHERE old_slug=?").bind(fixture.sourcePlaceId).first("place_id")).toBe(fixture.targetPlaceId);
    expect(await env.DB.prepare("SELECT place_id FROM place_slug_redirects WHERE old_slug=?").bind(existingAlias).first("place_id")).toBe(fixture.targetPlaceId);
    expect(await receiptCount(prepared.operationId)).toBe(1);
    expect(await auditCount(prepared.operationId)).toBe(1);
  });

  it("rejects same-timestamp edits both before commit and at the atomic-write boundary", async () => {
    const actor = await admin(), placeId = await place();
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "RECALL", placeId, reason } });
    await env.DB.prepare("UPDATE places SET name='동일 시각 수정',updated_at=? WHERE id=?").bind(now, placeId).run();
    expect(await getPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId })).toMatchObject({ stale: true });
    await expect(commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId })).rejects.toThrow("ADMIN_OPERATION_CONFLICT");
    expect(await placeRow(placeId)).toMatchObject({ status: "PUBLISHED", name: "동일 시각 수정" });
    await expectPending(prepared.operationId);

    const next = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "RECALL", placeId, reason } });
    let raced = false;
    const boundaryDb = new Proxy(env.DB, {
      get(target, key) {
        if (key === "batch") return async (statements: D1PreparedStatement[]) => {
          if (!raced) {
            raced = true;
            await env.DB.prepare("UPDATE places SET address='광주광역시 동구 다른 주소',updated_at=? WHERE id=?").bind(now, placeId).run();
          }
          return target.batch(statements);
        };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    await expect(commitPlaceAdminOperation(boundaryDb, { ...actor, operationId: next.operationId })).rejects.toThrow("ADMIN_OPERATION_CONFLICT");
    expect(raced).toBe(true);
    expect(await placeRow(placeId)).toMatchObject({ status: "PUBLISHED", address: "광주광역시 동구 다른 주소" });
    await expectPending(next.operationId);
  });

  it("restores only the exact current recall receipt and refuses intervening edits", async () => {
    const actor = await admin(), restoringAdmin = await admin(), placeId = await place();
    const recall = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "RECALL", placeId, reason } });
    const recalled = await commitPlaceAdminOperation(env.DB, { ...actor, operationId: recall.operationId });
    expect(await placeRow(placeId)).toMatchObject({ status: "HIDDEN" });
    await env.DB.prepare("DELETE FROM sessions WHERE id=?").bind(actor.sessionId).run();
    expect(await env.DB.prepare("SELECT session_id FROM admin_operations WHERE id=?").bind(recall.operationId).first("session_id")).toBeNull();

    // Synthetic durable-looking receipt has the real result but no central audit proof.
    const forged = await prepareAdminOperation(env.DB, { ...restoringAdmin, kind: "PLACE_ADMIN_CHANGE", payload: {}, summary: { title: "합성 회수 영수증", count: 1 } });
    await env.DB.prepare("INSERT INTO admin_operation_commits(operation_id,actor_user_id,session_id,kind,committed_at) VALUES(?,?,?,'PLACE_ADMIN_CHANGE',?)")
      .bind(forged.operationId, restoringAdmin.actorUserId, restoringAdmin.sessionId, now).run();
    await env.DB.prepare("UPDATE admin_operations SET status='COMMITTED',payload_json=NULL,result_json=?,committed_at=? WHERE id=?")
      .bind(JSON.stringify({ ...recalled.result, recallOperationId: forged.operationId }), now, forged.operationId).run();
    await expect(preparePlaceAdminOperation(env.DB, { ...restoringAdmin, command: { change: "RESTORE_RECALL", recallOperationId: forged.operationId, reason } })).rejects.toThrow();

    const restore = await preparePlaceAdminOperation(env.DB, { ...restoringAdmin, command: { change: "RESTORE_RECALL", recallOperationId: recall.operationId, reason } });
    expect(await placeRow(placeId)).toMatchObject({ status: "HIDDEN" });
    expect(await commitPlaceAdminOperation(env.DB, { ...restoringAdmin, operationId: restore.operationId })).toMatchObject({ result: { change: "RESTORE_RECALL", targetId: placeId, recallOperationId: recall.operationId } });
    expect(await placeRow(placeId)).toMatchObject({ status: "PUBLISHED" });
    await expect(preparePlaceAdminOperation(env.DB, { ...restoringAdmin, command: { change: "RESTORE_RECALL", recallOperationId: crypto.randomUUID(), reason } })).rejects.toThrow();

    const nextRecall = await preparePlaceAdminOperation(env.DB, { ...restoringAdmin, command: { change: "RECALL", placeId, reason } });
    await commitPlaceAdminOperation(env.DB, { ...restoringAdmin, operationId: nextRecall.operationId });
    await expect(preparePlaceAdminOperation(env.DB, { ...restoringAdmin, command: { change: "RESTORE_RECALL", recallOperationId: recall.operationId, reason } })).rejects.toThrow();
    const nextRestore = await preparePlaceAdminOperation(env.DB, { ...restoringAdmin, command: { change: "RESTORE_RECALL", recallOperationId: nextRecall.operationId, reason } });
    await env.DB.prepare("UPDATE places SET name='회수 이후 편집',updated_at=? WHERE id=?").bind(now, placeId).run();
    await expect(commitPlaceAdminOperation(env.DB, { ...restoringAdmin, operationId: nextRestore.operationId })).rejects.toThrow("ADMIN_OPERATION_CONFLICT");
    expect(await placeRow(placeId)).toMatchObject({ status: "HIDDEN", name: "회수 이후 편집" });
    await expectPending(nextRestore.operationId);
  });

  it("requires current authority, recent authentication, the original session and one target", async () => {
    const actor = await admin(false), other = await admin(), placeId = await place();
    const command = { change: "RECALL" as const, placeId, reason };
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command });
    await expect(commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId })).rejects.toThrow("ADMIN_RECENT_AUTH_REQUIRED");
    await expect(getPlaceAdminOperation(env.DB, { ...other, operationId: prepared.operationId })).rejects.toThrow();
    const secondSession = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)")
      .bind(secondSession, actor.actorUserId, "2099-01-01T00:00:00.000Z", now).run();
    await expect(getPlaceAdminOperation(env.DB, { ...actor, sessionId: secondSession, operationId: prepared.operationId })).rejects.toThrow();
    await expect(prepareAdminOperation(env.DB, { ...other, kind: "PLACE_ADMIN_CHANGE", payload: {}, summary: { title: "합성 두 대상", count: 2 } })).rejects.toThrow("ADMIN_OPERATION_INPUT_INVALID");
    await expect(preparePlaceAdminOperation(env.DB, { ...other, command: { ...command, placeId: [placeId, await place()] } as never })).rejects.toThrow();
    await env.DB.prepare("UPDATE users SET role='USER',updated_at=? WHERE id=?").bind(now, actor.actorUserId).run();
    await expect(commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId })).rejects.toThrow("ADMIN_REQUIRED");
    expect(await placeRow(placeId)).toMatchObject({ status: "PUBLISHED" });
    await expectPending(prepared.operationId);
  });

  it("settles only the explicitly bound verified closure in an audited B09 recall and supports ordinary restore", async () => {
    const actor = await admin(false), other = await admin(), placeId = await place();
    const correction = await closureRequest(placeId), sibling = await closureRequest(placeId);
    const priorNote = "별도 운영자가 남긴 폐업 검토 메모";
    await db.update(placeCorrectionRequests).set({ status: "REVIEWING", adminResponse: priorNote })
      .where(eq(placeCorrectionRequests.id, correction.requestId));
    const operation = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "RECALL", placeId, reason, correction } });
    const input = { ...actor, operationId: operation.operationId };
    expect(await getPlaceAdminOperation(env.DB, input)).toMatchObject({ correctionRequestId: correction.requestId, status: "PENDING", stale: false });
    expect(await placeRow(placeId)).toMatchObject({ status: "PUBLISHED" });
    await expect(commitPlaceAdminOperation(env.DB, input)).rejects.toThrow("ADMIN_RECENT_AUTH_REQUIRED");
    await expect(commitPlaceAdminOperation(env.DB, { ...other, operationId: input.operationId })).rejects.toThrow();
    await env.DB.prepare("INSERT INTO admin_session_assurances(session_id,actor_user_id,method,verified_at,expires_at) VALUES(?,?,'PASSWORD',?,?)")
      .bind(actor.sessionId, actor.actorUserId, now, "2026-11-14T09:10:00.000Z").run();
    const outcomes = await Promise.allSettled([commitPlaceAdminOperation(env.DB, input), commitPlaceAdminOperation(env.DB, input)]);
    expect(outcomes.some((outcome) => outcome.status === "fulfilled" && !outcome.value.replayed)).toBe(true);
    expect(await commitPlaceAdminOperation(env.DB, input)).toMatchObject({ replayed: true, result: { correctionRequestId: correction.requestId } });
    expect(await getPlaceAdminOperation(env.DB, input)).toMatchObject({ status: "COMMITTED", correctionRequestId: correction.requestId });
    expect(await placeRow(placeId)).toMatchObject({ status: "HIDDEN", closed_at: null });
    expect(await db.query.placeCorrectionRequests.findFirst({ where: eq(placeCorrectionRequests.id, correction.requestId) }))
      .toMatchObject({ status: "APPLIED", adminResponse: reason, reviewedBy: actor.actorUserId });
    expect(await db.query.placeCorrectionRequests.findFirst({ where: eq(placeCorrectionRequests.id, sibling.requestId) })).toMatchObject({ status: "SUBMITTED" });
    const audits = await env.DB.prepare("SELECT action,target_type,before_state,after_state FROM admin_audit_logs WHERE target_id=?").bind(correction.requestId)
      .all<{ action: string; target_type: string; before_state: string; after_state: string }>();
    expect(audits.results).toHaveLength(1);
    expect(audits.results[0]).toMatchObject({ action: "APPLY_CLOSURE_CORRECTION", target_type: "CORRECTION_REQUEST" });
    expect(JSON.parse(audits.results[0].before_state)).toEqual({ status: "REVIEWING", adminResponse: priorNote });
    expect(JSON.parse(audits.results[0].after_state)).toEqual({ status: "APPLIED", adminResponse: reason, operationId: operation.operationId, placeId });
    expect(audits.results[0].after_state).not.toContain("correction-requester");
    const revisions = await db.query.placeRevisions.findMany({ where: eq(placeRevisions.placeId, placeId) });
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toMatchObject({ actorUserId: actor.actorUserId, action: "STATUS_CHANGE", reason, sourceType: "CORRECTION_REQUEST", sourceId: correction.requestId });
    expect(JSON.parse(revisions[0].beforeJson!)).toEqual({ status: "PUBLISHED", closedAt: null, updatedAt: now });
    expect(JSON.parse(revisions[0].afterJson)).toEqual({ status: "HIDDEN", closedAt: null, updatedAt: now, operationId: operation.operationId });
    const restored = await preparePlaceAdminOperation(env.DB, { ...other, command: { change: "RESTORE_RECALL", recallOperationId: operation.operationId, reason } });
    await commitPlaceAdminOperation(env.DB, { ...other, operationId: restored.operationId });
    expect(await placeRow(placeId)).toMatchObject({ status: "PUBLISHED" });
    expect(await db.query.placeCorrectionRequests.findFirst({ where: eq(placeCorrectionRequests.id, correction.requestId) })).toMatchObject({ status: "APPLIED" });
  });

  it("refuses mismatched targets, unverified reports, and wrong types without settling unrelated recalls", async () => {
    const actor = await admin(), placeId = await place(), otherPlace = await place();
    const correction = await closureRequest(placeId);
    for (const [target, evidence] of [
      [otherPlace, correction],
      [placeId, { ...correction, expectedUpdatedAt: "2026-11-14T08:00:00.000Z" }],
      [placeId, await closureRequest(placeId, { verified: false })],
      [placeId, await closureRequest(placeId, { type: "RIGHTS" })],
    ] as const) {
      await expect(preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "RECALL", placeId: target, reason, correction: evidence } }))
        .rejects.toThrow("CORRECTION_NOT_APPLICABLE");
    }
    await expect(applyPlaceCorrection(db, { ...actor, requestId: correction.requestId, reason })).rejects.toThrow("PLACE_ADMIN_PREVIEW_REQUIRED");
    const recall = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "RECALL", placeId, reason } });
    await commitPlaceAdminOperation(env.DB, { ...actor, operationId: recall.operationId });
    await expect(preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "RECALL", placeId, reason, correction } })).rejects.toThrow();
    expect(await db.query.placeCorrectionRequests.findFirst({ where: eq(placeCorrectionRequests.id, correction.requestId) })).toMatchObject({ status: "SUBMITTED" });
  });

  it("rejects changed closure evidence at the write boundary and rolls back if revision or audit is skipped", async () => {
    const actor = await admin(), placeId = await place(), correction = await closureRequest(placeId);
    const command = { change: "RECALL" as const, placeId, reason, correction };
    const raced = await preparePlaceAdminOperation(env.DB, { ...actor, command });
    const boundaryDb = new Proxy(env.DB, {
      get(target, key) {
        if (key === "batch") return async (statements: D1PreparedStatement[]) => {
          await env.DB.prepare("UPDATE place_correction_requests SET evidence_note=? WHERE id=?").bind("같은 시각에 바뀐 폐업 근거", correction.requestId).run();
          return target.batch(statements);
        };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    await expect(commitPlaceAdminOperation(boundaryDb, { ...actor, operationId: raced.operationId })).rejects.toThrow("ADMIN_OPERATION_CONFLICT");
    expect(await getPlaceAdminOperation(env.DB, { ...actor, operationId: raced.operationId })).toMatchObject({ stale: true });
    await expectPending(raced.operationId);

    for (const target of [
      "place_revisions WHEN NEW.action='STATUS_CHANGE' AND NEW.source_type='CORRECTION_REQUEST'",
      "admin_audit_logs WHEN NEW.action='APPLY_CLOSURE_CORRECTION'",
    ]) {
      const next = await preparePlaceAdminOperation(env.DB, { ...actor, command });
      await env.DB.exec(`CREATE TRIGGER test_skip_correction_record BEFORE INSERT ON ${target} BEGIN SELECT RAISE(IGNORE); END;`);
      try {
        await expect(commitPlaceAdminOperation(env.DB, { ...actor, operationId: next.operationId })).rejects.toThrow("ADMIN_OPERATION_CONFLICT");
      } finally {
        await env.DB.exec("DROP TRIGGER test_skip_correction_record");
      }
      await expectPending(next.operationId);
    }
    expect(await placeRow(placeId)).toMatchObject({ status: "PUBLISHED" });
    expect(await db.query.placeCorrectionRequests.findFirst({ where: eq(placeCorrectionRequests.id, correction.requestId) })).toMatchObject({ status: "SUBMITTED" });
    expect(await db.query.placeReviewWorkItems.findMany({ where: eq(placeReviewWorkItems.placeId, placeId) })).toHaveLength(0);
    expect(await db.query.placeRevisions.findMany({ where: eq(placeRevisions.placeId, placeId) })).toHaveLength(0);
    expect(await env.DB.prepare("SELECT count(*) n FROM admin_audit_logs WHERE target_id IN (?,?)").bind(placeId, correction.requestId).first("n")).toBe(0);
  });

  it("rejects a merge that would create participation for an actively restricted voter or save-choice author", async () => {
    const actor = await admin(false);
    for (const kind of ["GENERAL", "SAVE_CHOICE"] as const) {
      const fixture = kind === "GENERAL" ? await mergeFixture()
        : { sourcePlaceId: await place(), targetPlaceId: await place(), userId: await user(), eventId: null };
      if (kind === "SAVE_CHOICE") await env.DB.prepare("INSERT INTO member_save_choices(user_id,place_id,saved,updated_at) VALUES(?,?,1,?)")
        .bind(fixture.userId, fixture.sourcePlaceId, now).run();
      const at = new Date();
      await env.DB.prepare("INSERT INTO member_access_restrictions(user_id,version,reason,starts_at,expires_at,updated_by,updated_at) VALUES(?,1,'synthetic active restriction',?,?,?,?)")
        .bind(fixture.userId, new Date(at.getTime() - 60_000).toISOString(), new Date(at.getTime() + 600_000).toISOString(), actor.actorUserId, at.toISOString()).run();
      const beforeSource = await placeRow(fixture.sourcePlaceId), beforeTarget = await placeRow(fixture.targetPlaceId);
      const beforeVotes = (await env.DB.prepare("SELECT * FROM current_votes WHERE place_id IN (?,?) ORDER BY place_id,user_id")
        .bind(fixture.sourcePlaceId, fixture.targetPlaceId).all()).results;
      const beforeChoices = (await env.DB.prepare("SELECT * FROM member_save_choices WHERE user_id=? ORDER BY place_id").bind(fixture.userId).all()).results;
      await expect(preparePlaceAdminOperation(env.DB, { ...actor, now: at.toISOString(), command: {
        change: "MERGE", sourcePlaceId: fixture.sourcePlaceId, targetPlaceId: fixture.targetPlaceId, reason,
      } })).rejects.toThrow("PLACE_ADMIN_RESTRICTED_PARTICIPANT");
      expect(await placeRow(fixture.sourcePlaceId)).toEqual(beforeSource);
      expect(await placeRow(fixture.targetPlaceId)).toEqual(beforeTarget);
      expect((await env.DB.prepare("SELECT * FROM current_votes WHERE place_id IN (?,?) ORDER BY place_id,user_id")
        .bind(fixture.sourcePlaceId, fixture.targetPlaceId).all()).results).toEqual(beforeVotes);
      expect((await env.DB.prepare("SELECT * FROM member_save_choices WHERE user_id=? ORDER BY place_id").bind(fixture.userId).all()).results).toEqual(beforeChoices);
      expect(await env.DB.prepare("SELECT count(*) AS n FROM admin_operations WHERE actor_user_id=?").bind(actor.actorUserId).first("n")).toBe(0);
    }
  });

  it("keeps correction and liveness helpers from bypassing the publication preview", async () => {
    const actor = await admin(), publicPlace = await place(), requestId = crypto.randomUUID();
    await env.DB.prepare(`INSERT INTO place_correction_requests(id,place_id,requester_email,requester_relation,request_type,status,requested_changes_json,created_at,updated_at)
      VALUES(?,?,'private-owner@example.test','업주','CLOSED','SUBMITTED',?,?,?)`)
      .bind(requestId, publicPlace, JSON.stringify({ status: "HIDDEN", name: "적용하면 안 되는 상호" }), now, now).run();
    const beforePublic = await placeRow(publicPlace);
    await expect(applyPlaceCorrection(db, { ...actor, requestId, reason, preservePublicationState: true })).rejects.toThrow("PLACE_ADMIN_PREVIEW_REQUIRED");
    expect(await placeRow(publicPlace)).toEqual(beforePublic);
    expect(await env.DB.prepare("SELECT status FROM place_correction_requests WHERE id=?").bind(requestId).first("status")).toBe("SUBMITTED");
    expect(await env.DB.prepare("SELECT count(*) AS n FROM place_revisions WHERE place_id=?").bind(publicPlace).first("n")).toBe(0);

    async function livenessCase(placeId: string) {
      const id = crypto.randomUUID();
      await env.DB.prepare("INSERT INTO place_revalidation_cases(id,place_id,reason_type,status,evidence_json,created_at,updated_at) VALUES(?,?,'UNKNOWN','OPEN','{}',?,?)")
        .bind(id, placeId, now, now).run();
      return id;
    }
    const closedCaseId = await livenessCase(publicPlace);
    await expect(resolvePlaceLivenessCase(db, { ...actor, caseId: closedCaseId, resolution: "CLOSED", reason, preservePublicationState: true })).rejects.toThrow("PLACE_ADMIN_PREVIEW_REQUIRED");
    expect(await placeRow(publicPlace)).toEqual(beforePublic);
    expect(await env.DB.prepare("SELECT status FROM place_revalidation_cases WHERE id=?").bind(closedCaseId).first("status")).toBe("OPEN");

    const hiddenPlace = await place("HIDDEN"), hiddenCaseId = await livenessCase(hiddenPlace);
    await env.DB.prepare("UPDATE places SET closed_at=? WHERE id=?").bind(now, hiddenPlace).run();
    await resolvePlaceLivenessCase(db, { ...actor, caseId: hiddenCaseId, resolution: "OPEN", reason, preservePublicationState: true });
    expect(await placeRow(hiddenPlace)).toMatchObject({ status: "HIDDEN", closed_at: null, last_verified_at: now });
    expect(await env.DB.prepare("SELECT status FROM place_liveness_states WHERE place_id=?").bind(hiddenPlace).first("status")).toBe("VERIFIED");

    const racedPlace = await place(), racedCaseId = await livenessCase(racedPlace);
    const originalBatch = db.batch.bind(db);
    let raced = false;
    const boundaryDb = new Proxy(db, {
      get(target, key) {
        if (key === "batch") return async (statements: Parameters<typeof db.batch>[0]) => {
          raced = true;
          await env.DB.prepare("UPDATE places SET status='HIDDEN' WHERE id=?").bind(racedPlace).run();
          return originalBatch(statements);
        };
        return Reflect.get(target, key);
      },
    });
    await resolvePlaceLivenessCase(boundaryDb, { ...actor, caseId: racedCaseId, resolution: "OPEN", reason, preservePublicationState: true });
    expect(raced).toBe(true);
    expect(await placeRow(racedPlace)).toMatchObject({ status: "HIDDEN", last_verified_at: now });
    expect(await env.DB.prepare("SELECT status FROM place_revalidation_cases WHERE id=?").bind(racedCaseId).first("status")).toBe("RESOLVED");
    const auditAfter = await env.DB.prepare("SELECT after_state FROM admin_audit_logs WHERE target_id=? AND action='RESOLVE_PLACE_LIVENESS_CASE'").bind(racedPlace).first<string>("after_state");
    const afterPlace = JSON.parse(auditAfter!).place;
    expect(afterPlace.publicationState).toBe("PRESERVED");
    expect(afterPlace).not.toHaveProperty("status");
    expect(afterPlace.changedFields).not.toHaveProperty("status");
  });

  it("rolls merge relationships, receipt and audit back together when the final audit fails", async () => {
    const actor = await admin(), fixture = await mergeFixture();
    const prepared = await preparePlaceAdminOperation(env.DB, { ...actor, command: { change: "MERGE", sourcePlaceId: fixture.sourcePlaceId, targetPlaceId: fixture.targetPlaceId, reason } });
    await env.DB.exec("CREATE TRIGGER fail_b09_operation_audit BEFORE INSERT ON admin_audit_logs WHEN NEW.action='ADMIN_OPERATION_COMMITTED' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END;");
    try {
      await expect(commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId })).rejects.toThrow();
    } finally {
      await env.DB.exec("DROP TRIGGER fail_b09_operation_audit");
    }
    expect(await placeRow(fixture.sourcePlaceId)).toMatchObject({ status: "PUBLISHED" });
    expect(await env.DB.prepare("SELECT place_id FROM saved_places WHERE user_id=?").bind(fixture.userId).first("place_id")).toBe(fixture.sourcePlaceId);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM current_votes WHERE place_id=?").bind(fixture.targetPlaceId).first("n")).toBe(0);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM place_slug_redirects WHERE old_slug=?").bind(fixture.sourcePlaceId).first("n")).toBe(0);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM place_revisions WHERE place_id IN (?,?)").bind(fixture.sourcePlaceId, fixture.targetPlaceId).first("n")).toBe(0);
    await expectPending(prepared.operationId);
    expect(await commitPlaceAdminOperation(env.DB, { ...actor, operationId: prepared.operationId })).toMatchObject({ replayed: false, result: { change: "MERGE" } });
    expect(await receiptCount(prepared.operationId)).toBe(1);
  });
});
