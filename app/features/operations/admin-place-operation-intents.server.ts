import { env } from "cloudflare:workers";
import { data, redirect } from "react-router";
import { z } from "zod";

import type { AppDb } from "../../db/client.server";
import { assertNaverLocalSearchEnabled, createNaverLocalSearchAdapter, NaverLocalSearchError } from "../candidates/naver-local-search.server";
import { isAccountRestrictedError, ACCOUNT_RESTRICTED_MESSAGE } from "../auth/member-access.server";
import {
  checkClearExclusionsRequest,
  checkCorrectionApplyRequest,
  checkCorrectionTransitionRequest,
  checkLivenessResolveRequest,
  checkMergeRequest,
  correctionOperationsHref,
  operationsErrorMessage,
} from "../places/place-operations-io";
import type { ReviewSkippedItem } from "../../components/admin/PlaceReviewSkippedResults";
import { applyPlaceCorrection, transitionPlaceCorrection } from "../places/place-correction.server";
import { commitPlaceAdminOperation } from "../places/place-admin.server";
import type { PlaceAdminCommand } from "../places/place-admin";
import { confirmReviewItemCategories } from "../places/place-review-category.server";
import { resolveReviewDuplicates } from "../places/place-review-duplicates.server";
import { verifyReviewItemsWithNaver } from "../places/place-review-naver.server";
import { reviewErrorMessage } from "../places/place-review-errors";
import { checkReviewRequest } from "../places/place-review-io";
import { confirmLocalDiningReview } from "../places/local-dining-review.server";
import { advanceConfidentReviewWorkItems, advancePlaceReviewWorkItems, autoExcludeNonFoodReviewItems, excludePlaceReviewItems, holdPlaceReviewItems, sweepConfidentReviewStage, geocodeMissingReviewCoords, updateReviewItemAddresses } from "../places/place-review-work-items.server";
import { restoreExcludedReviewItems } from "../places/place-review-restore.server";
import { applyCategoryFallback } from "../places/place-category-fallback.server";
import { clearRecommendationExclusions, resolvePlaceLivenessCase } from "../places/place-revalidation.server";
import { checkSuggestionApprovalRequest, checkSuggestionTransitionRequest, suggestionApprovalErrorMessage } from "../places/place-suggestion-io";
import { approvePlaceSuggestion, transitionPlaceSuggestion } from "../places/place-suggestion.server";

const PRIVATE = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export function placeOperationFailure(error:unknown) {
  if(isAccountRestrictedError(error)) return data({ok:false,error:ACCOUNT_RESTRICTED_MESSAGE},{status:403,headers:PRIVATE});
  const code=error instanceof Error?error.message:"UNKNOWN";
  const message=code==="PLACE_ADMIN_PREVIEW_REQUIRED"?"공개 상태 변경은 장소 공개·회수 미리보기에서 진행해 주세요.":code==="PLACE_ADMIN_RESTRICTED_PARTICIPANT"?"제한된 회원의 반응 또는 저장 이동이 포함되어 처리할 수 없습니다.":code==="ADMIN_OPERATION_CONFLICT"?"미리보기 뒤 대상이나 연결 자료가 바뀌어 변경을 적용하지 않았습니다. 다시 준비해 주세요.":code==="ADMIN_OPERATION_RESULT_UNKNOWN"?"결과를 확인하지 못했습니다. 같은 작업 주소에서 확정 영수증을 다시 확인해 주세요.":code==="PLACE_ADMIN_SNAPSHOT_TOO_LARGE"?"연결 자료가 한 번에 처리할 수 있는 범위를 넘습니다. 운영 담당자의 별도 검토가 필요합니다.":code==="PLACE_ADMIN_NOT_ELIGIBLE"?"현재 공개·병합 조건을 충족하지 않습니다. 대상 상태와 근거를 다시 확인해 주세요.":"변경 입력·현재 권한·미리보기 만료 여부를 확인한 뒤 다시 준비해 주세요.";
  return data({ok:false,error:message},{status:code==="ADMIN_OPERATION_RESULT_UNKNOWN"?503:code==="ADMIN_REQUIRED"?403:code==="ADMIN_OPERATION_CONFLICT"?409:400,headers:PRIVATE});
}
export function operationPath(operationId: string, correctionPage?: number) {
  return correctionPage === undefined ? `/admin/place-operations?operation=${encodeURIComponent(operationId)}`
    : correctionOperationsHref(correctionPage, operationId);
}

