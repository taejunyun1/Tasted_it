import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { data, Form, isRouteErrorResponse, Link, redirect } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/admin-place-operations";
import { PlaceCorrectionPanel } from "../components/admin/PlaceCorrectionPanel";
import { PlaceLivenessPanel } from "../components/admin/PlaceLivenessPanel";
import { PlaceOperationPreview } from "../components/admin/PlaceOperationPreview";
import { PlaceMergePanel } from "../components/admin/PlaceMergePanel";
import { PlaceReviewPipeline } from "../components/admin/PlaceReviewPipeline";
import { PlaceSuggestionReviewCard } from "../components/admin/PlaceSuggestionReviewCard";
import { PlaceSuggestionPagination } from "../components/admin/PlaceSuggestionPagination";
import { createDb } from "../db/client.server";
import { categories } from "../db/schema";
import { requireAdminSession } from "../features/auth/session.server";
import { getTerminalCategoryIds } from "../features/candidates/category-selection";
import { isSameOriginMutation } from "../features/http/same-origin";
import {
  handleAdvanceConfidentReviewItems,
  handleAdvanceReviewItems,
  handleApplyCategoryFallback,
  handleApplyCorrection,
  handleApproveManualReviewEvidence,
  handleApproveSuggestion,
  handleAutoExcludeNonFoodReviewItems,
  handleAutoVerifyReviewItemWithNaver,
  handleClearRecommendationExclusions,
  handleConfirmLocalDining,
  handleConfirmPlaceOperation,
  handleConfirmReviewCategories,
  handleGeocodeMissingCoords,
  handleHoldOrExcludeReviewItems,
  handleMerge,
  handlePrepareCorrectionRecall,
  handlePublishReviewItems,
  handleRecallOrRestoreRecall,
  handleResolveLiveness,
  handleResolveReviewDuplicates,
  handleRestoreExcludedReviewItems,
  handleSweepConfidentReviewStage,
  handleTransitionCorrection,
  handleTransitionSuggestion,
  handleUpdateReviewItemAddresses,
  handleVerifyReviewItemsWithNaver,
  placeOperationFailure,
  operationPath,
  reviewActionError,
  reviewCaughtError,
  type PlaceOperationIntentContext,
  type PlaceOperationIntentResult,
  type ReviewIntentContext,
} from "../features/operations/admin-place-operation-intents.server";
import { listCorrectionOperations, listDuplicateOperations, listLivenessOperations } from "../features/places/place-operations-admin.server";
import { listReviewDuplicateCandidates } from "../features/places/place-review-duplicates.server";
import { parseCorrectionOperationsPage } from "../features/places/place-operations-io";
import { parsePlaceOperationsTab, placeOperationsTabHref, type PlaceOperationsTab } from "../features/places/place-operations-tabs";
import { getPlaceAdminOperation, preparePlaceAdminOperation } from "../features/places/place-admin.server";
import { placeAdminCommandSchema, type PlaceAdminCommand } from "../features/places/place-admin";
import { checkReviewRequest } from "../features/places/place-review-io";
import { parsePlaceReviewQuery } from "../features/places/place-review-pagination";
import { getPlaceReviewStageCounts, listPlaceReviewWorkItems } from "../features/places/place-review-query.server";
import { isConfidentAdvanceEnabled } from "../features/places/place-review-pipeline";
import { listReviewablePlaceSuggestions } from "../features/places/place-suggestion.server";
import { listNaverRegionDailyUsage } from "../features/places/naver-region-quota.server";

