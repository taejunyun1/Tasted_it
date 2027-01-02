import { and, desc, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import type { AppDb } from "../../db/client.server";
import {
  adminAuditLogs,
  businessLicenseExclusions,
  businessLicenses,
  placeIntakeReviewLinks,
  placeReviewWorkItems,
  places,
  placeSlugRedirects,
} from "../../db/schema";
import { overrideCandidateExclusion } from "../candidates/candidate.server";
import { getReviewDiningContext } from "./local-dining-review.server";
import type { ReviewErrorCode } from "./place-review-errors";
import { hasManualReviewEvidence } from "./place-review-pipeline";
import { newReviewWorkItemValues, uniqueWorkItemIds } from "./place-review-work-items.server";

type WorkItem = typeof placeReviewWorkItems.$inferSelect;
type RestoreContext = { actorUserId: string; reason: string; now: string };

/** Takes back an administrator's exclusion and returns the subject to the first review stage.
 * The excluded item is kept as history and a new one carries the review. */
export async function restoreExcludedReviewItems(db: AppDb, input: RestoreContext & {
  workItemIds: string[];
  expectedVersions: Record<string, number>;
}) {
  const context = { actorUserId: input.actorUserId, reason: input.reason.trim(), now: input.now };
  if (!hasManualReviewEvidence(context.reason)) throw new Error("RESTORE_REASON_REQUIRED");
  const restored: string[] = [];
  const skipped: Array<{ workItemId: string; code: ReviewErrorCode }> = [];
  for (const workItemId of uniqueWorkItemIds(input.workItemIds)) {
    const item = await db.query.placeReviewWorkItems.findFirst({ where: eq(placeReviewWorkItems.id, workItemId) });
    const code = item?.stageVersion === input.expectedVersions[workItemId] && item
      ? await restoreItem(db, item, context)
      : "STALE_WORK_ITEM";
    if (code) skipped.push({ workItemId, code });
    else restored.push(workItemId);
  }
  return { restored, skipped };
}

/** Returns why the item cannot come back, or null once it has. */
async function restoreItem(db: AppDb, item: WorkItem, context: RestoreContext): Promise<ReviewErrorCode | null> {
  const [exclusion, license, place, intakeLink] = await Promise.all([
    activeExclusion(db, item),
    item.businessLicenseId ? db.query.businessLicenses.findFirst({ where: eq(businessLicenses.id, item.businessLicenseId) }) : undefined,
    item.placeId ? db.query.places.findFirst({ where: eq(places.id, item.placeId) }) : undefined,
    db.query.placeIntakeReviewLinks.findFirst({ where: eq(placeIntakeReviewLinks.workItemId, item.id) }),
  ]);
  // Candidates excluded before the pipeline existed still have an active item that cannot advance.
  const blocked = item.status === "ACTIVE" && Boolean(exclusion);
  if (item.status !== "EXCLUDED" && !blocked) return "REVIEW_NOT_EXCLUDED";
  const open = license
    ? license.normalizedStatus === "OPEN" && license.reviewStatus === "PENDING"
    : place && place.status !== "PUBLISHED" && place.closedAt === null && !await wasMerged(db, place.slug);
  if (!open) return "RESTORE_SUBJECT_CLOSED";
  const dining = await getReviewDiningContext(db, item, context.now);
  if (dining.decision.decision === "EXCLUDE") return "AUTO_LOCAL_DINING_EXCLUSION";

  const statements: BatchItem<"sqlite">[] = exclusion
    ? overrideCandidateExclusion(db, { candidateId: exclusion.businessLicenseId, ...context })
    : [];
  if (!blocked) {
    // The link cannot move to a new item, and without it the intake guards on publishing would be gone.
    if (intakeLink) return "RESTORE_INTAKE_LINKED";
    const replaced = await replacementCode(db, item);
    if (replaced) return replaced;
    statements.push(...reopenStatements(db, item, context));
  }
  const [first, ...rest] = statements;
  try {
    if (first) await db.batch([first, ...rest]);
  } catch (error) {
    // Another administrator restored it in the meantime. The batch wrote nothing.
    if (blocked && !await activeExclusion(db, item)) return "REVIEW_NOT_EXCLUDED";
    const replaced = blocked ? null : await replacementCode(db, item);
    if (replaced) return replaced;
    throw error;
  }
  return null;
}

async function activeExclusion(db: AppDb, item: WorkItem) {
  if (!item.businessLicenseId) return undefined;
  return db.query.businessLicenseExclusions.findFirst({ where: and(
    eq(businessLicenseExclusions.businessLicenseId, item.businessLicenseId),
    eq(businessLicenseExclusions.status, "ACTIVE"),
  ) });
}

/** Only the latest item of a subject can come back: an older screen must not undo a newer decision. */
async function replacementCode(db: AppDb, item: WorkItem): Promise<ReviewErrorCode | null> {
  const items = await db.select({ id: placeReviewWorkItems.id, status: placeReviewWorkItems.status })
    .from(placeReviewWorkItems)
    .where(item.businessLicenseId
      ? eq(placeReviewWorkItems.businessLicenseId, item.businessLicenseId)
      : eq(placeReviewWorkItems.placeId, item.placeId!))
    .orderBy(desc(placeReviewWorkItems.createdAt), desc(placeReviewWorkItems.id));
  if (items.some(({ status }) => status === "ACTIVE" || status === "ON_HOLD")) return "ACTIVE_REVIEW_EXISTS";
  return items[0]?.id === item.id ? null : "STALE_WORK_ITEM";
}

/** A merge hides the absorbed place and leaves its address pointing at the place that took it over. */
async function wasMerged(db: AppDb, slug: string) {
  return Boolean(await db.query.placeSlugRedirects.findFirst({ where: eq(placeSlugRedirects.oldSlug, slug) }));
}

function reopenStatements(db: AppDb, item: WorkItem, { actorUserId, reason, now }: RestoreContext): BatchItem<"sqlite">[] {
  const values = {
    ...newReviewWorkItemValues(item.businessLicenseId
      ? { businessLicenseId: item.businessLicenseId, sourceKind: item.sourceKind, now }
      : { placeId: item.placeId!, sourceKind: "LIVENESS_RECHECK", now }),
    id: crypto.randomUUID(),
  };
  return [
    db.insert(placeReviewWorkItems).values(values),
    db.insert(adminAuditLogs).values({
      id: crypto.randomUUID(), actorUserId, action: "PLACE_REVIEW_EXCLUSION_REOPENED",
      targetType: "PLACE_REVIEW_WORK_ITEM", targetId: values.id,
      beforeState: JSON.stringify({ workItemId: item.id, stage: item.stage, status: item.status, holdCode: item.holdCode, holdNote: item.holdNote }),
      afterState: JSON.stringify({ workItemId: values.id, sourceKind: values.sourceKind, stage: values.stage, status: values.status, reason }),
      createdAt: now,
    }),
  ];
}