export function reviewActionError(code: string, extra?: { batchId?: string; skipped?: ReviewSkippedItem[] }) {
  const mapped = reviewErrorMessage(code);
  return data({ ok: false, error: mapped.message, code: mapped.code, ...extra }, { status: 400 });
}

export function reviewCaughtError(error: unknown, extra?: { batchId?: string }) {
  const code = error instanceof NaverLocalSearchError ? error.code : error instanceof Error ? error.message : "UNKNOWN";
  if (reviewErrorMessage(code).code === "UNKNOWN") {
    // A failed query carries its bound values in message, so only the database's own reason is logged.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message.slice(0, 200) : null;
    console.error("PLACE_REVIEW_UNEXPECTED", { code: /^[A-Z0-9_]{1,80}$/.test(code) ? code : "UNEXPECTED", cause });
  }
  return reviewActionError(code, extra);
}

function operationsActionError(code: string) {
  return data({ ok: false, error: operationsErrorMessage(code), code }, { status: code === "CORRECTION_STALE" ? 409 : 400 });
}

function operationsCaughtError(error: unknown) {
  if(error instanceof Error && error.message==="PLACE_ADMIN_PREVIEW_REQUIRED") return placeOperationFailure(error);
  return operationsActionError(error instanceof Error ? error.message : "UNKNOWN");
}

function suggestionDecisionFailure(code: string, suggestionId: string, suggestionIntent: "approve" | "transition") {
  const conflict = ["SUGGESTION_NOT_REVIEWABLE", "SUGGESTION_STALE", "SUGGESTION_UNCHANGED"].includes(code);
  return data({ ok: false, error: suggestionApprovalErrorMessage(code), code, suggestionId, suggestionIntent },
    { status: conflict ? 409 : code === "ADMIN_REQUIRED" ? 403 : 400, headers: PRIVATE });
}

export type PlaceOperationCaller = { actorUserId: string; sessionId: string; now: string };

/** Everything an intent handler needs from the action: the parsed form, the
 * database, the acting admin, and the operation preparation closure. */
export type PlaceOperationIntentContext = {
  intent: string;
  form: FormData;
  db: AppDb;
  now: string;
  admin: { id: string };
  caller: PlaceOperationCaller;
  correctionPage: number | undefined;
  prepare: (command: PlaceAdminCommand, page?: number) => Promise<Response>;
  confidentAdvanceEnabled: boolean;
};

/** Adds the batch review-work-item context parsed once per request. */
export type ReviewIntentContext = PlaceOperationIntentContext & {
  batchId: string;
  workItemIds: string[];
  versions: Record<string, number>;
  automaticWorkItemIds: string[];
  expectedStage: string;
  reason: string;
  confirmPublish: string;
  confirmLocalDining: string;
  categoryByWorkItem: Record<string, string>;
  addressByWorkItem: Record<string, string>;
  checked: Extract<ReturnType<typeof checkReviewRequest>, { ok: true }>;
};

type AnyPlaceOperationIntentHandler = typeof handleConfirmPlaceOperation
  | typeof handleRecallOrRestoreRecall
  | typeof handleApproveSuggestion
  | typeof handleTransitionSuggestion
  | typeof handleApplyCorrection
  | typeof handlePrepareCorrectionRecall
  | typeof handleTransitionCorrection
  | typeof handleMerge
  | typeof handleResolveLiveness
  | typeof handleClearRecommendationExclusions
  | typeof handleAutoExcludeNonFoodReviewItems
  | typeof handleVerifyReviewItemsWithNaver
  | typeof handleAutoVerifyReviewItemWithNaver
  | typeof handleAdvanceConfidentReviewItems
  | typeof handleSweepConfidentReviewStage
  | typeof handleConfirmLocalDining
  | typeof handleConfirmReviewCategories
  | typeof handleResolveReviewDuplicates
  | typeof handlePublishReviewItems
  | typeof handleAdvanceReviewItems
  | typeof handleApproveManualReviewEvidence
  | typeof handleUpdateReviewItemAddresses
  | typeof handleGeocodeMissingCoords
  | typeof handleApplyCategoryFallback
  | typeof handleHoldOrExcludeReviewItems
  | typeof handleRestoreExcludedReviewItems;

