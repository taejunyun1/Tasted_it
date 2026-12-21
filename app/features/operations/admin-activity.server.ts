import { ACTIVITY_KINDS, ACTIVITY_PAGE_SIZE, activityKind, encodeActivityCursor, normalizeActivityTime, type ActivityStatus, type parseActivityQuery } from "./admin-activity";

type Query = ReturnType<typeof parseActivityQuery>;
type OperationRow = {
  id: string; kind: string; actor_user_id: string; status: string; created_at: string; expires_at: string; committed_at: string | null;
  receipt_id: string | null; audit_count: number; summary_json?: string; result_json?: string | null;
};
type AuditRow = { id: string; action: string; target_type: string; target_id: string; actor_user_id: string | null; created_at: string };
type ListRow = OperationRow & Partial<AuditRow> & { operation_id: string | null; order_key: number };
const RECEIPT_JOIN = `LEFT JOIN admin_operation_commits c ON c.operation_id=o.id AND c.actor_user_id=o.actor_user_id
  AND c.kind=o.kind AND c.committed_at=o.committed_at`;
const AUDIT_COUNT = `(SELECT count(*) FROM (SELECT 1 FROM admin_audit_logs al
  WHERE al.action='ADMIN_OPERATION_COMMITTED' AND al.target_type='ADMIN_OPERATION'
  AND al.target_id=o.id AND al.actor_user_id=o.actor_user_id LIMIT 2))`;
