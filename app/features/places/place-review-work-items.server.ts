import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import { searchKakaoAddress } from "./kakao-local.server";

import type { AppDb } from "../../db/client.server";
import { loadInD1Chunks } from "../../db/d1-query-chunks";
import {
  adminAuditLogs,
  businessLicenseExclusions,
  businessLicenses,
  categories,
  naverLocalCategoryVerifications,
  placeLivenessStates,
  placeReviewWorkItems,
  places,
} from "../../db/schema";
import { REVIEW_BATCH_MAX } from "./place-review-io";
import {
  confidentAdvanceAllowed,
  confidentAdvanceSkipCode,
  evaluateReviewAdvance,
  hasManualReviewEvidence,
  type ConfidentAdvanceEvidence,
  type NaverReviewDecision,
  type ReviewBlockCode,
  type ReviewStage,
} from "./place-review-pipeline";
import { openReviewDuplicateCount, openReviewDuplicateCounts } from "./place-review-duplicates.server";
import { enforceReviewDiningExclusion, getReviewDiningContext, reviewDiningContextFromRows } from "./local-dining-review.server";
import { diningReasonLabels } from "./local-dining-policy";
import { getTerminalCategoryIds } from "../candidates/category-selection";
import { regionFromAddress } from "../regions/region-pack";

export type ReviewSourceKind = "PUBLIC_DATA" | "PLACE_SUGGESTION" | "CATEGORY_RECALL" | "LIVENESS_RECHECK";
export type NewReviewSubject =
  | { businessLicenseId: string; placeId?: never }
  | { placeId: string; businessLicenseId?: never };

type TransitionSkipCode = ReviewBlockCode | "STALE_WORK_ITEM" | "NOT_ACTIVE" | "CONFIDENT_ADVANCE_DISABLED";
type TransitionResult = { advanced: string[]; skipped: Array<{ workItemId: string; code: TransitionSkipCode }> };
type StateChangeResult = { changed: string[]; skipped: Array<{ workItemId: string; code: "STALE_WORK_ITEM" | "NOT_ACTIVE" }> };

function uniqueWorkItemIds(workItemIds: string[]) {
  const ids = [...new Set(workItemIds.filter(Boolean))];
  if (ids.length > REVIEW_BATCH_MAX) throw new Error("PLACE_REVIEW_BATCH_LIMIT_EXCEEDED");
  return ids;
}