/** Written union of every intent handler result. Computed from the handlers
 * themselves so it cannot drift; written explicitly because delegating
 * dispatch collapses object members through width-subtype reduction. */
export type PlaceOperationIntentResult = Awaited<ReturnType<AnyPlaceOperationIntentHandler>>;

export async function handleConfirmPlaceOperation(ctx: PlaceOperationIntentContext) {
  const { form, caller, correctionPage } = ctx;
  let operationId:string;
  try {
    operationId=z.uuid().parse(form.get("operationId"));
    await commitPlaceAdminOperation(env.DB,{...caller,operationId});
    return redirect(operationPath(operationId, correctionPage),{headers:PRIVATE});
  } catch(error) {
    if(error instanceof Error && error.message==="ADMIN_RECENT_AUTH_REQUIRED") {
      const id=form.get("operationId");
      if(typeof id==="string" && z.uuid().safeParse(id).success) return redirect(`/admin/reauth?returnTo=${encodeURIComponent(operationPath(id, correctionPage))}`,{headers:PRIVATE});
    }
    return placeOperationFailure(error);
  }
}

export async function handleRecallOrRestoreRecall(ctx: PlaceOperationIntentContext) {
  const { form, prepare, intent } = ctx;
  try {
    return await prepare(intent==="recall"?{change:"RECALL",placeId:String(form.get("placeId")??""),reason:String(form.get("reason")??"")}:{change:"RESTORE_RECALL",recallOperationId:String(form.get("recallOperationId")??""),reason:String(form.get("reason")??"")});
  } catch(error) {return placeOperationFailure(error);}
}

export async function handleApproveSuggestion(ctx: PlaceOperationIntentContext) {
  const { form, db, now, admin } = ctx;
  const suggestionId = String(form.get("suggestionId") ?? "");
  const prefix = `approval-${suggestionId}-`;
  const checked = checkSuggestionApprovalRequest({
    suggestionId,
    expectedRevision: form.get("expectedRevision"),
    address: form.get(`${prefix}address`),
    neighborhood: form.get(`${prefix}neighborhood`),
    originLatitude: form.get(`${prefix}originLatitude`),
    originLongitude: form.get(`${prefix}originLongitude`),
    latitude: form.get(`${prefix}latitude`),
    longitude: form.get(`${prefix}longitude`),
    locationConfirmed: form.get(`${prefix}locationConfirmed`),
    reason: form.get("reason"),
  });
  if (!checked.ok) return suggestionDecisionFailure(checked.code, suggestionId, "approve");
  try {
    const result = await approvePlaceSuggestion(db, { ...checked.value, actorUserId: admin.id, now });
    return { ok: true, suggestionIntent: "approve" as const, suggestionId: checked.value.suggestionId, placeId: result.placeId, slug: result.slug,
      message: result.replayed ? "이미 기록된 초안 승인을 확인했습니다." : "제안을 비공개 초안으로 승인했습니다." };
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN";
    return suggestionDecisionFailure(code, suggestionId, "approve");
  }
}

export async function handleTransitionSuggestion(ctx: PlaceOperationIntentContext) {
  const { form, db, now, admin } = ctx;
  const suggestionId = String(form.get("suggestionId") ?? "");
  const checked = checkSuggestionTransitionRequest({
    suggestionId,
    expectedRevision: form.get("expectedRevision"),
    status: form.get("status"),
    reason: form.get("reason"),
  });
  if (!checked.ok) return suggestionDecisionFailure(checked.code, suggestionId, "transition");
  try {
    await transitionPlaceSuggestion(db, { ...checked.value, actorUserId: admin.id, now });
    return { ok: true, suggestionIntent: "transition" as const,
      message: checked.value.status === "REJECTED" ? "제안을 반려했습니다." : "추가 정보를 요청했습니다." };
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN";
    return suggestionDecisionFailure(code, suggestionId, "transition");
  }
}

