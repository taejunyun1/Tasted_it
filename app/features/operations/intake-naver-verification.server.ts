import { and, asc, eq, inArray } from "drizzle-orm";

import type { AppDb } from "../../db/client.server";
import { createDb } from "../../db/client.server";
import { adminAuditLogs, placeIntakeReviewLinks, placeReviewWorkItems } from "../../db/schema";
import { assertNaverLocalSearchEnabled, createNaverLocalSearchAdapter, type NaverLocalSearchAdapter } from "../candidates/naver-local-search.server";
import { AUTO_PIPELINE_ACTOR_ID, ensureAutoPipelineActor } from "../places/place-review-auto-pipeline.server";
import { verifyReviewItemsWithNaver } from "../places/place-review-naver.server";
import { rsiTokensMatch } from "./rsi-self-check.server";

export const INTAKE_NAVER_VERIFY_PATH = "/internal/intake-naver-verify";
export const INTERNAL_OPS_TOKEN_HEADER = "x-internal-ops-token";
export const INTAKE_NAVER_VERIFY_DEFAULT_LIMIT = 5;
export const INTAKE_NAVER_VERIFY_MAX_LIMIT = 25;
const VERIFY_FLIGHT = 5;

type IntakeMode = "LINK" | "CREATE";
type IntakeNaverEnv = Pick<Env,
  "DB" | "NAVER_LOCAL_SEARCH_ENABLED" | "NAVER_LOCAL_SEARCH_DAILY_LIMIT" | "REVIEW_CONFIDENT_ADVANCE_ENABLED"
> & {
  NAVER_API_HUB_KEY_ID?: string;
  NAVER_API_HUB_KEY?: string;
  INTERNAL_OPS_TOKEN?: string;
};

type VerifyRequest = { intakeMode: IntakeMode; limit: number };

function parsePositiveLimit(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= INTAKE_NAVER_VERIFY_MAX_LIMIT ? value : null;
}

async function parseVerifyRequest(request: Request): Promise<VerifyRequest | null> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 1_024) return null;
  let payload: unknown;
  try { payload = await request.json(); } catch { return null; }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const intakeMode = (payload as { intakeMode?: unknown }).intakeMode;
  const rawLimit = (payload as { limit?: unknown }).limit ?? INTAKE_NAVER_VERIFY_DEFAULT_LIMIT;
  const limit = parsePositiveLimit(rawLimit);
  return intakeMode === "LINK" || intakeMode === "CREATE" ? limit ? { intakeMode, limit } : null : null;
}

async function listIntakeVerificationTargets(db: AppDb, input: VerifyRequest) {
  return db.select({ id: placeReviewWorkItems.id })
    .from(placeReviewWorkItems)
    .innerJoin(placeIntakeReviewLinks, eq(placeIntakeReviewLinks.workItemId, placeReviewWorkItems.id))
    .where(and(
      eq(placeIntakeReviewLinks.mode, input.intakeMode),
      eq(placeReviewWorkItems.stage, "NAVER_VERIFICATION"),
      eq(placeReviewWorkItems.status, "ACTIVE"),
    ))
    .orderBy(asc(placeReviewWorkItems.updatedAt), asc(placeReviewWorkItems.id))
    .limit(input.limit);
}