export function newReviewWorkItemValues(input: NewReviewSubject & {
  sourceKind: ReviewSourceKind;
  now: string;
}) {
  const subjectId = input.businessLicenseId ?? input.placeId;
  return {
    id: `review:${input.sourceKind.toLowerCase()}:${subjectId}:${input.now}`,
    businessLicenseId: input.businessLicenseId ?? null,
    placeId: input.placeId ?? null,
    sourceKind: input.sourceKind,
    stage: "SOURCE_REVIEW" as const,
    status: "ACTIVE" as const,
    selectedCategoryId: null,
    categoryOverrideReason: null,
    manualEvidenceReason: null,
    stageVersion: 0,
    claimToken: null,
    claimedBy: null,
    claimedAt: null,
    lastTransitionBy: null,
    lastTransitionAt: null,
    holdCode: null,
    holdNote: null,
    completedAt: null,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

export async function createReviewWorkItem(db: AppDb, input: NewReviewSubject & {
  sourceKind: ReviewSourceKind;
  now: string;
}) {
  const values = newReviewWorkItemValues(input);
  const inserted = await db.insert(placeReviewWorkItems).values(values).onConflictDoNothing().returning();
  if (inserted[0]) await enforceReviewDiningExclusion(db, inserted[0], null, input.now);
  return values;
}

function naverDecisionForCandidate(
  status: typeof naverLocalCategoryVerifications.$inferSelect["status"] | null | undefined,
  hasManualEvidence: boolean,
): NaverReviewDecision {
  if (status === "VERIFIED") return "VERIFIED";
  if (hasManualEvidence) return "MANUAL_OVERRIDE";
  if (status === "FAILED") return "FAILED";
  if (status === "LIKELY" || status === "AMBIGUOUS") return "AMBIGUOUS";
  return "NOT_FOUND";
}

function naverDecisionForPlace(
  status: typeof placeLivenessStates.$inferSelect["naverStatus"] | null | undefined,
  hasManualEvidence: boolean,
): NaverReviewDecision {
  if (status === "MATCHED") return "MATCHED";
  if (hasManualEvidence) return "MANUAL_OVERRIDE";
  if (status === "ERROR") return "FAILED";
  if (status === "AMBIGUOUS") return "AMBIGUOUS";
  return "NOT_FOUND";
}

async function reviewEvidence(
  db: AppDb,
  workItem: typeof placeReviewWorkItems.$inferSelect,
  manualEvidenceReason?: string,
  now = new Date().toISOString(),
): Promise<ConfidentAdvanceEvidence> {
  const hasManualEvidence = hasManualReviewEvidence(manualEvidenceReason) || hasManualReviewEvidence(workItem.manualEvidenceReason);
  const [businessLicense, place, candidateNaver, placeLiveness, selectedCategory, activeExclusion] = await Promise.all([
    workItem.businessLicenseId
      ? db.query.businessLicenses.findFirst({ where: eq(businessLicenses.id, workItem.businessLicenseId) })
      : Promise.resolve(undefined),
    workItem.placeId
      ? db.query.places.findFirst({ where: eq(places.id, workItem.placeId) })
      : Promise.resolve(undefined),
    workItem.businessLicenseId
      ? db.query.naverLocalCategoryVerifications.findFirst({ where: eq(naverLocalCategoryVerifications.businessLicenseId, workItem.businessLicenseId) })
      : Promise.resolve(undefined),
    workItem.placeId
      ? db.query.placeLivenessStates.findFirst({ where: eq(placeLivenessStates.placeId, workItem.placeId) })
      : Promise.resolve(undefined),
    workItem.selectedCategoryId
      ? db.query.categories.findFirst({ where: eq(categories.id, workItem.selectedCategoryId) })
      : Promise.resolve(undefined),
    workItem.businessLicenseId
      ? db.query.businessLicenseExclusions.findFirst({ where: and(
        eq(businessLicenseExclusions.businessLicenseId, workItem.businessLicenseId),
        eq(businessLicenseExclusions.status, "ACTIVE"),
      ) })
      : Promise.resolve(undefined),
  ]);
  const mappedCategory = !selectedCategory && candidateNaver?.mappedCategoryId
    ? await db.query.categories.findFirst({ where: eq(categories.id, candidateNaver.mappedCategoryId) })
    : undefined;
  const leafCategory = selectedCategory ?? mappedCategory;
  const sourceReady = businessLicense
    ? businessLicense.normalizedStatus === "OPEN"
      && Boolean(businessLicense.roadAddress ?? businessLicense.lotAddress)
      && businessLicense.latitude != null
      && businessLicense.longitude != null
    : Boolean(place?.address && place.latitude != null && place.longitude != null);
  const openDuplicateCount = await openReviewDuplicateCount(db, workItem);
  const dining = await getReviewDiningContext(db, workItem, now);
  const activeCategories = await db.select().from(categories).where(eq(categories.isActive, true));

  return {
    sourceReady,
    naverDecision: businessLicense
      ? naverDecisionForCandidate(candidateNaver?.status, hasManualEvidence)
      : naverDecisionForPlace(placeLiveness?.naverStatus, hasManualEvidence),
    selectedCategoryId: workItem.selectedCategoryId,
    categoryActive: Boolean(leafCategory?.isActive),
    openDuplicateCount,
    activeExclusion: Boolean(activeExclusion),
    localDiningDecision: dining.decision.decision,
    categoryLeaf: Boolean(leafCategory && getTerminalCategoryIds(activeCategories).has(leafCategory.id)),
    hasManualEvidence,
  };
}

async function applyStoredLeafCategory(
  db: AppDb,
  workItem: typeof placeReviewWorkItems.$inferSelect,
  now: string,
) {
  if (workItem.selectedCategoryId || !workItem.businessLicenseId) return workItem;
  const dining = await getReviewDiningContext(db, workItem, now);
  if (dining.decision.decision === "EXCLUDE" || !dining.candidateFresh) return workItem;
  const verification = await db.query.naverLocalCategoryVerifications.findFirst({
    where: eq(naverLocalCategoryVerifications.businessLicenseId, workItem.businessLicenseId),
  });
  if (verification?.status !== "VERIFIED" || !verification.mappedCategoryId) return workItem;
  const mapped = await db.query.categories.findFirst({ where: eq(categories.id, verification.mappedCategoryId) });
  const activeCategories = await db.select().from(categories).where(eq(categories.isActive, true));
  if (!mapped?.isActive || !getTerminalCategoryIds(activeCategories).has(mapped.id)) return workItem;
  const updated = await db.update(placeReviewWorkItems).set({
    selectedCategoryId: mapped.id,
    categoryOverrideReason: null,
    updatedAt: now,
  }).where(and(
    eq(placeReviewWorkItems.id, workItem.id),
    eq(placeReviewWorkItems.stage, workItem.stage),
    eq(placeReviewWorkItems.stageVersion, workItem.stageVersion),
    eq(placeReviewWorkItems.status, "ACTIVE"),
  )).returning();
  return updated[0] ?? workItem;
}

async function chainConfidentReviewAdvance(db: AppDb, input: {
  workItemId: string;
  actorUserId: string;
  now: string;
}) {
  for (let step = 0; step < 4; step += 1) {
    const current = await db.query.placeReviewWorkItems.findFirst({ where: eq(placeReviewWorkItems.id, input.workItemId) });
    if (!current || current.status !== "ACTIVE") return;
    const withCategory = await applyStoredLeafCategory(db, current, input.now);
    const evidence = await reviewEvidence(db, withCategory, undefined, input.now);
    if (!confidentAdvanceAllowed(withCategory.stage, evidence)) return;
    const result = await advancePlaceReviewWorkItems(db, {
      workItemIds: [withCategory.id],
      expectedStage: withCategory.stage,
      expectedVersions: { [withCategory.id]: withCategory.stageVersion },
      actorUserId: input.actorUserId,
      now: input.now,
      skipChain: true,
    });
    if (!result.advanced.length) return;
  }
}

export async function advancePlaceReviewWorkItems(db: AppDb, input: {
  workItemIds: string[];
  expectedStage: ReviewStage;
  expectedVersions: Record<string, number>;
  actorUserId: string;
  now: string;
  manualEvidenceReason?: string;
  confidentAdvanceEnabled?: boolean;
  skipChain?: boolean;
}): Promise<TransitionResult> {
  const workItemIds = uniqueWorkItemIds(input.workItemIds);
  const advanced: string[] = [];
  const skipped: TransitionResult["skipped"] = [];

  for (const workItemId of workItemIds) {
    const workItem = await db.query.placeReviewWorkItems.findFirst({ where: eq(placeReviewWorkItems.id, workItemId) });
    if (!workItem || workItem.status !== "ACTIVE") {
      skipped.push({ workItemId, code: "NOT_ACTIVE" });
      continue;
    }
    if (workItem.stage !== input.expectedStage || input.expectedVersions[workItemId] !== workItem.stageVersion) {
      skipped.push({ workItemId, code: "STALE_WORK_ITEM" });
      continue;
    }

    const dining = await enforceReviewDiningExclusion(db, workItem, input.actorUserId, input.now);
    if (dining.decision.decision === "EXCLUDE") { skipped.push({ workItemId, code: "ACTIVE_EXCLUSION" }); continue; }
    const evidence = await reviewEvidence(db, workItem, input.manualEvidenceReason, input.now);
    const result = evaluateReviewAdvance(workItem.stage, evidence);
    if (!result.ok) {
      skipped.push({ workItemId, code: result.code });
      continue;
    }

    const manualEvidenceReason = hasManualReviewEvidence(input.manualEvidenceReason)
      ? input.manualEvidenceReason?.trim()
      : workItem.manualEvidenceReason;

    const changed = await db.update(placeReviewWorkItems).set({
      stage: result.nextStage,
      stageVersion: workItem.stageVersion + 1,
      manualEvidenceReason,
      lastTransitionBy: input.actorUserId,
      lastTransitionAt: input.now,
      updatedAt: input.now,
    }).where(and(
      eq(placeReviewWorkItems.id, workItem.id),
      eq(placeReviewWorkItems.stage, input.expectedStage),
      eq(placeReviewWorkItems.stageVersion, workItem.stageVersion),
      eq(placeReviewWorkItems.status, "ACTIVE"),
    )).returning({ id: placeReviewWorkItems.id });
    if (!changed.length) {
      skipped.push({ workItemId, code: "STALE_WORK_ITEM" });
      continue;
    }

    await db.insert(adminAuditLogs).values({
      id: crypto.randomUUID(),
      actorUserId: input.actorUserId,
      action: "PLACE_REVIEW_STAGE_CHANGE",
      targetType: "PLACE_REVIEW_WORK_ITEM",
      targetId: workItem.id,
      beforeState: JSON.stringify({ stage: workItem.stage, stageVersion: workItem.stageVersion }),
      afterState: JSON.stringify({ stage: result.nextStage, stageVersion: workItem.stageVersion + 1 }),
      createdAt: input.now,
    });
    advanced.push(workItemId);
  }

  if (
    input.confidentAdvanceEnabled
    && !input.skipChain
    && workItemIds.length === 1
    && advanced.length === 1
  ) {
    await chainConfidentReviewAdvance(db, {
      workItemId: advanced[0]!,
      actorUserId: input.actorUserId,
      now: input.now,
    });
  }

  return { advanced, skipped };
}

export async function advanceConfidentReviewWorkItems(db: AppDb, input: {
  workItemIds: string[];
  expectedStage: ReviewStage;
  expectedVersions: Record<string, number>;
  actorUserId: string;
  now: string;
  confidentAdvanceEnabled?: boolean;
}): Promise<TransitionResult> {
  const workItemIds = uniqueWorkItemIds(input.workItemIds);
  if (!input.confidentAdvanceEnabled) {
    return {
      advanced: [],
      skipped: workItemIds.map((workItemId) => ({ workItemId, code: "CONFIDENT_ADVANCE_DISABLED" as const })),
    };
  }

  const advanced: string[] = [];
  const skipped: TransitionResult["skipped"] = [];

  for (const workItemId of workItemIds) {
    const workItem = await db.query.placeReviewWorkItems.findFirst({ where: eq(placeReviewWorkItems.id, workItemId) });
    if (!workItem || workItem.status !== "ACTIVE") {
      skipped.push({ workItemId, code: "NOT_ACTIVE" });
      continue;
    }
    if (workItem.stage !== input.expectedStage || input.expectedVersions[workItemId] !== workItem.stageVersion) {
      skipped.push({ workItemId, code: "STALE_WORK_ITEM" });
      continue;
    }

    const dining = await enforceReviewDiningExclusion(db, workItem, input.actorUserId, input.now);
    if (dining.decision.decision === "EXCLUDE") { skipped.push({ workItemId, code: "ACTIVE_EXCLUSION" }); continue; }
    const withCategory = await applyStoredLeafCategory(db, workItem, input.now);
    const evidence = await reviewEvidence(db, withCategory, undefined, input.now);
    if (!confidentAdvanceAllowed(withCategory.stage, evidence)) {
      skipped.push({ workItemId, code: confidentAdvanceSkipCode(withCategory.stage, evidence) });
      continue;
    }

    const result = await advancePlaceReviewWorkItems(db, {
      workItemIds: [withCategory.id],
      expectedStage: withCategory.stage,
      expectedVersions: { [withCategory.id]: withCategory.stageVersion },
      actorUserId: input.actorUserId,
      now: input.now,
      confidentAdvanceEnabled: true,
    });
    if (result.advanced.length) advanced.push(workItemId);
    skipped.push(...result.skipped);
  }

  return { advanced, skipped };
}

/** One operator-triggered sweep over the queue slice a page batch cannot reach.
 * Same gates, same audit log, same conditional update as the page path; the
 * sweep only widens selection. FINAL_APPROVAL is never sweepable: publish
 * stays a human action. External calls (NAVER) are not part of this path. */
export const REVIEW_SWEEP_MAX = 100;

/** One bulk read per sweep instead of ~15 queries per item. The per-item path
 * stays for manual batches; the sweep cannot afford it (Worker subrequest cap). */
type ReviewPrefetchContext = {
  licenseById: Map<string, typeof businessLicenses.$inferSelect>;
  placeById: Map<string, typeof places.$inferSelect>;
  verificationByLicenseId: Map<string, typeof naverLocalCategoryVerifications.$inferSelect>;
  livenessByPlaceId: Map<string, typeof placeLivenessStates.$inferSelect>;
  excludedLicenseIds: Set<string>;
  categoryById: Map<string, typeof categories.$inferSelect>;
  activeCategoryLeafIds: Set<string>;
  openDuplicateCountByWorkItemId: Map<string, number>;
};

async function prefetchReviewContext(db: AppDb, workItems: Array<typeof placeReviewWorkItems.$inferSelect>): Promise<ReviewPrefetchContext> {
  const licenseIds = [...new Set(workItems.map((item) => item.businessLicenseId).filter((id): id is string => Boolean(id)))];
  const placeIds = [...new Set(workItems.map((item) => item.placeId).filter((id): id is string => Boolean(id)))];
  const [licenses, placeRows, verifications, livenessRows, exclusions, categoryRows, openDuplicateCountByWorkItemId] = await Promise.all([
    loadInD1Chunks(licenseIds, (ids) => db.select().from(businessLicenses).where(inArray(businessLicenses.id, ids)), { reservedBindings: 10 }),
    loadInD1Chunks(placeIds, (ids) => db.select().from(places).where(inArray(places.id, ids)), { reservedBindings: 10 }),
    loadInD1Chunks(licenseIds, (ids) => db.select().from(naverLocalCategoryVerifications).where(inArray(naverLocalCategoryVerifications.businessLicenseId, ids)), { reservedBindings: 10 }),
    loadInD1Chunks(placeIds, (ids) => db.select().from(placeLivenessStates).where(inArray(placeLivenessStates.placeId, ids)), { reservedBindings: 10 }),
    loadInD1Chunks(licenseIds, (ids) => db.select({ businessLicenseId: businessLicenseExclusions.businessLicenseId }).from(businessLicenseExclusions)
      .where(and(inArray(businessLicenseExclusions.businessLicenseId, ids), eq(businessLicenseExclusions.status, "ACTIVE"))), { reservedBindings: 1 }),
    db.select().from(categories),
    openReviewDuplicateCounts(db, workItems.map((item) => item.id)),
  ]);
  const verificationByLicenseId = new Map<string, typeof naverLocalCategoryVerifications.$inferSelect>();
  for (const row of verifications) {
    if (!verificationByLicenseId.has(row.businessLicenseId)) verificationByLicenseId.set(row.businessLicenseId, row);
  }
  const livenessByPlaceId = new Map<string, typeof placeLivenessStates.$inferSelect>();
  for (const row of livenessRows) {
    if (!livenessByPlaceId.has(row.placeId)) livenessByPlaceId.set(row.placeId, row);
  }
  return {
    licenseById: new Map(licenses.map((row) => [row.id, row])),
    placeById: new Map(placeRows.map((row) => [row.id, row])),
    verificationByLicenseId,
    livenessByPlaceId,
    excludedLicenseIds: new Set(exclusions.map((row) => row.businessLicenseId)),
    categoryById: new Map(categoryRows.map((row) => [row.id, row])),
    activeCategoryLeafIds: getTerminalCategoryIds(categoryRows.filter((row) => row.isActive)),
    openDuplicateCountByWorkItemId,
  };
}

/** Subject rows + dining context for one item — computed once per sweep item;
 * the dining fingerprint hash and classification do not change between chain steps. */
async function prefetchedSubjectParts(
  ctx: ReviewPrefetchContext,
  workItem: typeof placeReviewWorkItems.$inferSelect,
  now: string,
) {
  const businessLicense = workItem.businessLicenseId ? ctx.licenseById.get(workItem.businessLicenseId) : undefined;
  const place = workItem.placeId ? ctx.placeById.get(workItem.placeId) : undefined;
  const candidateNaver = workItem.businessLicenseId ? ctx.verificationByLicenseId.get(workItem.businessLicenseId) : undefined;
  const placeLiveness = workItem.placeId ? ctx.livenessByPlaceId.get(workItem.placeId) : undefined;
  const dining = await reviewDiningContextFromRows(workItem, businessLicense, place, candidateNaver, placeLiveness, now);
  return { businessLicense, place, candidateNaver, placeLiveness, dining };
}

/** Same gate inputs as `reviewEvidence`, assembled synchronously from prefetched parts. */
function evidenceFromPrefetch(
  ctx: ReviewPrefetchContext,
  workItem: typeof placeReviewWorkItems.$inferSelect,
  parts: { businessLicense?: typeof businessLicenses.$inferSelect; place?: typeof places.$inferSelect; candidateNaver?: typeof naverLocalCategoryVerifications.$inferSelect; placeLiveness?: typeof placeLivenessStates.$inferSelect; dining: Awaited<ReturnType<typeof getReviewDiningContext>> },
): ConfidentAdvanceEvidence {
  const { businessLicense, place, candidateNaver, placeLiveness, dining } = parts;
  const hasManualEvidence = hasManualReviewEvidence(workItem.manualEvidenceReason);
  const selectedCategory = workItem.selectedCategoryId ? ctx.categoryById.get(workItem.selectedCategoryId) : undefined;
  const mappedCategory = !selectedCategory && candidateNaver?.mappedCategoryId ? ctx.categoryById.get(candidateNaver.mappedCategoryId) : undefined;
  const leafCategory = selectedCategory ?? mappedCategory;
  const sourceReady = businessLicense
    ? businessLicense.normalizedStatus === "OPEN"
      && Boolean(businessLicense.roadAddress ?? businessLicense.lotAddress)
      && businessLicense.latitude != null
      && businessLicense.longitude != null
    : Boolean(place?.address && place.latitude != null && place.longitude != null);
  return {
    sourceReady,
    naverDecision: businessLicense
      ? naverDecisionForCandidate(candidateNaver?.status, hasManualEvidence)
      : naverDecisionForPlace(placeLiveness?.naverStatus, hasManualEvidence),
    selectedCategoryId: workItem.selectedCategoryId,
    categoryActive: Boolean(leafCategory?.isActive),
    openDuplicateCount: ctx.openDuplicateCountByWorkItemId.get(workItem.id) ?? 0,
    activeExclusion: Boolean(businessLicense && ctx.excludedLicenseIds.has(businessLicense.id)),
    localDiningDecision: dining.decision.decision,
    categoryLeaf: Boolean(leafCategory && ctx.activeCategoryLeafIds.has(leafCategory.id)),
    hasManualEvidence,
  };
}

async function prefetchedReviewEvidence(
  ctx: ReviewPrefetchContext,
  workItem: typeof placeReviewWorkItems.$inferSelect,
  now: string,
) {
  const parts = await prefetchedSubjectParts(ctx, workItem, now);
  return { evidence: evidenceFromPrefetch(ctx, workItem, parts), dining: parts.dining, candidateNaver: parts.candidateNaver };
}

/** Same write semantics as `applyStoredLeafCategory`, served from prefetched rows. */
async function applyStoredLeafCategoryPrefetched(
  db: AppDb,
  ctx: ReviewPrefetchContext,
  workItem: typeof placeReviewWorkItems.$inferSelect,
  dining: Awaited<ReturnType<typeof getReviewDiningContext>>,
  candidateNaver: typeof naverLocalCategoryVerifications.$inferSelect | undefined,
  now: string,
) {
  if (workItem.selectedCategoryId || !workItem.businessLicenseId) return workItem;
  if (dining.decision.decision === "EXCLUDE" || !dining.candidateFresh) return workItem;
  if (candidateNaver?.status !== "VERIFIED" || !candidateNaver.mappedCategoryId) return workItem;
  const mapped = ctx.categoryById.get(candidateNaver.mappedCategoryId);
  if (!mapped?.isActive || !ctx.activeCategoryLeafIds.has(mapped.id)) return workItem;
  const updated = await db.update(placeReviewWorkItems).set({
    selectedCategoryId: mapped.id,
    categoryOverrideReason: null,
    updatedAt: now,
    stageVersion: workItem.stageVersion + 1,
  }).where(and(
    eq(placeReviewWorkItems.id, workItem.id),
    eq(placeReviewWorkItems.stage, workItem.stage),
    eq(placeReviewWorkItems.stageVersion, workItem.stageVersion),
    eq(placeReviewWorkItems.status, "ACTIVE"),
  )).returning();
  return updated[0] ?? workItem;
}

/** Lazily-built write pair for one state change; the audit runs only when the
 * conditional update changed a row (checked after the batched phase). */
type SweepWriteOp = {
  workItemId: string;
  update: BatchItem<"sqlite">;
  audit: BatchItem<"sqlite"> | null;
  advance: boolean;
  resultIndex: number;
};

const SWEEP_WRITE_BATCH = 80;
const SWEEP_SCAN_PAGE = 100;
const SWEEP_SCAN_MAX = 500;
const SWEEP_SKIPPED_REPORT_MAX = 200;

/** The queue head is ordered by updatedAt and failing items keep that position,
 * so a fixed head window pins forever behind un-advanceable rows. Walk pages by
 * an (updatedAt, id) cursor until `cap` items are ready or a scan budget is
 * spent, whichever comes first. */
export async function sweepConfidentReviewStage(db: AppDb, input: {
  stage: ReviewStage;
  limit: number;
  dryRun: boolean;
  actorUserId: string;
  now: string;
  confidentAdvanceEnabled?: boolean;
}): Promise<{ scanned: number; ready: number; advanced: string[]; skipped: TransitionResult["skipped"] }> {
  if (input.stage === "FINAL_APPROVAL") return { scanned: 0, ready: 0, advanced: [], skipped: [] };
  const cap = Math.min(Math.max(1, Math.floor(input.limit) || 1), REVIEW_SWEEP_MAX);
  const scanCap = Math.min(Math.max(cap * 5, SWEEP_SCAN_PAGE), SWEEP_SCAN_MAX);
  const dry = input.dryRun || !input.confidentAdvanceEnabled;
  const skipped: TransitionResult["skipped"] = [];
  const processed: Array<typeof placeReviewWorkItems.$inferSelect> = [];
  let ready = 0;
  let cursorUpdatedAt: string | null = null;
  let cursorId: string | null = null;

  // Plan every item's writes in memory first, then flush them as chunked
  // db.batch calls. Per-item statements execute in order inside a batch, so
  // chained stages keep their version chain; a raced statement simply changes
  // no row and the paired audit is dropped in phase two.
  type ItemPlan = { ops: SweepWriteOp[]; fallbackSkip: TransitionSkipCode };
  const plans = new Map<string, ItemPlan>();
  const flatOps: SweepWriteOp[] = [];

  outer:
  while (ready < cap) {
    const remaining = scanCap - processed.length;
    if (remaining <= 0) break;
    const page: Array<typeof placeReviewWorkItems.$inferSelect> = await db.select()
      .from(placeReviewWorkItems)
      .where(and(
        eq(placeReviewWorkItems.stage, input.stage),
        eq(placeReviewWorkItems.status, "ACTIVE"),
        cursorId ? or(
          gt(placeReviewWorkItems.updatedAt, cursorUpdatedAt!),
          and(eq(placeReviewWorkItems.updatedAt, cursorUpdatedAt!), gt(placeReviewWorkItems.id, cursorId)),
        ) : undefined,
      ))
      .orderBy(asc(placeReviewWorkItems.updatedAt), asc(placeReviewWorkItems.id))
      .limit(Math.min(SWEEP_SCAN_PAGE, remaining));
    if (!page.length) break;
    const tail = page[page.length - 1]!;
    cursorUpdatedAt = tail.updatedAt;
    cursorId = tail.id;
    const ctx = await prefetchReviewContext(db, page);
    for (const workItem of page) {
      processed.push(workItem);
      if (dry) {
        const { evidence, dining, candidateNaver } = await prefetchedReviewEvidence(ctx, workItem, input.now);
        const withCategory = await applyStoredLeafCategoryPrefetched(db, ctx, workItem, dining, candidateNaver, input.now);
        const activeEvidence = withCategory === workItem ? evidence : (await prefetchedReviewEvidence(ctx, withCategory, input.now)).evidence;
        if (confidentAdvanceAllowed(withCategory.stage, activeEvidence)) ready += 1;
        else skipped.push({ workItemId: workItem.id, code: confidentAdvanceSkipCode(withCategory.stage, activeEvidence) });
      } else {
        let eligible = false;
        const { ops, fallbackSkip } = await planWorkItemAdvance(db, ctx, workItem, input, flatOps);
        plans.set(workItem.id, { ops, fallbackSkip });
        eligible = ops.some((op) => op.advance);
        if (eligible) ready += 1;
      }
      if (ready >= cap) continue outer;
    }
    if (page.length < Math.min(SWEEP_SCAN_PAGE, remaining)) break;
  }
  const scanned = processed.length;
  if (!scanned) return { scanned: 0, ready: 0, advanced: [], skipped: [] };
  if (dry) return { scanned, ready, advanced: [], skipped: skipped.slice(0, SWEEP_SKIPPED_REPORT_MAX) };

  const changed: boolean[] = new Array(flatOps.length).fill(false);
  for (let i = 0; i < flatOps.length; i += SWEEP_WRITE_BATCH) {
    const chunk = flatOps.slice(i, i + SWEEP_WRITE_BATCH).map((op) => op.update) as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]];
    const results = await db.batch(chunk);
    results.forEach((resultRows, offset) => { changed[i + offset] = Boolean((resultRows as Array<{ id: string }>)?.length); });
  }
  const auditStatements = flatOps.filter((op) => op.audit && changed[op.resultIndex]).map((op) => op.audit!);
  for (let i = 0; i < auditStatements.length; i += SWEEP_WRITE_BATCH) {
    await db.batch(auditStatements.slice(i, i + SWEEP_WRITE_BATCH) as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  }
  const advanced: string[] = [];
  for (const workItem of processed) {
    const plan = plans.get(workItem.id)!;
    if (plan.ops.some((op) => op.advance && changed[op.resultIndex])) advanced.push(workItem.id);
    else if (plan.ops.some((op) => op.advance)) skipped.push({ workItemId: workItem.id, code: "STALE_WORK_ITEM" });
    else skipped.push({ workItemId: workItem.id, code: plan.fallbackSkip });
  }
  return { scanned, ready: advanced.length, advanced, skipped: skipped.slice(0, SWEEP_SKIPPED_REPORT_MAX) };
}

/** One item's write plan for a real sweep; factored out of the page loop so the
 * per-item semantics stay byte-for-byte with the previous implementation. */
async function planWorkItemAdvance(
  db: AppDb,
  ctx: Awaited<ReturnType<typeof prefetchReviewContext>>,
  workItem: typeof placeReviewWorkItems.$inferSelect,
  input: { actorUserId: string; now: string },
  flatOps: SweepWriteOp[],
): Promise<{ ops: SweepWriteOp[]; fallbackSkip: TransitionSkipCode }> {
  const ops: SweepWriteOp[] = [];
  let fallbackSkip: TransitionSkipCode = "STALE_WORK_ITEM";
  let current = workItem;
  const parts = await prefetchedSubjectParts(ctx, workItem, input.now);
  const { dining, candidateNaver } = parts;
  for (let step = 0; step < 4; step += 1) {
    let activeEvidence = evidenceFromPrefetch(ctx, current, parts);
    if (dining.decision.decision === "EXCLUDE") {
      // Same write shape as enforceReviewDiningExclusion, deferred into the sweep batch.
      const note = [...dining.decision.reasons.map((reason) => diningReasonLabels[reason]), ...dining.decision.matchedRules].join(" · ");
      ops.push({
        workItemId: workItem.id, advance: false, resultIndex: flatOps.length,
        update: db.update(placeReviewWorkItems).set({ status: "EXCLUDED", holdCode: "AUTO_LOCAL_DINING_EXCLUSION", holdNote: note,
          stageVersion: current.stageVersion + 1, lastTransitionBy: input.actorUserId, lastTransitionAt: input.now, updatedAt: input.now })
          .where(and(eq(placeReviewWorkItems.id, current.id), eq(placeReviewWorkItems.status, "ACTIVE"), eq(placeReviewWorkItems.stageVersion, current.stageVersion), isNull(placeReviewWorkItems.claimToken)))
          .returning({ id: placeReviewWorkItems.id }),
        audit: db.insert(adminAuditLogs).values({ id: crypto.randomUUID(), actorUserId: input.actorUserId, action: "PLACE_REVIEW_AUTO_EXCLUDE_LOCAL_DINING",
          targetType: "PLACE_REVIEW_WORK_ITEM", targetId: current.id, beforeState: JSON.stringify({ stage: current.stage, status: current.status }),
          afterState: JSON.stringify({ status: "EXCLUDED", ...dining.decision }), createdAt: input.now }),
      });
      flatOps.push(ops[ops.length - 1]!);
      return { ops, fallbackSkip: "ACTIVE_EXCLUSION" };
    }
    const leafCategoryId = !current.selectedCategoryId && current.businessLicenseId && dining.candidateFresh
      && candidateNaver?.status === "VERIFIED" && candidateNaver.mappedCategoryId
      && ctx.categoryById.get(candidateNaver.mappedCategoryId)?.isActive && ctx.activeCategoryLeafIds.has(candidateNaver.mappedCategoryId)
      ? candidateNaver.mappedCategoryId : null;
    if (leafCategoryId) {
      ops.push({
        workItemId: workItem.id, advance: false, resultIndex: flatOps.length,
        update: db.update(placeReviewWorkItems).set({ selectedCategoryId: leafCategoryId, categoryOverrideReason: null, updatedAt: input.now, stageVersion: current.stageVersion + 1 })
          .where(and(eq(placeReviewWorkItems.id, current.id), eq(placeReviewWorkItems.stage, current.stage), eq(placeReviewWorkItems.stageVersion, current.stageVersion), eq(placeReviewWorkItems.status, "ACTIVE")))
          .returning({ id: placeReviewWorkItems.id }),
        audit: null,
      });
      flatOps.push(ops[ops.length - 1]!);
      current = { ...current, selectedCategoryId: leafCategoryId, categoryOverrideReason: null, stageVersion: current.stageVersion + 1, updatedAt: input.now };
      activeEvidence = evidenceFromPrefetch(ctx, current, parts);
    }
    if (!confidentAdvanceAllowed(current.stage, activeEvidence)) {
      return { ops, fallbackSkip: confidentAdvanceSkipCode(current.stage, activeEvidence) };
    }
    const evaluation = evaluateReviewAdvance(current.stage, activeEvidence);
    if (!evaluation.ok) {
      return { ops, fallbackSkip: evaluation.code };
    }
    ops.push({
      workItemId: workItem.id, advance: true, resultIndex: flatOps.length,
      update: db.update(placeReviewWorkItems).set({ stage: evaluation.nextStage, stageVersion: current.stageVersion + 1,
        manualEvidenceReason: current.manualEvidenceReason, lastTransitionBy: input.actorUserId, lastTransitionAt: input.now, updatedAt: input.now })
        .where(and(eq(placeReviewWorkItems.id, current.id), eq(placeReviewWorkItems.stage, current.stage), eq(placeReviewWorkItems.stageVersion, current.stageVersion), eq(placeReviewWorkItems.status, "ACTIVE")))
        .returning({ id: placeReviewWorkItems.id }),
      audit: db.insert(adminAuditLogs).values({ id: crypto.randomUUID(), actorUserId: input.actorUserId, action: "PLACE_REVIEW_STAGE_CHANGE",
        targetType: "PLACE_REVIEW_WORK_ITEM", targetId: current.id, beforeState: JSON.stringify({ stage: current.stage, stageVersion: current.stageVersion }),
        afterState: JSON.stringify({ stage: evaluation.nextStage, stageVersion: current.stageVersion + 1 }), createdAt: input.now }),
    });
    flatOps.push(ops[ops.length - 1]!);
    current = { ...current, stage: evaluation.nextStage, stageVersion: current.stageVersion + 1, updatedAt: input.now };
  }
  return { ops, fallbackSkip };
}

async function changeReviewItemStatus(
  db: AppDb,
  input: {
    workItemIds: string[];
    actorUserId: string;
    code: string;
    note: string;
    now: string;
    status: "ON_HOLD" | "EXCLUDED";
    action: "PLACE_REVIEW_HOLD" | "PLACE_REVIEW_EXCLUDE";
  },
): Promise<StateChangeResult> {
  const workItemIds = uniqueWorkItemIds(input.workItemIds);
  const changed: string[] = [];
  const skipped: StateChangeResult["skipped"] = [];

  for (const workItemId of workItemIds) {
    const workItem = await db.query.placeReviewWorkItems.findFirst({ where: eq(placeReviewWorkItems.id, workItemId) });
    if (!workItem || workItem.status !== "ACTIVE") {
      skipped.push({ workItemId, code: "NOT_ACTIVE" });
      continue;
    }
    const updated = await db.update(placeReviewWorkItems).set({
      status: input.status,
      holdCode: input.code.trim() || null,
      holdNote: input.note.trim() || null,
      lastTransitionBy: input.actorUserId,
      lastTransitionAt: input.now,
      updatedAt: input.now,
    }).where(and(
      eq(placeReviewWorkItems.id, workItem.id),
      eq(placeReviewWorkItems.status, "ACTIVE"),
      eq(placeReviewWorkItems.stageVersion, workItem.stageVersion),
    )).returning({ id: placeReviewWorkItems.id });
    if (!updated.length) {
      skipped.push({ workItemId, code: "STALE_WORK_ITEM" });
      continue;
    }
    await db.insert(adminAuditLogs).values({
      id: crypto.randomUUID(), actorUserId: input.actorUserId, action: input.action,
      targetType: "PLACE_REVIEW_WORK_ITEM", targetId: workItem.id,
      beforeState: JSON.stringify({ status: workItem.status, stage: workItem.stage }),
      afterState: JSON.stringify({ status: input.status, code: input.code.trim(), note: input.note.trim() }),
      createdAt: input.now,
    });
    changed.push(workItemId);
  }

  return { changed, skipped };
}

export function holdPlaceReviewItems(db: AppDb, input: {
  workItemIds: string[];
  actorUserId: string;
  code: string;
  note: string;
  now: string;
}) {
  return changeReviewItemStatus(db, { ...input, status: "ON_HOLD", action: "PLACE_REVIEW_HOLD" });
}

export function excludePlaceReviewItems(db: AppDb, input: {
  workItemIds: string[];
  actorUserId: string;
  code: string;
  note: string;
  now: string;
}) {
  return changeReviewItemStatus(db, { ...input, status: "EXCLUDED", action: "PLACE_REVIEW_EXCLUDE" });
}

/** Creates a fresh bounded recheck instead of rewriting the historical exclusion. */
export async function reopenExcludedPlaceReviewItem(db: AppDb, input: {
  workItemId: string;
  reopenedWorkItemId?: string;
  actorUserId: string;
  reason: string;
  now: string;
}) {
  const reason = input.reason.trim();
  if (!hasManualReviewEvidence(reason)) throw new Error("REOPEN_REASON_REQUIRED");
  const original = await db.query.placeReviewWorkItems.findFirst({ where: eq(placeReviewWorkItems.id, input.workItemId) });
  if (!original || original.status !== "EXCLUDED") throw new Error("REVIEW_ITEM_NOT_EXCLUDED");
  if (!original.placeId) throw new Error("REOPEN_PLACE_REQUIRED");
  const place = await db.query.places.findFirst({ where: eq(places.id, original.placeId) });
  if (!place) throw new Error("REOPEN_PLACE_MISSING");
  if (place.status !== "DRAFT" && place.status !== "HIDDEN") throw new Error("REOPEN_PLACE_STATUS_INVALID");
  const active = await db.query.placeReviewWorkItems.findFirst({ where: and(
    eq(placeReviewWorkItems.placeId, original.placeId),
    inArray(placeReviewWorkItems.status, ["ACTIVE", "ON_HOLD"]),
  ) });
  if (active) throw new Error("ACTIVE_REVIEW_EXISTS");
  const values = {
    ...newReviewWorkItemValues({ placeId: original.placeId, sourceKind: "LIVENESS_RECHECK", now: input.now }),
    id: input.reopenedWorkItemId ?? crypto.randomUUID(),
  };
  await db.batch([
    db.insert(placeReviewWorkItems).values(values),
    db.insert(adminAuditLogs).values({
      id: crypto.randomUUID(), actorUserId: input.actorUserId, action: "PLACE_REVIEW_EXCLUSION_REOPENED",
      targetType: "PLACE_REVIEW_WORK_ITEM", targetId: values.id,
      beforeState: JSON.stringify({ workItemId: original.id, stage: original.stage, status: original.status, holdCode: original.holdCode, holdNote: original.holdNote }),
      afterState: JSON.stringify({ workItemId: values.id, sourceKind: values.sourceKind, stage: values.stage, status: values.status, reason }),
      createdAt: input.now,
    }),
  ]);
  return { workItemId: values.id, placeId: original.placeId, sourceWorkItemId: original.id };
}

type AutoNonFoodSkipCode = "NOT_ACTIVE" | "NOT_SOURCE_REVIEW" | "NOT_NON_FOOD" | "STALE_WORK_ITEM";

export async function autoExcludeNonFoodReviewItems(db: AppDb, input: {
  workItemIds: string[];
  actorUserId: string;
  now: string;
}): Promise<{ changed: string[]; skipped: Array<{ workItemId: string; code: AutoNonFoodSkipCode }> }> {
  const workItemIds = uniqueWorkItemIds(input.workItemIds);
  const changed: string[] = [];
  const skipped: Array<{ workItemId: string; code: AutoNonFoodSkipCode }> = [];

  for (const workItemId of workItemIds) {
    const workItem = await db.query.placeReviewWorkItems.findFirst({ where: eq(placeReviewWorkItems.id, workItemId) });
    if (!workItem || workItem.status !== "ACTIVE") {
      skipped.push({ workItemId, code: "NOT_ACTIVE" });
      continue;
    }
    if (workItem.stage !== "SOURCE_REVIEW") {
      skipped.push({ workItemId, code: "NOT_SOURCE_REVIEW" });
      continue;
    }

    const result = await enforceReviewDiningExclusion(db, workItem, input.actorUserId, input.now);
    if (result.decision.decision !== "EXCLUDE") {
      skipped.push({ workItemId, code: "NOT_NON_FOOD" });
      continue;
    }
    if (!result.excluded) {
      skipped.push({ workItemId, code: "STALE_WORK_ITEM" });
      continue;
    }
    changed.push(workItemId);
  }

  return { changed, skipped };
}

export async function updateReviewItemAddresses(db: AppDb, input: {
  workItemIds: string[];
  addressByWorkItem: Record<string, string>;
  actorUserId: string;
  now: string;
}) {
  const workItemIds = uniqueWorkItemIds(input.workItemIds);
  const changed: string[] = [];
  const skipped: Array<{ workItemId: string; code: "NOT_ACTIVE" | "REVIEW_ADDRESS_REQUIRED" | "REVIEW_ADDRESS_REGION_INVALID" }> = [];

  for (const workItemId of workItemIds) {
    const address = input.addressByWorkItem[workItemId]?.trim() ?? "";
    if (!address) {
      skipped.push({ workItemId, code: "REVIEW_ADDRESS_REQUIRED" });
      continue;
    }
    const region = regionFromAddress(address);
    if (!region) {
      skipped.push({ workItemId, code: "REVIEW_ADDRESS_REGION_INVALID" });
      continue;
    }

    const workItem = await db.query.placeReviewWorkItems.findFirst({ where: eq(placeReviewWorkItems.id, workItemId) });
    if (!workItem || workItem.status !== "ACTIVE" || workItem.stage !== "NAVER_VERIFICATION") {
      skipped.push({ workItemId, code: "NOT_ACTIVE" });
      continue;
    }

    if (workItem.businessLicenseId) {
      const license = await db.query.businessLicenses.findFirst({ where: eq(businessLicenses.id, workItem.businessLicenseId) });
      const current = (license?.roadAddress ?? license?.lotAddress ?? "").trim();
      if (current !== address || license?.regionCode !== region) {
        await db.update(businessLicenses).set({
          roadAddress: address,
          regionCode: region,
          latitude: current === address ? license?.latitude ?? null : null,
          longitude: current === address ? license?.longitude ?? null : null,
          updatedAt: input.now,
        }).where(eq(businessLicenses.id, workItem.businessLicenseId));
        await db.delete(naverLocalCategoryVerifications).where(eq(naverLocalCategoryVerifications.businessLicenseId, workItem.businessLicenseId));
      }
    } else if (workItem.placeId) {
      const place = await db.query.places.findFirst({ where: eq(places.id, workItem.placeId) });
      if ((place?.address ?? "").trim() !== address) {
        await db.update(places).set({ address, updatedAt: input.now }).where(eq(places.id, workItem.placeId));
        await db.delete(placeLivenessStates).where(eq(placeLivenessStates.placeId, workItem.placeId));
      }
    } else {
      skipped.push({ workItemId, code: "NOT_ACTIVE" });
      continue;
    }

    await db.update(placeReviewWorkItems).set({ updatedAt: input.now }).where(eq(placeReviewWorkItems.id, workItem.id));
    await db.insert(adminAuditLogs).values({
      id: crypto.randomUUID(),
      actorUserId: input.actorUserId,
      action: "PLACE_REVIEW_ADDRESS_UPDATE",
      targetType: "PLACE_REVIEW_WORK_ITEM",
      targetId: workItem.id,
      beforeState: JSON.stringify({ subject: workItem.businessLicenseId ? "BUSINESS_LICENSE" : "PLACE" }),
      afterState: JSON.stringify({ address, region }),
      createdAt: input.now,
    });
    changed.push(workItemId);
  }

  return { changed, skipped };
}

const GEOCODE_BATCH_MAX = 50;

/** Bounded coordinate repair: fills missing license coordinates for ACTIVE
 * SOURCE_REVIEW items via the governed Kakao address search so the SOURCE gate
 * (OPEN+address+coords) can pass them. Not a stage transition; writes audit. */
export async function geocodeMissingReviewCoords(db: AppDb, input: {
  limit: number;
  actorUserId: string;
  now: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
}) {
  const cap = Math.min(Math.max(1, Math.floor(input.limit) || 1), GEOCODE_BATCH_MAX);
  const rows = await db.select({ id: placeReviewWorkItems.id, licenseId: businessLicenses.id, road: businessLicenses.roadAddress, lot: businessLicenses.lotAddress })
    .from(placeReviewWorkItems)
    .innerJoin(businessLicenses, eq(placeReviewWorkItems.businessLicenseId, businessLicenses.id))
    .where(and(eq(placeReviewWorkItems.stage, "SOURCE_REVIEW"), eq(placeReviewWorkItems.status, "ACTIVE"), sql`${businessLicenses.latitude} is null or ${businessLicenses.longitude} is null`))
    .orderBy(asc(placeReviewWorkItems.updatedAt))
    .limit(cap);
  const geocoded: string[] = [];
  const skipped: Array<{ workItemId: string; code: string }> = [];
  for (const row of rows) {
    const query = row.road?.trim() || row.lot?.trim() || "";
    if (!query) { skipped.push({ workItemId: row.id, code: "GEOCODE_ADDRESS_REQUIRED" }); continue; }
    let hit: { longitude: number; latitude: number } | null = null;
    try {
      hit = await searchKakaoAddress({ apiKey: input.apiKey, query, fetchImpl: input.fetchImpl });
    } catch (error) {
      skipped.push({ workItemId: row.id, code: error instanceof Error && "code" in error ? (error as { code: string }).code : "GEOCODE_FAILED" });
      continue;
    }
    if (!hit) { skipped.push({ workItemId: row.id, code: "GEOCODE_NO_MATCH" }); continue; }
    await db.update(businessLicenses).set({ latitude: hit.latitude, longitude: hit.longitude, updatedAt: input.now }).where(and(eq(businessLicenses.id, row.licenseId), sql`${businessLicenses.latitude} is null or ${businessLicenses.longitude} is null`));
    await db.insert(adminAuditLogs).values({ id: crypto.randomUUID(), actorUserId: input.actorUserId, action: "PLACE_REVIEW_GEOCODE_COORDS", targetType: "place_review_work_item", targetId: row.id, beforeState: JSON.stringify({ latitude: null, longitude: null }), afterState: JSON.stringify(hit), createdAt: input.now });
    geocoded.push(row.id);
  }
  return { scanned: rows.length, geocoded, skipped };
}