export async function handleApplyCorrection(ctx: PlaceOperationIntentContext) {
  const { form, db, now, admin } = ctx;
  const checked = checkCorrectionApplyRequest({ requestId: form.get("requestId"), reason: form.get("reason"), expectedUpdatedAt: form.get("expectedUpdatedAt") });
  if (!checked.ok) return operationsActionError(checked.code);
  try {
    await applyPlaceCorrection(db, { ...checked.value, actorUserId: admin.id, now, preservePublicationState:true });
    return { ok: true, message: "정정 내용을 적용하고 수정 이력을 남겼습니다." };
  } catch (error) {
    return operationsCaughtError(error);
  }
}

export async function handlePrepareCorrectionRecall(ctx: PlaceOperationIntentContext) {
  const { form, correctionPage, prepare } = ctx;
  const checked = checkCorrectionApplyRequest({ requestId: form.get("requestId"), reason: form.get("reason"), expectedUpdatedAt: form.get("expectedUpdatedAt") });
  if (!checked.ok) return operationsActionError(checked.code);
  try {
    const { requestId, expectedUpdatedAt, reason } = checked.value;
    const placeId = await env.DB.prepare("SELECT place_id FROM place_correction_requests WHERE id=?").bind(requestId).first<string>("place_id");
    if (!placeId) return operationsActionError("CORRECTION_NOT_APPLICABLE");
    return await prepare({ change: "RECALL", placeId, reason, correction: { requestId, expectedUpdatedAt } }, correctionPage ?? 1);
  } catch (error) {
    if (error instanceof Error && error.message === "CORRECTION_NOT_APPLICABLE") return operationsCaughtError(error);
    return placeOperationFailure(error);
  }
}

export async function handleTransitionCorrection(ctx: PlaceOperationIntentContext) {
  const { form, db, now, admin } = ctx;
  const checked = checkCorrectionTransitionRequest({
    requestId: form.get("requestId"),
    status: form.get("status"),
    reason: form.get("reason"),
    expectedUpdatedAt: form.get("expectedUpdatedAt"),
  });
  if (!checked.ok) return operationsActionError(checked.code);
  try {
    await transitionPlaceCorrection(db, { ...checked.value, actorUserId: admin.id, now });
    return { ok: true, message: checked.value.status === "REJECTED" ? "정정 요청을 반려했습니다." : "정정 요청을 검토 중으로 바꿨습니다." };
  } catch (error) {
    return operationsCaughtError(error);
  }
}

export async function handleMerge(ctx: PlaceOperationIntentContext) {
  const { form, prepare } = ctx;
  const checked = checkMergeRequest({
    targetPlaceId: form.get("targetPlaceId"),
    sourcePlaceId: form.get("sourcePlaceId"),
    reason: form.get("reason"),
  });
  if (!checked.ok) return operationsActionError(checked.code);
  try {
    return await prepare({change:"MERGE",...checked.value});
  } catch(error) {return placeOperationFailure(error);}
}

export async function handleResolveLiveness(ctx: PlaceOperationIntentContext) {
  const { form, db, now, admin } = ctx;
  const checked = checkLivenessResolveRequest({
    caseId: form.get("caseId"),
    resolution: form.get("resolution"),
    reason: form.get("reason"),
  });
  if (!checked.ok) return operationsActionError(checked.code);
  try {
    await resolvePlaceLivenessCase(db, { ...checked.value, actorUserId: admin.id, now, preservePublicationState:true });
    return { ok: true, message: "영업 상태 검수를 반영했습니다. 공개 상태는 유지되며 재공개는 장소 미리보기에서 진행합니다." };
  } catch (error) {
    return operationsCaughtError(error);
  }
}

