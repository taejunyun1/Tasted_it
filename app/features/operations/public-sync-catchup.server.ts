import { and, eq, gte, isNotNull, isNull, lte } from "drizzle-orm";
import { z } from "zod";

import { createDb, type AppDb } from "../../db/client.server";
import { adminAuditLogs, publicDataSyncRuns } from "../../db/schema";
import { defaultPublicSyncRetrySleep, describePublicSync, findResumablePublicSync, PUBLIC_SYNC_MAX_FAILURES, PUBLIC_SYNC_MAX_PAGES, publicSyncScope, syncPublicDataBatch, type PublicSyncRun } from "../candidates/sync.server";
import { INTERNAL_OPS_TOKEN_HEADER } from "./intake-naver-verification.server";
import { rsiTokensMatch } from "./rsi-self-check.server";

export const PUBLIC_SYNC_CATCHUP_PATH = "/internal/public-sync-catchup";
export const PUBLIC_SYNC_CATCHUP_MAX_BATCHES = 3;
export const PUBLIC_SYNC_CATCHUP_BATCH_DELAY_MS = 1_000;

const payloadSchema = publicSyncScope.extend({
  maxPages: z.number().int().min(1).max(PUBLIC_SYNC_MAX_PAGES).default(PUBLIC_SYNC_MAX_PAGES),
  batchCount: z.number().int().min(1).max(PUBLIC_SYNC_CATCHUP_MAX_BATCHES).default(1),
  restartExhausted: z.boolean().default(false),
  continueExhausted: z.boolean().default(false),
});

type PublicSyncCatchupEnv = Pick<Env, "DB"> & {
  DATA_GO_KR_SERVICE_KEY?: string;
  INTERNAL_OPS_TOKEN?: string;
};

type CatchupPayload = z.infer<typeof payloadSchema>;

