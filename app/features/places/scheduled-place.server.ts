import { createDb } from "../../db/client.server";
import { decidePlaceLiveness, type LivenessDecision, type LivenessMode } from "./place-liveness";
import {
  applyPlaceLivenessDecision,
  claimDuePlaceLivenessTargets,
  loadPlaceLivenessEvidence,
  type LivenessTarget,
} from "./place-liveness.server";
import { enqueueStalePlaceRevalidations } from "./place-revalidation.server";
import { KakaoLocalError, searchKakaoPlaces } from "./kakao-local.server";

const TARGET_LIMIT = 25;
const EXTERNAL_CALL_LIMIT = 50;

type SchedulerDependencies = {
  createDb: typeof createDb;
  enqueueStale: typeof enqueueStalePlaceRevalidations;
  claimDuePlaceLivenessTargets: typeof claimDuePlaceLivenessTargets;
  loadPlaceLivenessEvidence: typeof loadPlaceLivenessEvidence;
  applyPlaceLivenessDecision: typeof applyPlaceLivenessDecision;
  searchKakaoPlaces: typeof searchKakaoPlaces;
  log: (event: string, details: { claimed: number; checked: number; errors: number; hidden: number; errorKinds: string[] }) => void;
};

type SchedulerOptions = {
  now?: string;
  dependencies?: Partial<SchedulerDependencies>;
};

const defaultDependencies: SchedulerDependencies = {
  createDb,
  enqueueStale: enqueueStalePlaceRevalidations,
  claimDuePlaceLivenessTargets,
  loadPlaceLivenessEvidence,
  applyPlaceLivenessDecision,
  searchKakaoPlaces,
  log(event, details) {
    console.warn(event, details);
  },
};

export async function runScheduledPlaceMaintenance(env: Env, options: SchedulerOptions = {}) {
  const dependencies = { ...defaultDependencies, ...options.dependencies };
  const now = options.now ?? new Date().toISOString();
  const db = dependencies.createDb(env.DB);
  const staleRevalidation = await dependencies.enqueueStale(db, { now });
  const liveness = await runLivenessMaintenance(env, db, now, dependencies);
  return { staleRevalidation, liveness };
}

type LivenessRunStats = {
  checked: number;
  errors: number;
  authErrors: number;
  providerErrors: number;
  externalCalls: number;
  hidden: number;
  stopped: boolean;
  errorKinds: Set<string>;
};

async function scanLivenessTargets(
  db: ReturnType<typeof createDb>,
  targets: LivenessTarget[],
  input: { apiKey: string; mode: ReturnType<typeof livenessMode>; now: string },
  dependencies: SchedulerDependencies,
  stats: LivenessRunStats,
): Promise<Array<{ target: LivenessTarget; decision: LivenessDecision }>> {
  const { apiKey, mode, now } = input;
  const decisions: Array<{ target: LivenessTarget; decision: LivenessDecision }> = [];
  for (const target of targets) {
    if (stats.externalCalls >= EXTERNAL_CALL_LIMIT) {
      stats.stopped = true;
      stats.errorKinds.add("KAKAO_CALL_LIMIT_REACHED");
      break;
    }
    stats.checked += 1;
    let searchError = false;
    let candidates: Awaited<ReturnType<typeof searchKakaoPlaces>>["documents"] = [];
    try {
      const result = await searchWithRetry(target, apiKey, dependencies, () => { stats.externalCalls += 1; });
      candidates = result.documents;
    } catch (error) {
      searchError = true;
      stats.errors += 1;
      stats.providerErrors += 1;
      const kind = errorKind(error);
      stats.errorKinds.add(kind);
      if (kind === "KAKAO_AUTH_FAILED") stats.authErrors += 1;
    }

    try {
      const evidence = await dependencies.loadPlaceLivenessEvidence(db, { placeId: target.placeId, now });
      decisions.push({
        target,
        decision: decidePlaceLiveness({
          now,
          mode,
          currentStatus: target.status,
          currentRecommendationExcluded: target.recommendationExcluded,
          consecutiveNotFound: target.consecutiveNotFound,
          firstNotFoundAt: target.firstNotFoundAt,
          lastCheckedAt: target.lastCheckedAt,
          protectedUntil: target.protectedUntil,
          place: target.place,
          candidates,
          searchError,
          recentReviewerActivityAt: evidence.recentReviewerActivityAt,
          recentMemberActivityAt: evidence.recentMemberActivityAt,
          recentOpenSourceAt: evidence.recentOpenSourceAt,
        }),
      });
    } catch {
      stats.errors += 1;
      stats.errorKinds.add("PLACE_LIVENESS_EVIDENCE_FAILED");
    }

    if (stats.authErrors >= 3 || stats.errors * 2 >= stats.checked) {
      stats.stopped = true;
      break;
    }

  }
  return decisions;
}