export async function handleClearRecommendationExclusions(ctx: PlaceOperationIntentContext) {
  const { form, db, now, admin } = ctx;
  const checked = checkClearExclusionsRequest({ reason: form.get("reason") });
  if (!checked.ok) return operationsActionError(checked.code);
  try {
    const result = await clearRecommendationExclusions(db, { ...checked.value, actorUserId: admin.id, now });
    return { ok: true, message: `자동 추천 제외 ${result.updated}건을 해제했습니다.` };
  } catch (error) {
    return operationsCaughtError(error);
  }
}

export async function handleAutoExcludeNonFoodReviewItems(ctx: ReviewIntentContext) {
  const { db, now, admin, automaticWorkItemIds } = ctx;
  try {
    const result = await autoExcludeNonFoodReviewItems(db, { workItemIds: automaticWorkItemIds, actorUserId: admin.id, now });
    return { ok: true, message: `로컬 방문 식당 정책 제외 ${result.changed.length}곳 · 추가 검토 ${result.skipped.length}곳`, skipped: result.skipped };
  } catch (error) {
    return reviewCaughtError(error);
  }
}

export async function handleVerifyReviewItemsWithNaver(ctx: ReviewIntentContext) {
  const { db, now, admin, confidentAdvanceEnabled, workItemIds } = ctx;
  try {
    assertNaverLocalSearchEnabled(env);
    const result = await verifyReviewItemsWithNaver(db, { workItemIds, actorUserId: admin.id, now, adapter: createNaverLocalSearchAdapter(env, { database: env.DB }), confidentAdvanceEnabled });
    const deferred = result.deferred ? ` · 다음 실행 ${result.deferred}곳` : "";
    return { ok: true, message: `선택 ${workItemIds.length}곳 중 확인 ${result.scanned} · 통과 ${result.passed} · 확인 필요 ${result.attention} · 실패 ${result.failed}${deferred}`, skipped: result.skipped, processedWorkItemIds: result.processedWorkItemIds, nextStep: 3 as const };
  } catch (error) {
    return reviewCaughtError(error);
  }
}

export async function handleAutoVerifyReviewItemWithNaver(ctx: ReviewIntentContext) {
  const { db, now, admin, confidentAdvanceEnabled, batchId, workItemIds, versions, expectedStage } = ctx;
  const workItemId = workItemIds[0]!;
  try {
    if (expectedStage === "SOURCE_REVIEW") {
      const advanced = await advancePlaceReviewWorkItems(db, {
        workItemIds: [workItemId], expectedStage: "SOURCE_REVIEW", expectedVersions: versions, actorUserId: admin.id, now, confidentAdvanceEnabled,
      });
      if (!advanced.advanced.length) return reviewActionError(advanced.skipped[0]?.code ?? "UNKNOWN", { batchId, skipped: advanced.skipped });
    }
    assertNaverLocalSearchEnabled(env);
    const result = await verifyReviewItemsWithNaver(db, {
      workItemIds: [workItemId], actorUserId: admin.id, now, adapter: createNaverLocalSearchAdapter(env, { database: env.DB }), confidentAdvanceEnabled,
    });
    return { ok: true, batchId, skipped: result.skipped, processedWorkItemIds: result.processedWorkItemIds, passed: result.passed, attention: result.attention, failed: result.failed, message: `NAVER 확인 ${result.scanned} · 통과 ${result.passed} · 확인 필요 ${result.attention} · 실패 ${result.failed}` };
  } catch (error) {
    return reviewCaughtError(error, { batchId });
  }
}

export async function handleAdvanceConfidentReviewItems(ctx: ReviewIntentContext) {
  const { db, now, admin, confidentAdvanceEnabled, workItemIds, versions, checked } = ctx;
  const result = await advanceConfidentReviewWorkItems(db, {
    workItemIds, expectedStage: checked.expectedStage, expectedVersions: versions, actorUserId: admin.id, now, confidentAdvanceEnabled,
  });
  return {
    ok: true,
    message: confidentAdvanceEnabled
      ? `근거 있는 항목 이동 ${result.advanced.length}곳 · 건너뜀 ${result.skipped.length}곳 · 공개 0곳`
      : "조건부 이동이 꺼져 있습니다. 이동 0곳 · 공개 0곳",
    skipped: result.skipped,
  };
}

