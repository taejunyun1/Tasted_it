import { and, asc, desc, eq, inArray, isNotNull, isNull, like, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import type { AppDb } from "../../db/client.server";
import {
  businessLicenseExclusions,
  businessLicenses,
  categories,
  naverLocalCategoryVerifications,
  placeIntakeReviewLinks,
  placeLivenessStates,
  places,
  placeReviewWorkItems,
} from "../../db/schema";
import { addressLikePatterns, regionFromAddress, type RegionCode } from "../regions/region-pack";
import { reviewErrorCatalog } from "./place-review-errors";
import { naverNeedsConfirmation } from "./place-review-pipeline";
import type { PlaceReviewQuery, ReviewStepNumber } from "./place-review-pagination";
import { reviewDiningContextFromRows } from "./local-dining-review.server";
import { diningReasonLabels } from "./local-dining-policy";

const stageByStep = {
  1: "SOURCE_REVIEW",
  2: "NAVER_VERIFICATION",
  3: "CATEGORY_CONFIRMATION",
  4: "DUPLICATE_REVIEW",
  5: "FINAL_APPROVAL",
} as const;

export type PlaceReviewQueueRow = {
  workItemId: string;
  stageVersion: number;
  sourceKind: "PUBLIC_DATA" | "PLACE_SUGGESTION" | "CATEGORY_RECALL" | "LIVENESS_RECHECK";
  intakeMode?: "LINK" | "CREATE";
  name: string;
  address: string;
  region: RegionCode | "JEONBUK" | null;
  placeStatus: "DRAFT" | "PUBLISHED" | "HIDDEN" | null;
  naverStatus: string | null;
  naverMappedCategoryId: string | null;
  naverMappedCategoryName: string | null;
  naverCategoryEvidence: "SPECIFIC" | "BROAD" | "NONE";
  selectedCategoryId: string | null;
  selectedCategoryName: string | null;
  blockCodes: string[];
  diningStatus?: "ELIGIBLE" | "EXCLUDE" | "REVIEW";
  diningReasons?: string[];
  businessSubtype?: string | null;
  naverCategoryPath?: string | null;
  exclusion?: { note: string | null; at: string | null };
};

const exclusionCategoryLabels: Record<typeof businessLicenseExclusions.$inferSelect["exclusionCategory"], string> = {
  CHAIN_STORE: "체인점",
  ADULT_ENTERTAINMENT: "유흥업종",
  BUSINESS_TYPE: "업종 제외",
  NOT_RESTAURANT: "음식점 아님",
  BAD_OR_DUPLICATE_DATA: "중복·잘못된 데이터",
  POLICY: "운영 정책 제외",
  OTHER: "기타",
};

function categoryEvidence(status: string | null, mappedCategoryId: string | null, evidenceCodesJson: string | null) {
  if (mappedCategoryId) return "SPECIFIC" as const;
  if (status !== "VERIFIED") return "NONE" as const;
  try {
    const codes = JSON.parse(evidenceCodesJson ?? "[]");
    return Array.isArray(codes) && codes.includes("NAVER_BROAD_CATEGORY") ? "BROAD" as const : "NONE" as const;
  } catch {
    return "NONE" as const;
  }
}

export type PlaceReviewPage = {
  rows: PlaceReviewQueueRow[];
  pagination: { page: number; pageSize: 25 | 50 | 100; total: number; totalPages: number };
};

export type PlaceReviewStageCounts = Record<ReviewStepNumber, number>;

function reviewStageForStep(step: ReviewStepNumber) {
  return stageByStep[step];
}

/** Excluded items that nothing has replaced, and older candidates whose exclusion still blocks an active item. */
const excludedCondition = sql`(
  (${placeReviewWorkItems.status} = 'EXCLUDED' and ${placeReviewWorkItems.id} in (
    select id from (select id, row_number() over (partition by business_license_id, place_id order by created_at desc, id desc) as recency
      from place_review_work_items) where recency = 1))
  or (${placeReviewWorkItems.status} = 'ACTIVE' and exists (
    select 1 from ${businessLicenseExclusions}
    where ${businessLicenseExclusions.businessLicenseId} = ${placeReviewWorkItems.businessLicenseId} and ${businessLicenseExclusions.status} = 'ACTIVE'))
)`;

function reviewConditions(query: PlaceReviewQuery): SQL[] {
  // A restored item starts at the first stage wherever it was excluded, so excluded items are one list.
  const conditions: SQL[] = [query.status === "excluded" ? excludedCondition : eq(placeReviewWorkItems.stage, reviewStageForStep(query.step))];
  if (query.status === "pending" || query.status === "ready") conditions.push(eq(placeReviewWorkItems.status, "ACTIVE"));
  if (query.status === "hold") conditions.push(eq(placeReviewWorkItems.status, "ON_HOLD"));
  if (query.status === "attention") {
    conditions.push(and(
      eq(placeReviewWorkItems.status, "ACTIVE"),
      or(
        sql`${placeReviewWorkItems.holdCode} is not null`,
        inArray(naverLocalCategoryVerifications.status, ["NO_MATCH", "LIKELY", "AMBIGUOUS", "FAILED", "OUT_OF_SCOPE"]),
        and(eq(placeReviewWorkItems.stage, "NAVER_VERIFICATION"), isNull(naverLocalCategoryVerifications.status)),
        inArray(placeLivenessStates.naverStatus, ["NOT_FOUND", "AMBIGUOUS", "ERROR"]),
      )!,
    )!);
  }
  if (query.status === "ready") {
    conditions.push(or(
      and(isNotNull(businessLicenses.latitude), isNotNull(businessLicenses.longitude)),
      and(isNotNull(places.latitude), isNotNull(places.longitude)),
    )!);
  }

  if (query.region) {
    conditions.push(or(
      eq(businessLicenses.regionCode, query.region),
      ...addressLikePatterns(query.region).map((pattern) => like(places.address, pattern)),
    )!);
  }

  if (query.query) {
    const text = query.query.toLocaleLowerCase("ko-KR");
    conditions.push(or(
      eq(placeReviewWorkItems.id, query.query),
      sql`instr(lower(${businessLicenses.businessName}), ${text}) > 0`,
      sql`instr(lower(${businessLicenses.roadAddress}), ${text}) > 0`,
      sql`instr(lower(${businessLicenses.lotAddress}), ${text}) > 0`,
      sql`instr(lower(${places.name}), ${text}) > 0`,
      sql`instr(lower(${places.address}), ${text}) > 0`,
    )!);
  }

  return conditions;
}

async function countReviewWorkItems(db: AppDb, conditions: ReturnType<typeof reviewConditions>): Promise<number> {
  const [countRow] = await db.select({ total: sql<number>`count(*)` })
    .from(placeReviewWorkItems)
    .leftJoin(businessLicenses, eq(businessLicenses.id, placeReviewWorkItems.businessLicenseId))
    .leftJoin(places, eq(places.id, placeReviewWorkItems.placeId))
    .leftJoin(naverLocalCategoryVerifications, eq(naverLocalCategoryVerifications.businessLicenseId, businessLicenses.id))
    .leftJoin(placeLivenessStates, eq(placeLivenessStates.placeId, places.id))
    .where(and(...conditions));
  return Number(countRow?.total ?? 0);
}

async function queryWorkItemPageIds(
  db: AppDb,
  conditions: ReturnType<typeof reviewConditions>,
  query: PlaceReviewQuery,
  page: number,
) {
  const workItemIds = await db.select({ id: placeReviewWorkItems.id })
    .from(placeReviewWorkItems)
    .leftJoin(businessLicenses, eq(businessLicenses.id, placeReviewWorkItems.businessLicenseId))
    .leftJoin(places, eq(places.id, placeReviewWorkItems.placeId))
    .leftJoin(naverLocalCategoryVerifications, eq(naverLocalCategoryVerifications.businessLicenseId, businessLicenses.id))
    .leftJoin(placeLivenessStates, eq(placeLivenessStates.placeId, places.id))
    .where(and(...conditions))
    .orderBy(...(query.status === "excluded" ? [
      // What an administrator excluded comes first; automatic exclusions are many and rarely restorable.
      sql`case when ${placeReviewWorkItems.holdCode} like 'AUTO%' then 1 else 0 end`,
      desc(placeReviewWorkItems.updatedAt),
      asc(placeReviewWorkItems.id),
    ] : [
      sql`case when (${businessLicenses.latitude} is not null and ${businessLicenses.longitude} is not null) or (${places.latitude} is not null and ${places.longitude} is not null) then 0 else 1 end`,
      asc(placeReviewWorkItems.updatedAt),
      asc(placeReviewWorkItems.id),
    ]))
    .limit(query.pageSize)
    .offset((page - 1) * query.pageSize);
  return workItemIds;
}

async function hydrateWorkItemRows(db: AppDb, workItemIds: Awaited<ReturnType<typeof queryWorkItemPageIds>>) {
  const selectedCategories = alias(categories, "place_review_selected_categories");
  const naverMappedCategories = alias(categories, "place_review_naver_mapped_categories");
  const hydrated = await db.select({
    workItem: { id: placeReviewWorkItems.id, businessLicenseId: placeReviewWorkItems.businessLicenseId, sourceKind: placeReviewWorkItems.sourceKind, stage: placeReviewWorkItems.stage, stageVersion: placeReviewWorkItems.stageVersion, status: placeReviewWorkItems.status, selectedCategoryId: placeReviewWorkItems.selectedCategoryId, holdCode: placeReviewWorkItems.holdCode, holdNote: placeReviewWorkItems.holdNote, lastTransitionAt: placeReviewWorkItems.lastTransitionAt, manualEvidenceReason: placeReviewWorkItems.manualEvidenceReason, localDiningEvidenceJson: placeReviewWorkItems.localDiningEvidenceJson },
    businessLicense: { businessName: businessLicenses.businessName, roadAddress: businessLicenses.roadAddress, lotAddress: businessLicenses.lotAddress, latitude: businessLicenses.latitude, longitude: businessLicenses.longitude, sourceType: businessLicenses.sourceType, businessSubtype: businessLicenses.businessSubtype, regionCode: businessLicenses.regionCode },
    place: { name: places.name, address: places.address, latitude: places.latitude, longitude: places.longitude, status: places.status },
    // `at` stays first: Drizzle drops a joined object whose first column is null, and a note is optional.
    activeExclusion: { at: businessLicenseExclusions.excludedAt, note: businessLicenseExclusions.note, category: businessLicenseExclusions.exclusionCategory },
    candidateNaver: { status: naverLocalCategoryVerifications.status, ruleVersion: naverLocalCategoryVerifications.ruleVersion, expiresAt: naverLocalCategoryVerifications.expiresAt, queriedAt: naverLocalCategoryVerifications.queriedAt, inputFingerprint: naverLocalCategoryVerifications.inputFingerprint, matchedCategoryPath: naverLocalCategoryVerifications.matchedCategoryPath },
    placeNaver: { naverStatus: placeLivenessStates.naverStatus, naverLastCheckedAt: placeLivenessStates.naverLastCheckedAt, naverSubjectKey: placeLivenessStates.naverSubjectKey, naverCategoryPath: placeLivenessStates.naverCategoryPath, naverMappedCategoryId: placeLivenessStates.naverMappedCategoryId },
    candidateNaverStatus: naverLocalCategoryVerifications.status,
    candidateNaverMappedCategoryId: naverLocalCategoryVerifications.mappedCategoryId,
    candidateNaverEvidenceCodesJson: naverLocalCategoryVerifications.evidenceCodesJson,
    placeNaverStatus: placeLivenessStates.naverStatus,
    selectedCategoryName: selectedCategories.name,
    naverMappedCategoryName: naverMappedCategories.name,
    intakeMode: placeIntakeReviewLinks.mode,
    intakeRegion: sql<RegionCode | "JEONBUK" | null>`(select region_code from place_intake_entries
      where batch_id=${placeIntakeReviewLinks.batchId} and position=${placeIntakeReviewLinks.position})`,
  })
    .from(placeReviewWorkItems)
    .leftJoin(businessLicenses, eq(businessLicenses.id, placeReviewWorkItems.businessLicenseId))
    .leftJoin(places, eq(places.id, placeReviewWorkItems.placeId))
    .leftJoin(naverLocalCategoryVerifications, eq(naverLocalCategoryVerifications.businessLicenseId, businessLicenses.id))
    .leftJoin(placeLivenessStates, eq(placeLivenessStates.placeId, places.id))
    // A literal, not a bound value: a page of 100 ids already uses every parameter D1 allows.
    .leftJoin(businessLicenseExclusions, and(eq(businessLicenseExclusions.businessLicenseId, businessLicenses.id), sql`${businessLicenseExclusions.status} = 'ACTIVE'`))
    .leftJoin(selectedCategories, eq(selectedCategories.id, placeReviewWorkItems.selectedCategoryId))
    .leftJoin(naverMappedCategories, eq(naverMappedCategories.id, naverLocalCategoryVerifications.mappedCategoryId))
    .leftJoin(placeIntakeReviewLinks, eq(placeIntakeReviewLinks.workItemId, placeReviewWorkItems.id))
    .where(inArray(placeReviewWorkItems.id, workItemIds.map((row) => row.id)));
  return hydrated;
}

async function shapeReviewQueueRow(row: Awaited<ReturnType<typeof hydrateWorkItemRows>>[number]) {
  const workItem = row.workItem;
  const businessLicense = row.businessLicense;
  const place = row.place;
  const isBusinessLicense = Boolean(workItem.businessLicenseId);
  const address = businessLicense?.roadAddress ?? businessLicense?.lotAddress ?? place?.address ?? "";
  const sourceMissing = isBusinessLicense
    ? !address || businessLicense?.latitude == null || businessLicense.longitude == null
    : !place?.address || place.latitude == null || place.longitude == null;
  const naverStatus = row.candidateNaverStatus ?? row.placeNaverStatus ?? null;
  const dining = await reviewDiningContextFromRows(workItem, businessLicense, place, row.candidateNaver, row.placeNaver, new Date().toISOString());
  const { activeExclusion } = row;
  const excluded = workItem.status === "EXCLUDED";
  const exclusion = excluded
    ? { note: workItem.holdNote, at: workItem.lastTransitionAt }
    : activeExclusion && { note: activeExclusion.note || exclusionCategoryLabels[activeExclusion.category], at: activeExclusion.at };
  // What an item still needs in order to advance says nothing about one that was taken out.
  // Older exclusions carry codes that have no message any more.
  const blockCodes = excluded ? [Object.hasOwn(reviewErrorCatalog, workItem.holdCode ?? "") ? workItem.holdCode! : "ACTIVE_EXCLUSION"] : [
    ...(activeExclusion && workItem.status === "ACTIVE" ? ["ACTIVE_EXCLUSION"] : []),
    ...(sourceMissing ? ["SOURCE_NOT_READY"] : []),
    ...(workItem.holdCode ? [workItem.holdCode] : []),
    ...(naverNeedsConfirmation(naverStatus) && workItem.stage === "NAVER_VERIFICATION" ? ["NAVER_REVIEW_REQUIRED"] : []),
    ...(dining.decision.decision === "REVIEW" && workItem.stage !== "SOURCE_REVIEW" ? ["LOCAL_DINING_REVIEW_REQUIRED"] : []),
  ];

  return [workItem.id, {
    workItemId: workItem.id,
    stageVersion: workItem.stageVersion,
    sourceKind: workItem.sourceKind,
    ...(row.intakeMode ? { intakeMode: row.intakeMode } : {}),
    name: businessLicense?.businessName ?? place?.name ?? "",
    address,
    region: row.intakeRegion ?? businessLicense?.regionCode ?? regionFromAddress(place?.address ?? null),
    placeStatus: place?.status ?? null,
    naverStatus,
    naverMappedCategoryId: row.candidateNaverMappedCategoryId ?? null,
    naverMappedCategoryName: row.naverMappedCategoryName ?? null,
    naverCategoryEvidence: categoryEvidence(row.candidateNaverStatus, row.candidateNaverMappedCategoryId, row.candidateNaverEvidenceCodesJson),
    selectedCategoryId: workItem.selectedCategoryId,
    selectedCategoryName: row.selectedCategoryName,
    blockCodes,
    diningStatus: dining.decision.decision,
    diningReasons: dining.decision.reasons.map((reason) => diningReasonLabels[reason]),
    businessSubtype: businessLicense?.businessSubtype ?? null,
    naverCategoryPath: dining.naverCategory,
    ...(exclusion ? { exclusion } : {}),
  } satisfies PlaceReviewQueueRow] as const;
}

export async function listPlaceReviewWorkItems(db: AppDb, query: PlaceReviewQuery): Promise<PlaceReviewPage> {
  const conditions = reviewConditions(query);
  const total = await countReviewWorkItems(db, conditions);
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const page = Math.min(query.page, totalPages);
  const workItemIds = await queryWorkItemPageIds(db, conditions, query, page);

  if (workItemIds.length === 0) {
    return { rows: [], pagination: { page, pageSize: query.pageSize, total, totalPages } };
  }

  const hydrated = await hydrateWorkItemRows(db, workItemIds);
  const rowsById = new Map(await Promise.all(hydrated.map(shapeReviewQueueRow)));

  return {
    rows: workItemIds.flatMap((row) => {
      const hydratedRow = rowsById.get(row.id);
      return hydratedRow ? [hydratedRow] : [];
    }),
    pagination: { page, pageSize: query.pageSize, total, totalPages },
  };
}

export async function getPlaceReviewStageCounts(db: AppDb): Promise<PlaceReviewStageCounts> {
  const counts = await db.select({ stage: placeReviewWorkItems.stage, total: sql<number>`count(*)` })
    .from(placeReviewWorkItems)
    .where(eq(placeReviewWorkItems.status, "ACTIVE"))
    .groupBy(placeReviewWorkItems.stage);
  const byStage = new Map(counts.map((row) => [row.stage, Number(row.total)]));

  return {
    1: byStage.get("SOURCE_REVIEW") ?? 0,
    2: byStage.get("NAVER_VERIFICATION") ?? 0,
    3: byStage.get("CATEGORY_CONFIRMATION") ?? 0,
    4: byStage.get("DUPLICATE_REVIEW") ?? 0,
    5: byStage.get("FINAL_APPROVAL") ?? 0,
  };
}
