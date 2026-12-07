import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createDb } from "../../app/db/client.server";
import { adminAuditLogs, publicDataSyncRuns } from "../../app/db/schema";
import { handlePublicSyncCatchupRequest, PUBLIC_SYNC_CATCHUP_PATH, runPublicSyncCatchup } from "../../app/features/operations/public-sync-catchup.server";
import { eq } from "drizzle-orm";

const now = "2026-12-06T21:00:00.000Z";

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM public_data_sync_runs").run();
});

function page(items: Record<string, unknown>[], totalCount: number) {
  return Response.json({ response: { header: { resultCode: "0" }, body: { totalCount, items: { item: items } } } });
}

function item(pageNo: number) {
  return {
    MNG_NO: `catchup-${crypto.randomUUID()}-${pageNo}`,
    BPLC_NM: `catch-up 식당 ${pageNo}`,
    ROAD_NM_ADDR: "전남광주통합특별시 동구 확인로 1",
    SALS_STTS_CD: "01",
    SALS_STTS_NM: "영업/정상",
    DTL_SALS_STTS_CD: "01",
    DTL_SALS_STTS_NM: "영업",
  };
}

describe("controlled public sync catch-up", () => {
  it("runs bounded batches serially and stops when the source completes", async () => {
    const db = createDb(env.DB);
    const seenPages: number[] = [];
    const batchSleeps: number[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const pageNo = Number(new URL(String(input)).searchParams.get("pageNo"));
      seenPages.push(pageNo);
      return page([item(pageNo)], 200);
    });

    const summary = await runPublicSyncCatchup(db, {
      serviceKey: "key",
      sourceType: "REST_CAFE",
      addressField: "LOTNO_ADDR",
      maxPages: 1,
      batchCount: 3,
      fetcher: fetcher as typeof fetch,
      retrySleep: async () => {},
      batchSleep: async (ms) => { batchSleeps.push(ms); },
      now,
    });

    expect(summary).toMatchObject({ executedBatches: 2, stopReason: "COMPLETED", errorCode: null, fetched: 2, inserted: 2 });
    expect(seenPages).toEqual([1, 2]);
    expect(batchSleeps).toEqual([1000]);
    expect(summary.run).toMatchObject({ status: "COMPLETED", nextPage: 3, fetchedCount: 2 });
    await expect(db.query.adminAuditLogs.findFirst({ where: eq(adminAuditLogs.action, "PUBLIC_SYNC_CATCHUP") }))
      .resolves.toMatchObject({ targetType: "OPERATIONS" });
  });

  it("backs off between retryable 5xx attempts and stops the catch-up after failure", async () => {
    const db = createDb(env.DB);
    const retrySleeps: number[] = [];
    const fetcher = vi.fn(async () => new Response("upstream", { status: 522 }));

    const summary = await runPublicSyncCatchup(db, {
      serviceKey: "key",
      sourceType: "REST_CAFE",
      addressField: "LOTNO_ADDR",
      maxPages: 1,
      batchCount: 3,
      fetcher: fetcher as typeof fetch,
      retrySleep: async (ms) => { retrySleeps.push(ms); },
      batchSleep: async () => {},
      now,
    });

    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(retrySleeps).toEqual([1000, 3000]);
    expect(summary).toMatchObject({ executedBatches: 1, stopReason: "FAILED", errorCode: "PUBLIC_DATA_HTTP_522" });
    expect(summary.run).toMatchObject({ status: "FAILED", errorSummary: "PUBLIC_DATA_HTTP_522", retryCount: 1 });
    expect((await db.select().from(publicDataSyncRuns)).length).toBe(1);
  });


  it("restarts only an explicitly exhausted failed scope by cancelling it and starting a fresh idempotent run", async () => {
    const db = createDb(env.DB);
    const oldRunId = crypto.randomUUID();
    await db.insert(publicDataSyncRuns).values({
      id: oldRunId,
      sourceType: "REST_CAFE",
      regionCode: "GWANGJU_JEONNAM",
      addressField: "LOTNO_ADDR",
      status: "FAILED",
      nextPage: 47,
      totalCount: 28437,
      retryCount: 3,
      attempts: 12,
      startedAt: now,
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const seenPages: number[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const pageNo = Number(new URL(String(input)).searchParams.get("pageNo"));
      seenPages.push(pageNo);
      return page([item(pageNo)], 100);
    });

    const blocked = await runPublicSyncCatchup(db, {
      serviceKey: "key", sourceType: "REST_CAFE", addressField: "LOTNO_ADDR", maxPages: 1, batchCount: 1,
      fetcher: fetcher as typeof fetch, retrySleep: async () => {}, batchSleep: async () => {}, now,
    });
    expect(blocked).toMatchObject({ stopReason: "CLAIM_LOST", restartedFromRunId: null });
    expect(fetcher).not.toHaveBeenCalled();

    const restarted = await runPublicSyncCatchup(db, {
      serviceKey: "key", sourceType: "REST_CAFE", addressField: "LOTNO_ADDR", maxPages: 1, batchCount: 1,
      restartExhausted: true,
      fetcher: fetcher as typeof fetch, retrySleep: async () => {}, batchSleep: async () => {}, now,
    });

    expect(restarted).toMatchObject({ stopReason: "COMPLETED", restartedFromRunId: oldRunId, fetched: 1, inserted: 1 });
    expect(seenPages).toEqual([1]);
    expect(restarted.run?.runId).not.toBe(oldRunId);
    const runs = await db.select().from(publicDataSyncRuns);
    expect(runs.find((run) => run.id === oldRunId)).toMatchObject({ status: "CANCELLED", retryCount: 3, nextPage: 47 });
    expect(runs.find((run) => run.id !== oldRunId)).toMatchObject({ status: "COMPLETED", retryCount: 0, nextPage: 2 });
  });


  it("continues an explicitly exhausted failed scope from its preserved next page", async () => {
    const db = createDb(env.DB);
    const runId = crypto.randomUUID();
    await db.insert(publicDataSyncRuns).values({
      id: runId,
      sourceType: "REST_CAFE",
      regionCode: "GWANGJU_JEONNAM",
      addressField: "LOTNO_ADDR",
      status: "FAILED",
      nextPage: 47,
      totalCount: 28437,
      retryCount: 3,
      attempts: 12,
      startedAt: now,
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const seenPages: number[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const pageNo = Number(new URL(String(input)).searchParams.get("pageNo"));
      seenPages.push(pageNo);
      return page([item(pageNo)], 10000);
    });

    const continued = await runPublicSyncCatchup(db, {
      serviceKey: "key", sourceType: "REST_CAFE", addressField: "LOTNO_ADDR", maxPages: 1, batchCount: 1,
      continueExhausted: true,
      fetcher: fetcher as typeof fetch, retrySleep: async () => {}, batchSleep: async () => {}, now,
    });

    expect(continued).toMatchObject({ stopReason: "BATCH_LIMIT", continuedRunId: runId, restartedFromRunId: null, fetched: 1 });
    expect(seenPages).toEqual([47]);
    expect(continued.run).toMatchObject({ runId, status: "PENDING", nextPage: 48, retryCount: 0 });
    expect((await db.select().from(publicDataSyncRuns)).length).toBe(1);
  });

  it("continues an explicitly exhausted interrupted run from its preserved next page", async () => {
    const db = createDb(env.DB);
    const runId = crypto.randomUUID();
    await db.insert(publicDataSyncRuns).values({
      id: runId,
      sourceType: "REST_CAFE",
      regionCode: "GWANGJU_JEONNAM",
      addressField: "LOTNO_ADDR",
      status: "RUNNING",
      nextPage: 47,
      totalCount: 28437,
      retryCount: 2,
      attempts: 12,
      leaseId: "expired-lease",
      leaseExpiresAt: "2026-12-06T20:00:00.000Z",
      startedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const seenPages: number[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const pageNo = Number(new URL(String(input)).searchParams.get("pageNo"));
      seenPages.push(pageNo);
      return page([item(pageNo)], 10000);
    });

    const continued = await runPublicSyncCatchup(db, {
      serviceKey: "key", sourceType: "REST_CAFE", addressField: "LOTNO_ADDR", maxPages: 1, batchCount: 1,
      continueExhausted: true,
      fetcher: fetcher as typeof fetch, retrySleep: async () => {}, batchSleep: async () => {}, now,
    });

    expect(continued).toMatchObject({ stopReason: "BATCH_LIMIT", continuedRunId: runId, restartedFromRunId: null, fetched: 1 });
    expect(seenPages).toEqual([47]);
    expect(continued.run).toMatchObject({ runId, status: "PENDING", nextPage: 48, retryCount: 1 });
    expect((await db.select().from(publicDataSyncRuns)).length).toBe(1);
  });

  it("hides the endpoint without a valid token and rejects malformed authorized payloads", async () => {
    const testEnv = { ...env, INTERNAL_OPS_TOKEN: "internal-token", DATA_GO_KR_SERVICE_KEY: "service-key" };
    const unauthenticated = await handlePublicSyncCatchupRequest(new Request(`https://example.test${PUBLIC_SYNC_CATCHUP_PATH}`, {
      method: "POST",
      body: JSON.stringify({ sourceType: "REST_CAFE", addressField: "LOTNO_ADDR" }),
    }), testEnv);
    expect(unauthenticated?.status).toBe(404);

    const malformed = await handlePublicSyncCatchupRequest(new Request(`https://example.test${PUBLIC_SYNC_CATCHUP_PATH}`, {
      method: "POST",
      headers: { "x-internal-ops-token": "internal-token" },
      body: JSON.stringify({ sourceType: "REST_CAFE", addressField: "LOTNO_ADDR", batchCount: 4 }),
    }), testEnv);
    expect(malformed?.status).toBe(400);
  });
});