export async function handleSweepConfidentReviewStage(ctx: ReviewIntentContext) {
  const { form, db, now, admin, confidentAdvanceEnabled, checked } = ctx;
  const sweepLimit = Math.min(Math.max(1, Number.parseInt(String(form.get("sweepLimit") ?? "100"), 10) || 100), 100);
  const sweepDryRun = String(form.get("sweepDryRun") ?? "") === "on";
  const result = await sweepConfidentReviewStage(db, {
    stage: checked.expectedStage, limit: sweepLimit, dryRun: sweepDryRun, actorUserId: admin.id, now, confidentAdvanceEnabled,
  });
  return {
    ok: true,
    message: sweepDryRun
      ? `시험 평가 ${result.scanned}곳 중 이동 가능 ${result.ready}곳 · 건너뜀 ${result.skipped.length}곳 · 실제 이동 0곳 · 공개 0곳`
      : `단계 일괄 진행 ${result.advanced.length}곳 · 건너뜀 ${result.skipped.length}곳 · 공개 0곳 (최대 ${sweepLimit}곳)`,
    skipped: result.skipped,
  };
}

export async function handleConfirmLocalDining(ctx: ReviewIntentContext) {
  const { db, now, admin, workItemIds, versions, reason, confirmLocalDining } = ctx;
  const result = await confirmLocalDiningReview(db, { workItemIds, expectedVersions: versions, actorUserId: admin.id, reason, confirmed: confirmLocalDining === "on", now });
  return { ok: true, message: `로컬·방문 식사 근거 ${result.confirmed.length}곳 저장. 단계 이동과 공개는 별도입니다.` };
}

export async function handleConfirmReviewCategories(ctx: ReviewIntentContext) {
  const { form, db, now, admin, confidentAdvanceEnabled, workItemIds } = ctx;
  const selections = workItemIds.map((workItemId) => ({ workItemId, categoryId: String(form.get(`category:${workItemId}`) ?? ""), reason: String(form.get("reason") ?? "") }));
  const result = await confirmReviewItemCategories(db, { selections, actorUserId: admin.id, now, confidentAdvanceEnabled });
  return { ok: true, message: `카테고리 확정 ${result.confirmed.length}곳 · 건너뜀 ${result.skipped.length}곳`, skipped: result.skipped };
}

export async function handleResolveReviewDuplicates(ctx: ReviewIntentContext) {
  const { form, db, now, admin } = ctx;
  const resolutions = form.getAll("duplicateCandidate").map(String).flatMap((value) => {
    const [workItemId, candidatePlaceId] = value.split("|");
    const decision = String(form.get(`duplicateDecision:${value}`) ?? "");
    const duplicateReason = String(form.get(`duplicateReason:${value}`) ?? "");
    return workItemId && candidatePlaceId && ["LINK_EXISTING", "MERGE", "DISTINCT"].includes(decision)
      ? [{ workItemId, candidatePlaceId, decision: decision as "LINK_EXISTING" | "MERGE" | "DISTINCT", reason: duplicateReason }]
      : [];
  });
  const result = await resolveReviewDuplicates(db, { resolutions, actorUserId: admin.id, now });
  return { ok: true, message: `중복 판정 ${result.accepted.length}건 저장 · 건너뜀 ${result.skipped.length}건`, skipped: result.skipped };
}

export async function handlePublishReviewItems(ctx: ReviewIntentContext) {
  const { prepare, workItemIds, versions, reason } = ctx;
  return await prepare({change:"PUBLISH",workItemId:workItemIds[0]!,expectedVersion:versions[workItemIds[0]!],reason});
}

export async function handleAdvanceReviewItems(ctx: ReviewIntentContext) {
  const { db, now, admin, confidentAdvanceEnabled, workItemIds, versions, checked } = ctx;
  const result = await advancePlaceReviewWorkItems(db, { workItemIds, expectedStage: checked.expectedStage, expectedVersions: versions, actorUserId: admin.id, now, confidentAdvanceEnabled });
  if (!result.advanced.length) return reviewActionError(result.skipped[0]?.code ?? "UNKNOWN", { skipped: result.skipped });
  return { ok: true, message: `다음 단계 이동 ${result.advanced.length}곳 · 건너뜀 ${result.skipped.length}곳`, skipped: result.skipped };
}