const AUDIT_NAMES: Record<string, string> = {
  POI_MEDIA_ORIGINAL_ATTACH: "장소 사진 원본 첨부",
  POI_MEDIA_PUBLISH: "장소 사진 공개 승인",
  POI_MEDIA_WITHDRAW: "장소 사진 회수",
  POI_MEDIA_IDENTITY_WITHDRAWN: "장소 정보 변경으로 사진 회수",
  APPROVE_CANDIDATE: "후보 승인", REJECT_CANDIDATE: "후보 반려", PLACE_REVIEW_PUBLISH: "장소 공개",
  PLACE_REVIEW_HOLD: "장소 검수 보류", PLACE_REVIEW_EXCLUDE: "장소 제외", RSI_SELF_CHECK: "서비스 경로 점검",
  EMAIL_DOMAIN_REPAIR: "발신 도메인 작업", RESOLVE_OPERATIONAL_ALERT: "운영 경보 처리", PUBLIC_SYNC_CATCHUP: "공공데이터 catch-up",
  ADMIN_AUDIT_EXPORT: "감사 목록 CSV 생성",
  EMAIL_DOMAIN_OBSERVED: "메일 도메인 상태 관측", EMAIL_DOMAIN_REQUEST_RESULT: "메일 도메인 요청 결과",
};
async function reference(value: string | null | undefined) {
  if (!value) return "없음";
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`activity:${value}`)));
  return `참조 ${Array.from(digest.slice(0, 6), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
function status(row: Pick<OperationRow, "status" | "expires_at" | "receipt_id" | "audit_count">, now: string): ActivityStatus {
  if (row.status === "PENDING") return row.expires_at <= now ? "EXPIRED" : "PENDING";
  return row.status === "COMMITTED" && row.receipt_id && row.audit_count === 1 ? "COMMITTED" : "INCOMPLETE";
}
function object(value: string | null | undefined): Record<string, unknown> | null {
  try {
    if (!value || value.length > 8192) return null;
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}
function identifier(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value) ? value : null;
}
function timestamp(value: unknown) {
  return normalizeActivityTime(value);
}

function observeLeasedJobStatus(current: { status: string; lease_expires_at: string | null } | null, now: string) {
  let observed = current && ["PENDING", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"].includes(current.status) ? current.status : "UNKNOWN";
  if (current?.status === "RUNNING") observed = !current.lease_expires_at ? "UNKNOWN" : current.lease_expires_at <= now ? "STALE" : "RUNNING";
  return observed;
}

type ObservedJob = { reference: string; status: string; checkedAt: string; finishedAt: string | null };

async function observeRatingJob(database: D1Database, linked: boolean, result: Record<string, unknown> | null, now: string): Promise<ObservedJob> {
  const jobId = identifier(result?.jobId), placeId = identifier(result?.placeId), configId = identifier(result?.configId);
  const current = linked && jobId && placeId && configId ? await database.prepare(`SELECT status,lease_expires_at,finished_at FROM rating_recompute_jobs
    WHERE id=? AND place_id=? AND config_id=? AND scope='PLACE'`).bind(jobId, placeId, configId).first<{ status: string; lease_expires_at: string | null; finished_at: string | null }>() : null;
  const observed = observeLeasedJobStatus(current, now);
  return { reference: await reference(jobId), status: observed,
    checkedAt: now, finishedAt: timestamp(current?.finished_at) };
}

async function observePublicSyncRun(database: D1Database, linked: boolean, result: Record<string, unknown> | null, now: string): Promise<ObservedJob> {
  const runId = identifier(result?.runId);
  const current = linked && runId && typeof result?.sourceType === "string" && typeof result?.addressField === "string"
    ? await database.prepare(`SELECT status,lease_id,lease_expires_at,finished_at FROM public_data_sync_runs
        WHERE id=? AND source_type=? AND address_field=? AND region_code='GWANGJU_JEONNAM'`)
      .bind(runId, result.sourceType, result.addressField).first<{ status: string; lease_id: string | null; lease_expires_at: string | null; finished_at: string | null }>() : null;
  const known = current && ["PENDING", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"].includes(current.status)
    && !(current.status === "RUNNING" && !current.lease_id);
  return { reference: await reference(runId), status: known ? (current.status === "RUNNING" && current.lease_expires_at && current.lease_expires_at <= now ? "STALE" : current.status) : "UNKNOWN", checkedAt: now, finishedAt: timestamp(current?.finished_at) };
}

async function observeParkingSyncRun(database: D1Database, linked: boolean, result: Record<string, unknown> | null, now: string): Promise<ObservedJob> {
  const runId = identifier(result?.runId), snapshotId = identifier(result?.snapshotId);
  const current = linked && runId && snapshotId && ["PARKING", "EV"].includes(String(result?.source))
    ? await database.prepare(`SELECT status,lease_expires_at,finished_at FROM parking_sync_runs
        WHERE id=? AND snapshot_id=? AND source=?`).bind(runId, snapshotId, String(result?.source))
      .first<{ status: string; lease_expires_at: string | null; finished_at: string | null }>() : null;
  const observed = observeLeasedJobStatus(current, now);
  return { reference: await reference(runId), status: observed, checkedAt: now, finishedAt: timestamp(current?.finished_at) };
}

async function readAdminOperationDetail(database: D1Database, operationId: string, now: string) {
  const row = await database.prepare(`SELECT o.id,o.kind,o.actor_user_id,o.status,o.created_at,o.expires_at,o.committed_at,
    o.summary_json,o.result_json,c.operation_id AS receipt_id,${AUDIT_COUNT} AS audit_count
    FROM admin_operations o ${RECEIPT_JOIN} WHERE o.id=?`).bind(operationId).first<OperationRow>();
  if (!row) return null;
  const linked = row.status === "COMMITTED" && row.audit_count === 1 && Boolean(row.receipt_id);
  const kind = activityKind(row.kind), summary = object(row.summary_json), result = linked ? object(row.result_json) : null;
  const fields: { label: string; value: string }[] = [];
  const addCount = (key: string, label: string) => {
    const value = result?.[key];
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) fields.push({ label, value: String(value) });
  };
  const addRef = async (key: string, label: string) => {
    const value = identifier(result?.[key]);
    if (value) fields.push({ label, value: await reference(value) });
  };
  if (kind === "CSV_IMPORT") addCount("imported", "반영 건수");
  if (kind === "ADMIN_ROLE_CHANGE" || kind === "ADMIN_SESSIONS_REVOKE") {
    addCount("revokedSessions", "회수 세션 수");
    for (const [key, label] of [["beforeRole", "이전 역할"], ["role", "변경 역할"]])
      if (["USER", "REVIEWER", "ADMIN"].includes(String(result?.[key]))) fields.push({ label, value: String(result?.[key]) });
    await addRef("targetUserId", "대상 회원");
  }
  if (kind === "INTEGRITY_CASE_TRANSITION" || kind === "VOTE_INVALIDATE") {
    await addRef("caseId", "사건");
    if (["OPEN", "REVIEWING", "CONFIRMED", "DISMISSED"].includes(String(result?.status))) fields.push({ label: "사건 상태", value: String(result?.status) });
    if (result?.invalidated === true) fields.push({ label: "투표 무효화", value: "반영됨" });
  }
  if (kind === "TEMP_PUBLISH" || kind === "TEMP_UNPUBLISH") {
    addCount("published", "공개 건수"); addCount("withdrawn", "회수 건수"); addCount("count", "처리 건수");
  }
  if (kind === "MEMBER_ACCESS_CHANGE") {
    await addRef("targetUserId", "대상 회원");
    addCount("revokedSessions", "회수 세션 수");
    if (["ACTIVE", "RESTRICTED"].includes(String(result?.status))) fields.push({ label: "접근 상태", value: result?.status === "RESTRICTED" ? "제한" : "허용" });
    const expiresAt = timestamp(result?.expiresAt);
    if (expiresAt) fields.push({ label: "제한 만료", value: expiresAt });
    const reason = { OPERATOR_RESTRICTION: "운영자 접근 제한", OPERATOR_LIFT: "운영자 제한 해제", OPERATOR_SESSION_REVOKE: "운영자 세션 회수" };
    if (typeof result?.reasonCode === "string" && Object.hasOwn(reason,result.reasonCode)) fields.push({ label: "구분", value: reason[result.reasonCode as keyof typeof reason] });
  }
  if (kind === "REVIEWER_ADMIN_CHANGE" || kind === "STUDENT_ADMIN_CHANGE" || kind === "PLACE_ADMIN_CHANGE") {
    addCount("requestedCount", "요청 건수");
    addCount("appliedCount", "반영 건수");
    addCount("skippedCount", "미리보기 제외 건수");
  }
  if (kind === "PHOTO_CLEANUP_RETRY") {
    await addRef("reviewId", "삭제 계획 참조");
    addCount("count", "계획 대상 수");
    addCount("revision", "검토 계획 버전");
    fields.push({ label: "처리 범위", value: "기존 본인 삭제 계획의 재시도 접수 · 삭제 완료 아님" });
  }
  if (kind === "PRIVACY_REQUEST_UPDATE") {
    await addRef("requestId", "요청 참조");
    const decisions = { REVIEW_STARTED: "검토 시작", POLICY_UNRESOLVED: "정책 확인 대기", SELF_SERVICE_GUIDANCE: "기존 경로 안내 기록" };
    if (typeof result?.decision === "string" && Object.hasOwn(decisions, result.decision)) fields.push({ label: "기록한 처리", value: decisions[result.decision as keyof typeof decisions] });
    fields.push({ label: "처리 범위", value: "요청 처리 기록만 변경 · 개인정보 열람/정정/삭제 완료 아님" });
  }
  let job: { reference: string; status: string; checkedAt: string; finishedAt: string | null } | null = null;
  if (kind === "EMAIL_DOMAIN_CONTROL" && linked && typeof result?.targetDomain === "string" && ["create", "verify"].includes(String(result.intent))) {
    const action = await database.prepare("SELECT state FROM email_domain_actions WHERE operation_id=? AND target_domain=? AND intent=?")
      .bind(row.id, result.targetDomain, String(result.intent)).first<{ state: string }>();
    const labels: Record<string, string> = { CREATED: "생성 응답 확인 · 존재 조회 대기", ACCEPTED: "검증 요청 접수 · 완료 미확인", OBSERVED_PRESENT: "현재 존재 확인 · 요청 기여 불명", OBSERVED_VERIFIED: "현재 검증 상태 확인", OBSERVED_FAILED: "현재 검증 실패 확인" };
    fields.push({ label: "요청 종류", value: result.intent === "create" ? "생성" : "검증 요청" });
    fields.push({ label: "요청 결과", value: action && labels[action.state] ? labels[action.state] : "결과 불명 · 조회 필요" });
  }
  if ((kind === "RATING_RECOMPUTE" || kind === "RATING_JOB_CONTROL") && row.status === "COMMITTED") {
    job = await observeRatingJob(database, linked, result, now);
  }
  if (kind === "PUBLIC_SYNC_CONTROL" && row.status === "COMMITTED") {
    job = await observePublicSyncRun(database, linked, result, now);
  }
  if (kind === "PARKING_SYNC_CONTROL" && row.status === "COMMITTED") {
    job = await observeParkingSyncRun(database, linked, result, now);
  }
  return {
    operationId: row.id, kind, title: kind ? ACTIVITY_KINDS[kind] : "기타 작업", state: status(row, now),
    actor: await reference(row.actor_user_id), createdAt: timestamp(row.created_at), expiresAt: timestamp(row.expires_at), committedAt: timestamp(row.committed_at),
    count: (row.status === "PENDING" || linked) && typeof summary?.count === "number" && Number.isSafeInteger(summary.count) && summary.count > 0 && summary.count <= 200 ? summary.count : null,
    auditLinked: linked, fields, job,
    resultUnavailable: row.status === "COMMITTED" && result === null,
  };
}

export async function readAdminActivity(database: D1Database, query: Query, now: string,
  bounds?: { from: string; to: string; pageSize: number }) {
  const pageSize = bounds?.pageSize ?? ACTIVITY_PAGE_SIZE;
  if (bounds && (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200
    || !Number.isFinite(Date.parse(bounds.from)) || !Number.isFinite(Date.parse(bounds.to))
    || bounds.from >= bounds.to || Date.parse(bounds.to) - Date.parse(bounds.from) > 31 * 86_400_000)) throw new Error("ACTIVITY_BOUNDS_INVALID");
  const alias = query.view === "audit" ? "a" : "o", table = query.view === "audit" ? "admin_audit_logs" : "admin_operations";
  const highWater = query.cursor?.highWater ?? Number(await database.prepare(`SELECT coalesce(max(rowid),0) AS value FROM ${table}`).first("value"));
  const cutoff = query.cursor?.cutoff ?? now;
  const conditions = [`${alias}.rowid<=?`, `julianday(${alias}.created_at)<=julianday(?)`];
  const bindings: (string | number)[] = [highWater, cutoff];
  if (bounds) { conditions.push(`julianday(${alias}.created_at)>=julianday(?) AND julianday(${alias}.created_at)<julianday(?)`); bindings.push(bounds.from, bounds.to); }
  if (query.cursor) { conditions.push(`(julianday(${alias}.created_at),${alias}.id)<(?,?)`); bindings.push(query.cursor.afterKey, query.cursor.afterId); }
  if (query.kind !== "all") { conditions.push("o.kind=?"); bindings.push(query.kind); }
  const sql = query.view === "audit"
    ? `SELECT a.id,a.action,a.target_type,a.target_id,a.actor_user_id,a.created_at,julianday(a.created_at) AS order_key,
        o.id AS operation_id,o.kind,o.status,o.expires_at,c.operation_id AS receipt_id,${AUDIT_COUNT} AS audit_count
      FROM admin_audit_logs a LEFT JOIN admin_operations o ON a.action='ADMIN_OPERATION_COMMITTED'
        AND a.target_type='ADMIN_OPERATION' AND a.target_id=o.id AND a.actor_user_id=o.actor_user_id ${RECEIPT_JOIN}`
    : `SELECT o.id,o.id AS operation_id,o.kind,o.actor_user_id,o.status,o.created_at,o.expires_at,julianday(o.created_at) AS order_key,
        c.operation_id AS receipt_id,${AUDIT_COUNT} AS audit_count FROM admin_operations o ${RECEIPT_JOIN}`;
  const raw = (await database.prepare(`${sql} WHERE ${conditions.join(" AND ")} ORDER BY julianday(${alias}.created_at) DESC,${alias}.id DESC LIMIT ${pageSize + 1}`).bind(...bindings).all<ListRow>()).results;
  const page = raw.slice(0, pageSize);
  const rows = await Promise.all(page.map(async (row) => {
    const kind = activityKind(row.kind);
    return { key: await reference(`${query.view}:${row.id}`), createdAt: timestamp(row.created_at), actor: await reference(row.actor_user_id),
      title: kind ? ACTIVITY_KINDS[kind] : Object.hasOwn(AUDIT_NAMES, row.action ?? "") ? AUDIT_NAMES[row.action!] : "기타 관리 작업",
      target: await reference(query.view === "audit" ? row.target_id : row.operation_id),
      operationId: row.operation_id, state: row.operation_id ? status(row, now) : "RECORDED" as ActivityStatus };
  }));
  const last = page.at(-1);
  const nextCursor = raw.length > pageSize && last ? encodeActivityCursor({ version: 1, view: query.view, kind: query.kind,
    cutoff, highWater, afterKey: last.order_key, afterId: last.id }) : null;
  const detail = query.operationId ? await readAdminOperationDetail(database, query.operationId, now) : null;
  return { rows, nextCursor, cutoff, queriedAt: now, detail, detailMissing: Boolean(query.operationId && !detail), pageSize };
}