async function parseCatchupPayload(request: Request): Promise<CatchupPayload | null> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 1_024) return null;
  try {
    const parsed = payloadSchema.safeParse(await request.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function summarizeSyncRun(run: NonNullable<Awaited<ReturnType<typeof findResumablePublicSync>>>, now: string) {
  const state = describePublicSync(run, now);
  return {
    runId: state.id,
    status: state.status,
    nextPage: state.nextPage,
    totalCount: state.totalCount,
    fetchedCount: state.fetchedCount,
    insertedCount: state.insertedCount,
    updatedCount: state.updatedCount,
    retryCount: state.retryCount,
    errorSummary: state.errorSummary,
  };
}

async function recoverExhaustedRun(
  db: AppDb,
  input: CatchupPayload & { now?: string },
  lastRun: PublicSyncRun | undefined,
  now: () => string,
): Promise<{ lastRun: PublicSyncRun | undefined; continuedRunId: string | null; restartedFromRunId: string | null }> {
  let continuedRunId: string | null = null;
  let restartedFromRunId: string | null = null;

  if (input.restartExhausted && input.continueExhausted) throw new Error("PUBLIC_SYNC_EXHAUSTED_MODE_CONFLICT");

  if (input.continueExhausted && lastRun?.status === "RUNNING" && lastRun.leaseId && lastRun.leaseExpiresAt
    && lastRun.leaseExpiresAt <= now() && lastRun.retryCount + 1 >= PUBLIC_SYNC_MAX_FAILURES) {
    const continuedAt = now();
    const continued = await db.update(publicDataSyncRuns).set({
      retryCount: 0,
      updatedAt: continuedAt,
    }).where(and(
      eq(publicDataSyncRuns.id, lastRun.id),
      eq(publicDataSyncRuns.status, "RUNNING"),
      isNotNull(publicDataSyncRuns.leaseId),
      lte(publicDataSyncRuns.leaseExpiresAt, continuedAt),
      gte(publicDataSyncRuns.retryCount, PUBLIC_SYNC_MAX_FAILURES - 1),
      isNull(publicDataSyncRuns.cancelRequestedAt),
    )).returning({ id: publicDataSyncRuns.id });
    if (continued.length !== 1) throw new Error("PUBLIC_SYNC_CONTINUE_UNAVAILABLE");
    continuedRunId = lastRun.id;
    lastRun = { ...lastRun, retryCount: 0, updatedAt: continuedAt };
  }

  if (input.continueExhausted && lastRun?.status === "FAILED" && lastRun.retryCount >= PUBLIC_SYNC_MAX_FAILURES && !lastRun.leaseId) {
    const continuedAt = input.now ?? new Date().toISOString();
    const continued = await db.update(publicDataSyncRuns).set({
      retryCount: 0,
      updatedAt: continuedAt,
    }).where(and(
      eq(publicDataSyncRuns.id, lastRun.id),
      eq(publicDataSyncRuns.status, "FAILED"),
      gte(publicDataSyncRuns.retryCount, PUBLIC_SYNC_MAX_FAILURES),
      isNull(publicDataSyncRuns.leaseId),
      isNull(publicDataSyncRuns.cancelRequestedAt),
    )).returning({ id: publicDataSyncRuns.id });
    if (continued.length !== 1) throw new Error("PUBLIC_SYNC_CONTINUE_UNAVAILABLE");
    continuedRunId = lastRun.id;
    lastRun = { ...lastRun, retryCount: 0, updatedAt: continuedAt };
  }

  if (input.restartExhausted && lastRun?.status === "FAILED" && lastRun.retryCount >= PUBLIC_SYNC_MAX_FAILURES && !lastRun.leaseId) {
    const restartAt = input.now ?? new Date().toISOString();
    const cancelled = await db.update(publicDataSyncRuns).set({
      status: "CANCELLED",
      cancelRequestedAt: restartAt,
      finishedAt: restartAt,
      leaseId: null,
      leaseExpiresAt: null,
      updatedAt: restartAt,
    }).where(and(
      eq(publicDataSyncRuns.id, lastRun.id),
      eq(publicDataSyncRuns.status, "FAILED"),
      gte(publicDataSyncRuns.retryCount, PUBLIC_SYNC_MAX_FAILURES),
      isNull(publicDataSyncRuns.leaseId),
      isNull(publicDataSyncRuns.cancelRequestedAt),
    )).returning({ id: publicDataSyncRuns.id });
    if (cancelled.length !== 1) throw new Error("PUBLIC_SYNC_RESTART_UNAVAILABLE");
    restartedFromRunId = lastRun.id;
    lastRun = undefined;
  }

  return { lastRun, continuedRunId, restartedFromRunId };
}

type CatchupBatchRecord = {
  batch: number;
  claimed: boolean;
  completed: boolean;
  fetched: number;
  inserted: number;
  updated: number;
  nextPage: number;
  status: string | null;
};

async function executeCatchupBatches(
  db: AppDb,
  input: CatchupPayload & {
    serviceKey: string;
    fetcher?: typeof fetch;
    retrySleep?: (ms: number) => Promise<void>;
    batchSleep?: (ms: number) => Promise<void>;
    now?: string;
  },
  lastRun: PublicSyncRun | undefined,
): Promise<{
  batches: CatchupBatchRecord[];
  stopReason: "COMPLETED" | "FAILED" | "CLAIM_LOST" | "BATCH_LIMIT";
  errorCode: string | null;
  lastRun: PublicSyncRun | undefined;
}> {
  const batches: CatchupBatchRecord[] = [];
  let stopReason: "COMPLETED" | "FAILED" | "CLAIM_LOST" | "BATCH_LIMIT" = "BATCH_LIMIT";
  let errorCode: string | null = null;

  for (let batch = 1; batch <= input.batchCount; batch += 1) {
    try {
      const result = await syncPublicDataBatch(db, {
        serviceKey: input.serviceKey,
        sourceType: input.sourceType,
        addressField: input.addressField,
        maxPages: input.maxPages,
        fetcher: input.fetcher,
        retrySleep: input.retrySleep,
      });
      lastRun = await db.query.publicDataSyncRuns.findFirst({ where: eq(publicDataSyncRuns.id, result.runId) }) ?? lastRun;
      batches.push({
        batch,
        claimed: result.claimed,
        completed: result.completed,
        fetched: result.fetched,
        inserted: result.inserted,
        updated: result.updated,
        nextPage: result.nextPage,
        status: result.run?.status ?? null,
      });
      if (!result.claimed) { stopReason = "CLAIM_LOST"; break; }
      if (result.completed) { stopReason = "COMPLETED"; break; }
    } catch (error) {
      errorCode = error instanceof Error ? error.message : "PUBLIC_DATA_SYNC_FAILED";
      lastRun = await findResumablePublicSync(db, input) ?? lastRun;
      batches.push({ batch, claimed: true, completed: false, fetched: 0, inserted: 0, updated: 0, nextPage: lastRun?.nextPage ?? 0, status: lastRun?.status ?? null });
      stopReason = "FAILED";
      break;
    }
    if (batch < input.batchCount) await (input.batchSleep ?? wait)(PUBLIC_SYNC_CATCHUP_BATCH_DELAY_MS);
  }

  return { batches, stopReason, errorCode, lastRun };
}

export async function runPublicSyncCatchup(db: AppDb, input: CatchupPayload & {
  serviceKey: string;
  fetcher?: typeof fetch;
  retrySleep?: (ms: number) => Promise<void>;
  batchSleep?: (ms: number) => Promise<void>;
  now?: string;
}) {
  const now = () => input.now ?? new Date().toISOString();
  const firstRun = await findResumablePublicSync(db, input);
  const { continuedRunId, restartedFromRunId, lastRun: runAfterRecovery } = await recoverExhaustedRun(db, input, firstRun, now);
  const { batches, stopReason, errorCode, lastRun } = await executeCatchupBatches(db, input, runAfterRecovery);

  const summary = {
    sourceType: input.sourceType,
    addressField: input.addressField,
    requestedBatches: input.batchCount,
    requestedMaxPages: input.maxPages,
    executedBatches: batches.length,
    stopReason,
    errorCode,
    restartedFromRunId,
    continuedRunId,
    fetched: batches.reduce((sum, batch) => sum + batch.fetched, 0),
    inserted: batches.reduce((sum, batch) => sum + batch.inserted, 0),
    updated: batches.reduce((sum, batch) => sum + batch.updated, 0),
    batches,
    run: lastRun ? summarizeSyncRun(lastRun, now()) : null,
  };
  await db.insert(adminAuditLogs).values({
    id: crypto.randomUUID(),
    actorUserId: null,
    action: "PUBLIC_SYNC_CATCHUP",
    targetType: "OPERATIONS",
    targetId: `public-sync-${input.sourceType.toLowerCase()}-${input.addressField.toLowerCase()}`,
    afterState: JSON.stringify(summary),
    createdAt: now(),
  });
  return summary;
}

export async function handlePublicSyncCatchupRequest(request: Request, env: PublicSyncCatchupEnv) {
  const url = new URL(request.url);
  if (url.pathname !== PUBLIC_SYNC_CATCHUP_PATH) return null;
  const expected = env.INTERNAL_OPS_TOKEN?.trim() ?? "";
  const provided = request.headers.get(INTERNAL_OPS_TOKEN_HEADER) ?? "";
  if (request.method !== "POST" || !rsiTokensMatch(provided, expected)) return new Response(null, { status: 404 });

  const parsed = await parseCatchupPayload(request);
  if (!parsed) {
    return Response.json({ error: { code: "INVALID_REQUEST", message: "sourceType, addressField, 1-5 페이지와 1-3 배치가 필요합니다." } }, { status: 400 });
  }
  if (!env.DATA_GO_KR_SERVICE_KEY?.trim()) {
    return Response.json({ error: { code: "PUBLIC_SYNC_NOT_CONFIGURED", message: "공공데이터 service key가 설정되어 있지 않습니다." } }, { status: 503 });
  }

  try {
    const summary = await runPublicSyncCatchup(createDb(env.DB), {
      ...parsed,
      serviceKey: env.DATA_GO_KR_SERVICE_KEY,
      retrySleep: defaultPublicSyncRetrySleep,
    });
    return Response.json({ ok: summary.stopReason !== "FAILED", ...summary }, { status: summary.stopReason === "FAILED" ? 503 : 200 });
  } catch (error) {
    console.error("PUBLIC_SYNC_CATCHUP_FAILED", { message: error instanceof Error ? error.message : "unknown" });
    return Response.json({ error: { code: "PUBLIC_SYNC_CATCHUP_FAILED", message: "공공데이터 catch-up을 완료하지 못했습니다." } }, { status: 503 });
  }
}