async function applyLivenessDecisions(
  db: ReturnType<typeof createDb>,
  decisions: Array<{ target: LivenessTarget; decision: LivenessDecision }>,
  input: { leaseToken: string; now: string },
  dependencies: SchedulerDependencies,
  stats: LivenessRunStats,
): Promise<void> {
  const { leaseToken, now } = input;
  const providerErrorHeavy = stats.checked > 0 && stats.providerErrors * 2 >= stats.checked;
  for (const item of decisions) {
    const decision = providerErrorHeavy && item.decision.shouldHide
      ? { ...item.decision, status: "SUSPECTED" as const, shouldHide: false }
      : item.decision;
    try {
      const result = await dependencies.applyPlaceLivenessDecision(db, { target: item.target, decision, leaseToken, now });
      if (result === "APPLIED" && decision.shouldHide) stats.hidden += 1;
    } catch {
      stats.errors += 1;
      stats.errorKinds.add("PLACE_LIVENESS_APPLY_FAILED");
      stats.stopped = true;
      break;
    }
  }
}

async function runLivenessMaintenance(
  env: Env,
  db: ReturnType<typeof createDb>,
  now: string,
  dependencies: SchedulerDependencies,
) {
  const livenessEnv = env as Env & Partial<{
    KAKAO_PLACE_VERIFICATION_ENABLED: string;
    KAKAO_PLACE_VERIFICATION_MODE: string;
    KAKAO_REST_API_KEY: string;
  }>;
  const disabled = livenessEnv.KAKAO_PLACE_VERIFICATION_ENABLED !== "true";
  if (disabled) return { status: "DISABLED" as const, claimed: 0, checked: 0, errors: 0, hidden: 0 };

  const mode = livenessMode(livenessEnv.KAKAO_PLACE_VERIFICATION_MODE);
  const apiKey = livenessEnv.KAKAO_REST_API_KEY?.trim();
  if (!apiKey) {
    dependencies.log("PLACE_LIVENESS_SCHEDULED_STOPPED", { claimed: 0, checked: 0, errors: 1, hidden: 0, errorKinds: ["KAKAO_AUTH_FAILED"] });
    return { status: "STOPPED" as const, claimed: 0, checked: 0, errors: 1, hidden: 0 };
  }

  const leaseToken = crypto.randomUUID();
  let targets: LivenessTarget[];
  try {
    targets = (await dependencies.claimDuePlaceLivenessTargets(db, { now, limit: TARGET_LIMIT, leaseToken })).slice(0, TARGET_LIMIT);
  } catch {
    dependencies.log("PLACE_LIVENESS_SCHEDULED_STOPPED", { claimed: 0, checked: 0, errors: 1, hidden: 0, errorKinds: ["PLACE_LIVENESS_CLAIM_FAILED"] });
    return { status: "STOPPED" as const, claimed: 0, checked: 0, errors: 1, hidden: 0 };
  }

  const stats: LivenessRunStats = {
    checked: 0, errors: 0, authErrors: 0, providerErrors: 0, externalCalls: 0,
    hidden: 0, stopped: false, errorKinds: new Set<string>(),
  };
  const decisions = await scanLivenessTargets(db, targets, { apiKey, mode, now }, dependencies, stats);
  await applyLivenessDecisions(db, decisions, { leaseToken, now }, dependencies, stats);

  const status = stats.stopped ? "STOPPED" as const : "COMPLETED" as const;
  if (stats.errors > 0 || stats.stopped) {
    dependencies.log(`PLACE_LIVENESS_SCHEDULED_${status}`, { claimed: targets.length, checked: stats.checked, errors: stats.errors, hidden: stats.hidden, errorKinds: [...stats.errorKinds].sort() });
  }
  return { status, claimed: targets.length, checked: stats.checked, errors: stats.errors, hidden: stats.hidden };
}

async function searchWithRetry(
  target: LivenessTarget,
  apiKey: string,
  dependencies: SchedulerDependencies,
  onCall: () => void,
) {
  if (typeof target.place.longitude !== "number" || typeof target.place.latitude !== "number"
    || !Number.isFinite(target.place.longitude) || !Number.isFinite(target.place.latitude)) {
    throw new KakaoLocalError("KAKAO_REQUEST_INVALID");
  }
  const longitude = target.place.longitude;
  const latitude = target.place.latitude;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    onCall();
    try {
      return await dependencies.searchKakaoPlaces({
        apiKey,
        query: `${target.place.name} ${target.place.address}`,
        longitude,
        latitude,
      });
    } catch (error) {
      if (!(error instanceof KakaoLocalError) || !error.retryable || attempt === 1) throw error;
    }
  }
  throw new KakaoLocalError("KAKAO_REQUEST_FAILED");
}

function livenessMode(value: string | undefined): LivenessMode {
  return value === "RECOMMEND" || value === "HIDE" ? value : "OBSERVE";
}

function errorKind(error: unknown) {
  return error instanceof KakaoLocalError ? error.code : "KAKAO_REQUEST_FAILED";
}