const PRIVATE = { "Cache-Control": "private, no-store", Vary: "Cookie" };
export function headers({actionHeaders,loaderHeaders}:Route.HeadersArgs) {
  const result = new Headers([...actionHeaders].length ? actionHeaders : loaderHeaders);
  result.set("Cache-Control",PRIVATE["Cache-Control"]);
  result.set("Vary",[...new Set([...(result.get("Vary")??"").split(",").map(v=>v.trim()).filter(Boolean),"Cookie"])].join(", "));
  return result;
}
async function readOperationsForm(request:Request) {
  if (!request.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")) throw new Response(null,{status:415,headers:PRIVATE});
  const reader=request.body?.getReader(); const chunks:Uint8Array[]=[]; let size=0;
  if (reader) try { for (;;) { const part=await reader.read(); if(part.done)break; size+=part.value.byteLength; if(size>65536) {await reader.cancel();throw new Response(null,{status:413,headers:PRIVATE});} chunks.push(part.value); } } finally {reader.releaseLock();}
  const bytes=new Uint8Array(size); let offset=0; for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  let params:URLSearchParams; try {params=new URLSearchParams(new TextDecoder("utf-8",{fatal:true}).decode(bytes));} catch {throw new Response(null,{status:400,headers:PRIVATE});}
  const form=new FormData();
  for(const key of new Set(params.keys())) {
    if(!["workItem","workItemId","autoWorkItem","duplicateCandidate"].includes(key) && params.getAll(key).length!==1) throw new Response(null,{status:400,headers:PRIVATE});
    for(const value of params.getAll(key)) form.append(key,value);
  }
  return form;
}
function selectedWorkItems(form: FormData) {
  const versions: Record<string, number> = Object.create(null);
  const workItemIds = form.getAll("workItem").flatMap((value) => {
    const [id, version] = String(value).split("|");
    const parsedVersion = Number(version);
    if (!id || !Number.isInteger(parsedVersion) || parsedVersion < 0) return [];
    versions[id] = parsedVersion;
    return [id];
  });
  return { workItemIds, versions };
}


export async function loader({ request }: Route.LoaderArgs) {
  const {user,sessionId}=await requireAdminSession(request);
  const db = createDb(env.DB);
  const url = new URL(request.url);
  const tab = parsePlaceOperationsTab(url);
  if (["operation","place","correctionsPage"].some(key=>url.searchParams.getAll(key).length>1)) throw new Response(null,{status:400,headers:PRIVATE});
  const operationId=url.searchParams.get("operation"), placeId=url.searchParams.get("place");
  if ((operationId && !z.uuid().safeParse(operationId).success) || (placeId && (placeId.length>160 || !placeId.length))) throw new Response(null,{status:400,headers:PRIVATE});
  let operation:Awaited<ReturnType<typeof getPlaceAdminOperation>>|null=null,operationUnavailable=false;
  if(operationId) try {operation=await getPlaceAdminOperation(env.DB,{actorUserId:user.id,sessionId,now:new Date().toISOString(),operationId});} catch {operationUnavailable=true;}
  const selectedPlace=placeId?await env.DB.prepare("SELECT id,name,address,status FROM places WHERE id=?").bind(placeId).first<{id:string;name:string;address:string;status:string}>():null;
  const extra={operation,operationUnavailable,selectedPlace};
  if (tab === "liveness") {
    const liveness = await listLivenessOperations(db, url.searchParams.get("liveness"));
    return data({ tab, ...liveness, ...extra },{headers:PRIVATE});
  }
  if (tab === "duplicates") {
    return data({ tab, ...(await listDuplicateOperations(db)), ...extra },{headers:PRIVATE});
  }
  if (tab === "corrections") {
    const corrections = await listCorrectionOperations(db, parseCorrectionOperationsPage(url.searchParams.get("correctionsPage")));
    return data({ tab, corrections, ...extra },{headers:PRIVATE});
  }
  const query = parsePlaceReviewQuery(url);
  const now = new Date().toISOString();
  const placeGeocodingEnabled = env.NAVER_PLACE_GEOCODING_ENABLED === "true";
  const [page, counts, naverRegionUsage, categoryRows, suggestions] = await Promise.all([
    listPlaceReviewWorkItems(db, query),
    getPlaceReviewStageCounts(db),
    listNaverRegionDailyUsage(db, now).catch(() => null),
    db.select({ id: categories.id, name: categories.name, parentId: categories.parentId }).from(categories).where(eq(categories.isActive, true)),
    query.step === 1 ? listReviewablePlaceSuggestions(db, Number(url.searchParams.get("suggestionPage")))
      : Promise.resolve({ rows: [], pagination: { page: 1, pageSize: 25, total: 0, totalPages: 1 } }),
  ]);
  const terminalCategoryIds = getTerminalCategoryIds(categoryRows);
  const duplicateCandidates = query.step === 4 && query.status !== "excluded"
    ? await listReviewDuplicateCandidates(db, page.rows.map((row) => row.workItemId))
    : [];
  return data({
    tab, ...extra,
    query, page, counts, categories: categoryRows.filter((category) => terminalCategoryIds.has(category.id)), duplicateCandidates,
    suggestions,
    naverRegionUsage,
    naverMapsClientId: placeGeocodingEnabled ? env.NAVER_MAPS_CLIENT_ID ?? "" : "",
    placeGeocodingEnabled,
    confidentAdvanceEnabled: isConfidentAdvanceEnabled(env.REVIEW_CONFIDENT_ADVANCE_ENABLED),
  },{headers:PRIVATE});
}

export async function action({ request }: Route.ActionArgs): Promise<PlaceOperationIntentResult | Response | ReturnType<typeof reviewActionError> | ReturnType<typeof placeOperationFailure>> {
  const {user:admin,sessionId}=await requireAdminSession(request);
  if(request.method!=="POST") return new Response(null,{status:405,headers:{...PRIVATE,Allow:"POST"}});
  if (!isSameOriginMutation(request)) return data({ ok: false, error: "이 요청은 현재 서비스에서 다시 실행해 주세요." }, { status: 403, headers:PRIVATE });
  let form:FormData; try {form=await readOperationsForm(request);} catch(error) {
    if(!(error instanceof Response)) return placeOperationFailure(error);
    return error.status===413 ? data({ok:false,error:"한 번에 보낼 내용이 너무 많아 저장하지 않았습니다. 선택을 줄여 다시 실행해 주세요."},{status:413,headers:PRIVATE}) : error;
  }
  const db = createDb(env.DB);
  const now = new Date().toISOString();
  const confidentAdvanceEnabled = isConfidentAdvanceEnabled(env.REVIEW_CONFIDENT_ADVANCE_ENABLED);
  const intent = String(form.get("intent") ?? "");
  const caller={actorUserId:admin.id,sessionId,now};
  const url = new URL(request.url);
  const correctionPage = parsePlaceOperationsTab(url) === "corrections" ? parseCorrectionOperationsPage(url.searchParams.get("correctionsPage")) : undefined;
  const prepare=async(command:PlaceAdminCommand, page = correctionPage)=>{
    const parsed=placeAdminCommandSchema.parse(command);
    const op=await preparePlaceAdminOperation(env.DB,{...caller,command:parsed});
    return redirect(operationPath(op.operationId, page),{headers:PRIVATE});
  };
  const ctx: PlaceOperationIntentContext = {
    intent, form, db, now, admin, caller, correctionPage, prepare, confidentAdvanceEnabled,
  };

  if (intent === "confirm-place-operation") return handleConfirmPlaceOperation(ctx);
  if (intent === "recall" || intent === "restore-recall") return handleRecallOrRestoreRecall(ctx);
  if (intent === "approve-suggestion") return handleApproveSuggestion(ctx);
  if (intent === "transition-suggestion") return handleTransitionSuggestion(ctx);
  if (intent === "apply-correction") return handleApplyCorrection(ctx);
  if (intent === "prepare-correction-recall") return handlePrepareCorrectionRecall(ctx);
  if (intent === "transition-correction") return handleTransitionCorrection(ctx);
  if (intent === "merge") return handleMerge(ctx);
  if(intent==="restore") return data({ok:false,error:"과거 revision의 자동 복원은 지원하지 않습니다. 직전 공개 회수 영수증에서 별도 복원 미리보기를 준비해 주세요."},{status:400,headers:PRIVATE});
  if (intent === "resolve-liveness") return handleResolveLiveness(ctx);
  if (intent === "clear-recommendation-exclusions") return handleClearRecommendationExclusions(ctx);

  const batchId = String(form.get("batchId") ?? "");
  const { workItemIds, versions } = selectedWorkItems(form);
  if(intent==="publish-review-items" && (workItemIds.length!==1 || form.getAll("workItem").length!==1)) return data({ok:false,error:"공개 영향은 한 번에 1곳씩 확인합니다. 대상 1곳만 선택해 주세요."},{status:400,headers:PRIVATE});
  const automaticWorkItemIds = [
    ...new Set(
      form
        .getAll("autoWorkItem")
        .map((value) => String(value))
        .filter((value): value is string => value.length > 0),
    ),
  ];
  const expectedStage = String(form.get("expectedStage") ?? "");
  const reason = String(form.get("reason") ?? "").trim();
  const confirmPublish = String(form.get("confirmPublish") ?? "");
  const confirmLocalDining = String(form.get("confirmLocalDining") ?? "");
  const categoryByWorkItem = Object.fromEntries(workItemIds.map((workItemId) => [workItemId, String(form.get(`category:${workItemId}`) ?? "")]));
  const addressByWorkItem = Object.fromEntries(workItemIds.map((workItemId) => [workItemId, String(form.get(`address:${workItemId}`) ?? "")]));
  const checked = checkReviewRequest({
    intent, expectedStage, workItemIds, automaticWorkItemIds, reason, confirmPublish, confirmLocalDining, categoryByWorkItem, addressByWorkItem,
  });
  if (!checked.ok) return reviewActionError(checked.code, batchId ? { batchId } : undefined);

  const reviewCtx: ReviewIntentContext = {
    ...ctx, batchId, workItemIds, versions, automaticWorkItemIds, expectedStage, reason,
    confirmPublish, confirmLocalDining, categoryByWorkItem, addressByWorkItem, checked,
  };

  if (intent === "auto-exclude-non-food-review-items") return handleAutoExcludeNonFoodReviewItems(reviewCtx);
  if (intent === "verify-review-items-with-naver") return handleVerifyReviewItemsWithNaver(reviewCtx);
  if (intent === "auto-verify-review-item-with-naver") return handleAutoVerifyReviewItemWithNaver(reviewCtx);
  try {
    if (intent === "advance-confident-review-items") return await handleAdvanceConfidentReviewItems(reviewCtx);
    if (intent === "sweep-confident-review-stage") return await handleSweepConfidentReviewStage(reviewCtx);
    if (intent === "confirm-local-dining") return await handleConfirmLocalDining(reviewCtx);
    if (intent === "confirm-review-categories") return await handleConfirmReviewCategories(reviewCtx);
    if (intent === "resolve-review-duplicates") return await handleResolveReviewDuplicates(reviewCtx);
    if (intent === "publish-review-items") return await handlePublishReviewItems(reviewCtx);
    if (intent === "advance-review-items") return await handleAdvanceReviewItems(reviewCtx);
    if (intent === "approve-manual-review-evidence") return await handleApproveManualReviewEvidence(reviewCtx);
    if (intent === "update-review-item-addresses") return await handleUpdateReviewItemAddresses(reviewCtx);
    if (intent === "geocode-missing-coords") return await handleGeocodeMissingCoords(reviewCtx);
    if (intent === "apply-category-fallback") return await handleApplyCategoryFallback(reviewCtx);
    if (intent === "hold-review-items" || intent === "exclude-review-items") return await handleHoldOrExcludeReviewItems(reviewCtx);
    if (intent === "restore-excluded-review-items") return await handleRestoreExcludedReviewItems(reviewCtx);
    return reviewActionError("INVALID_INTENT");
  } catch (error) {
    return intent === "publish-review-items" ? placeOperationFailure(error) : reviewCaughtError(error);
  }
}

export function meta() { return [{ title: "장소 검수 — Re:Taste Admin" }]; }

const operationTabs: Array<{ id: PlaceOperationsTab; label: string }> = [
  { id: "review", label: "장소 검수" },
  { id: "liveness", label: "영업 재검증" },
  { id: "corrections", label: "정보 정정" },
  { id: "duplicates", label: "중복·이력" },
];

export default function AdminPlaceOperations({ loaderData, actionData }: Route.ComponentProps) {
  const message = actionData && "message" in actionData ? actionData.message : undefined;
  const error = actionData && "error" in actionData ? actionData.error : undefined;
  const suggestionErrorId = error && actionData && "suggestionId" in actionData && typeof actionData.suggestionId === "string"
    ? actionData.suggestionId : undefined;
  const suggestionIntent = actionData && "suggestionIntent" in actionData ? actionData.suggestionIntent : undefined;
  const suggestionApprovalNotice = loaderData.tab === "review" && loaderData.query.step === 1 && suggestionIntent === "approve"
    ? message : undefined;
  const skipped = actionData && "skipped" in actionData ? actionData.skipped : [];
  const nextStep = actionData && "nextStep" in actionData && actionData.nextStep === 3 ? 3 : undefined;
  const processedWorkItemIds = actionData && "processedWorkItemIds" in actionData && Array.isArray(actionData.processedWorkItemIds)
    ? actionData.processedWorkItemIds
    : [];
  const correctionPage = loaderData.tab === "corrections" ? loaderData.corrections.pagination.page : undefined;
  return <main id="main" className="place-ops shell place-review-shell">
    <header className="place-ops-head">
      <div><p className="eyebrow">ADMIN / PLACE REVIEW</p><h1>장소 검수</h1><p>원천부터 NAVER 근거, 카테고리, 중복 검토를 순서대로 확인한 뒤 선택 공개합니다. 영업 재검증·정정·병합은 옆 탭에서 처리합니다.</p></div>
      <nav><Link to="/admin/data-sync">공공데이터 수집</Link><Link to="/admin/ratings">평가 운영</Link></nav>
    </header>
    {message && !suggestionApprovalNotice && <p className="admin-notice" role="status">{message}</p>}
    <PlaceOperationPreview view={loaderData.operation??undefined} correctionPage={correctionPage} />
    {loaderData.operationUnavailable && <p className="operation-error" role="alert">미리보기 또는 영수증을 확인할 수 없습니다. 대상과 현재 권한을 확인해 주세요.</p>}
    <details className="place-ops-section"><summary>기존 공개 회수 복원 검토</summary><p>원래 공개 회수 작업 번호를 입력해 새 미리보기를 준비합니다. 현재 관리자 재인증과 회수 뒤 변경 여부를 다시 확인하며, 병합 전체를 되돌리지 않습니다.</p><Form method="post" className="ops-form"><input type="hidden" name="intent" value="restore-recall"/><label>원 공개 회수 작업 번호<input name="recallOperationId" required maxLength={36}/></label><label>공개 회수 복원 사유<input name="reason" required maxLength={300}/></label><button>기존 회수 복원 미리보기</button></Form></details>

    {loaderData.selectedPlace && <section className="place-ops-section" aria-label="선택한 장소 공개 관리"><h2>{loaderData.selectedPlace.name}</h2><p>{loaderData.selectedPlace.address}</p><p>현재 {loaderData.selectedPlace.status} · <code>{loaderData.selectedPlace.id}</code></p>{loaderData.selectedPlace.status==="PUBLISHED"?<Form method="post" className="ops-form"><input type="hidden" name="intent" value="recall"/><input type="hidden" name="placeId" value={loaderData.selectedPlace.id}/><label>공개 회수 사유<input name="reason" required maxLength={300}/></label><button>공개 회수 미리보기</button></Form>:<p>공개 중인 장소만 회수할 수 있습니다. 공개는 최종 검수 1곳을 선택해 준비합니다.</p>}</section>}

    {error && loaderData.tab !== "review" && <p className="operation-error" role="alert">{error}</p>}
    <nav className="place-ops-tabs" aria-label="장소 운영 작업" role="tablist">
      {operationTabs.map((tab) => (
        <Link key={tab.id} role="tab" aria-selected={loaderData.tab === tab.id} aria-controls={`place-ops-panel-${tab.id}`} to={placeOperationsTabHref(tab.id)}>
          <span>{tab.label}</span>
        </Link>
      ))}
    </nav>
    <div id={`place-ops-panel-${loaderData.tab}`} className="place-ops-tab-panel" role="tabpanel">
      {loaderData.tab === "review" && <>
        {loaderData.query.step === 1 && <section className="place-ops-section" aria-labelledby="suggestion-review-heading">
          <h2 id="suggestion-review-heading">회원 장소 제안</h2>
          <p>제출·보완 요청·검토 중인 제안을 지도에서 확인한 뒤 초안으로 승인하면 아래 1단계 검수 큐에 들어갑니다.</p>
          {suggestionApprovalNotice && <p className="admin-notice" role="status">{suggestionApprovalNotice}</p>}
          {suggestionErrorId !== undefined && !loaderData.suggestions.rows.some((row) => row.id === suggestionErrorId) &&
            <p className="operation-error" role="alert">{error}</p>}
          <PlaceSuggestionPagination query={loaderData.query} pagination={loaderData.suggestions.pagination} />
          {loaderData.suggestions.rows.map((item) => (
            <PlaceSuggestionReviewCard
              key={`${item.id}:${item.decisionRevision}`}
              item={item}
              approvalError={item.id === suggestionErrorId && suggestionIntent === "approve" ? error : undefined}
              transitionError={item.id === suggestionErrorId && suggestionIntent === "transition" ? error : undefined}
              clientId={loaderData.naverMapsClientId}
              geocodingAvailable={loaderData.placeGeocodingEnabled && Boolean(loaderData.naverMapsClientId)}
            />
          ))}
          {!loaderData.suggestions.rows.length && <p>검토할 제안이 없습니다.</p>}
        </section>}
        <PlaceReviewPipeline query={loaderData.query} page={loaderData.page} counts={loaderData.counts} categories={loaderData.categories} duplicateCandidates={loaderData.duplicateCandidates} naverRegionUsage={loaderData.naverRegionUsage} message={suggestionApprovalNotice ? undefined : message} error={loaderData.query.step === 1 && suggestionErrorId !== undefined ? undefined : error} skipped={skipped} suggestionPage={loaderData.suggestions.pagination.page} nextStep={nextStep} processedWorkItemIds={processedWorkItemIds} confidentAdvanceEnabled={loaderData.confidentAdvanceEnabled} />
      </>}
      {loaderData.tab === "liveness" && <PlaceLivenessPanel livenessFilter={loaderData.livenessFilter} livenessRows={loaderData.livenessRows} />}
      {loaderData.tab === "corrections" && <PlaceCorrectionPanel {...loaderData.corrections} />}
      {loaderData.tab === "duplicates" && <PlaceMergePanel places={loaderData.places} safeSameNameMergeGroups={loaderData.safeSameNameMergeGroups} revisions={loaderData.revisions} />}
    </div>
  </main>;
}

export function ErrorBoundary({error}:Route.ErrorBoundaryProps) {
  const status=isRouteErrorResponse(error)?error.status:503;
  return <main id="main" className="admin-page"><h1 className="text-[25.2px] md:text-[33.6px]">{status===403?"관리자만 조회할 수 있습니다.":"장소 관리를 열 수 없습니다."}</h1><p>현재 권한과 요청을 확인한 뒤 다시 조회해 주세요.</p><Link to="/admin/place-operations">장소 관리 다시 열기</Link></main>;
}