export async function handleApproveManualReviewEvidence(ctx: ReviewIntentContext) {
  const { db, now, admin, confidentAdvanceEnabled, workItemIds, versions, reason, checked } = ctx;
  const result = await advancePlaceReviewWorkItems(db, {
    workItemIds, expectedStage: checked.expectedStage, expectedVersions: versions, actorUserId: admin.id, now, manualEvidenceReason: reason, confidentAdvanceEnabled,
  });
  if (!result.advanced.length) return reviewActionError(result.skipped[0]?.code ?? "UNKNOWN", { skipped: result.skipped });
  return { ok: true, message: `수동 근거로 이동 ${result.advanced.length}곳 · 건너뜀 ${result.skipped.length}곳`, skipped: result.skipped };
}

export async function handleUpdateReviewItemAddresses(ctx: ReviewIntentContext) {
  const { db, now, admin, workItemIds, addressByWorkItem } = ctx;
  const result = await updateReviewItemAddresses(db, { workItemIds, addressByWorkItem, actorUserId: admin.id, now });
  if (!result.changed.length) return reviewActionError(result.skipped[0]?.code ?? "UNKNOWN", { skipped: result.skipped });
  return { ok: true, message: `주소 저장 ${result.changed.length}곳 · 건너뜀 ${result.skipped.length}곳`, skipped: result.skipped };
}

export async function handleGeocodeMissingCoords(ctx: ReviewIntentContext) {
  const { db, now, admin } = ctx;
  const apiKey = env.KAKAO_REST_API_KEY?.trim() ?? "";
  if (!apiKey) return reviewActionError("KAKAO_REST_API_KEY_REQUIRED");
  const result = await geocodeMissingReviewCoords(db, { limit: 50, actorUserId: admin.id, now, apiKey });
  return { ok: true, message: `좌표 복구 ${result.geocoded.length}곳 · 스캔 ${result.scanned}곳 · 건너뜀 ${result.skipped.length}곳`, skipped: result.skipped };
}

export async function handleApplyCategoryFallback(ctx: ReviewIntentContext) {
  const { db, now, admin } = ctx;
  const result = await applyCategoryFallback(db, { limit: 200, actorUserId: admin.id, now });
  return { ok: true, message: `카테고리 폴백 ${result.changed.length}곳 · 스캔 ${result.scanned}곳 · 건너뜀 ${result.skipped.length}곳`, skipped: result.skipped };
}

export async function handleHoldOrExcludeReviewItems(ctx: ReviewIntentContext) {
  const { db, now, admin, intent, workItemIds, reason } = ctx;
  const result = intent === "hold-review-items"
    ? await holdPlaceReviewItems(db, { workItemIds, actorUserId: admin.id, code: "ADMIN_REVIEW_HOLD", note: reason, now })
    : await excludePlaceReviewItems(db, { workItemIds, actorUserId: admin.id, code: "ADMIN_REVIEW_EXCLUDE", note: reason, now });
  return { ok: true, message: `${intent === "hold-review-items" ? "보류" : "제외"} ${result.changed.length}곳 · 건너뜀 ${result.skipped.length}곳`, skipped: result.skipped };
}

export async function handleRestoreExcludedReviewItems(ctx: ReviewIntentContext) {
  const { db, now, admin, workItemIds, versions, reason } = ctx;
  const result = await restoreExcludedReviewItems(db, { workItemIds, expectedVersions: versions, actorUserId: admin.id, reason, now });
  if (!result.restored.length) return reviewActionError(result.skipped[0]?.code ?? "UNKNOWN", { skipped: result.skipped });
  return { ok: true, message: `되돌림 ${result.restored.length}곳 · 건너뜀 ${result.skipped.length}곳. 1단계 원천 검수의 대기 목록에서 다시 확인해 주세요.`, skipped: result.skipped };
}