export async function runIntakeNaverVerification(db: AppDb, input: VerifyRequest & {
  now: string;
  adapter: NaverLocalSearchAdapter;
  confidentAdvanceEnabled: boolean;
}) {
  await ensureAutoPipelineActor(db, input.now);
  const targets = await listIntakeVerificationTargets(db, input);
  let scanned = 0;
  let passed = 0;
  let attention = 0;
  let failed = 0;
  let skipped = 0;
  let runErrors = 0;

  for (let index = 0; index < targets.length; index += VERIFY_FLIGHT) {
    const results = await Promise.all(targets.slice(index, index + VERIFY_FLIGHT).map((target) =>
      verifyReviewItemsWithNaver(db, {
        workItemIds: [target.id],
        actorUserId: AUTO_PIPELINE_ACTOR_ID,
        now: input.now,
        adapter: input.adapter,
        confidentAdvanceEnabled: input.confidentAdvanceEnabled,
      }).catch(() => null),
    ));
    for (const result of results) {
      if (!result) { runErrors += 1; continue; }
      scanned += result.scanned;
      passed += result.passed;
      attention += result.attention;
      failed += result.failed;
      skipped += result.skipped.length;
    }
  }

  // A verification attempt is operational work even when the item cannot advance.
  // Touching only updatedAt rotates NO_MATCH/AMBIGUOUS items behind unattempted
  // intake rows; it does not change stageVersion or weaken any review gate.
  if (targets.length) {
    await db.update(placeReviewWorkItems).set({ updatedAt: input.now })
      .where(inArray(placeReviewWorkItems.id, targets.map((target) => target.id)));
  }

  const summary = {
    intakeMode: input.intakeMode,
    requestedLimit: input.limit,
    selected: targets.length,
    scanned,
    passed,
    attention,
    failed,
    skipped,
    runErrors,
  };
  await db.insert(adminAuditLogs).values({
    id: crypto.randomUUID(),
    actorUserId: AUTO_PIPELINE_ACTOR_ID,
    action: "INTAKE_NAVER_VERIFICATION",
    targetType: "PLACE_REVIEW",
    targetId: `intake-${input.intakeMode.toLowerCase()}`,
    afterState: JSON.stringify(summary),
    createdAt: input.now,
  });
  return summary;
}

export async function handleIntakeNaverVerificationRequest(request: Request, env: IntakeNaverEnv) {
  const url = new URL(request.url);
  if (url.pathname !== INTAKE_NAVER_VERIFY_PATH) return null;
  const expected = env.INTERNAL_OPS_TOKEN?.trim() ?? "";
  const provided = request.headers.get(INTERNAL_OPS_TOKEN_HEADER) ?? "";
  if (request.method !== "POST" || !rsiTokensMatch(provided, expected)) return new Response(null, { status: 404 });

  const parsed = await parseVerifyRequest(request);
  if (!parsed) {
    return Response.json({ error: { code: "INVALID_REQUEST", message: "intakeMode과 1-25 범위의 정수 limit이 필요합니다." } }, { status: 400 });
  }
  const naverEnv = {
    NAVER_LOCAL_SEARCH_ENABLED: env.NAVER_LOCAL_SEARCH_ENABLED,
    NAVER_LOCAL_SEARCH_DAILY_LIMIT: env.NAVER_LOCAL_SEARCH_DAILY_LIMIT,
    NAVER_API_HUB_KEY_ID: env.NAVER_API_HUB_KEY_ID ?? "",
    NAVER_API_HUB_KEY: env.NAVER_API_HUB_KEY ?? "",
  };
  try {
    assertNaverLocalSearchEnabled(naverEnv);
  } catch {
    return Response.json({ error: { code: "NAVER_LOCAL_SEARCH_DISABLED", message: "NAVER 검수 실행이 비활성화되어 있습니다." } }, { status: 503 });
  }

  const now = new Date().toISOString();
  try {
    const summary = await runIntakeNaverVerification(createDb(env.DB), {
      ...parsed,
      now,
      adapter: createNaverLocalSearchAdapter(naverEnv, { database: env.DB }),
      confidentAdvanceEnabled: env.REVIEW_CONFIDENT_ADVANCE_ENABLED === "true",
    });
    return Response.json({ ok: true, ...summary });
  } catch (error) {
    console.error("INTAKE_NAVER_VERIFICATION_FAILED", { message: error instanceof Error ? error.message : "unknown" });
    return Response.json({ error: { code: "INTAKE_NAVER_VERIFICATION_FAILED", message: "검수 실행이 완료되지 않았습니다." } }, { status: 503 });
  }
}
