import { and, desc, eq } from "drizzle-orm";

import type { AppDb } from "../../db/client.server";
import { currentVotes, userTasteBadges } from "../../db/schema";
import { currentTasteSignalCondition } from "../members/taste-publication.server";
import { eligibleVoteCondition } from "../ratings/reviewer-publication.server";
import {
  loadFullGoldenPickContext,
  type GoldenPlaceSummary,
} from "../ratings/golden-pick.server";
import {
  GUEST_TASTE_SIGNAL_SCORE,
  type DiscoveryPlace,
  type RankingTasteSignal,
} from "./place-discovery";
import { listRecommendationCandidates } from "./place.server";
import { evaluateAppEligibility } from "./recommendation-eligibility";

export type RecommendationCandidateContext = {
  candidates: DiscoveryPlace[];
  dislikedPlaceIds: string[];
  goldenPicks: Awaited<ReturnType<typeof loadGoldenPickContextForPlaces>>["activePicks"];
  goldenSummaries: GoldenPlaceSummary[];
  tasteSignals: RankingTasteSignal[];
  goldenContextStatus: "NOT_REQUESTED" | "AVAILABLE" | "UNAVAILABLE";
};

type GoldenContextPolicy = "omit" | "required" | "empty-on-error";

async function loadStoredTasteSignals(db: AppDb, userId?: string | null) {
  if (!userId) return [];

  return db.select({
    badgeId: userTasteBadges.badgeId,
    score: userTasteBadges.score,
    source: userTasteBadges.source,
  })
    .from(userTasteBadges)
    .where(and(eq(userTasteBadges.userId, userId), currentTasteSignalCondition()))
    .orderBy(desc(userTasteBadges.score));
}

// 후보 id와 무관하게 사용자의 비추천 전부를 읽는다 — 후보와의 교집합은 어차피 JS에서
// 구하므로 결과가 동일하고, 쿼리를 후보 왕복을 기다리지 않고 t=0에 발사할 수 있다.
async function loadDislikedPlaceIds(db: AppDb, userId: string | null | undefined) {
  if (!userId) return [];

  const rows = await db.select({ placeId: currentVotes.placeId })
    .from(currentVotes)
    .where(and(
      eq(currentVotes.userId, userId),
      eq(currentVotes.value, -1),
      eligibleVoteCondition(),
    ));
  return rows.map((row) => row.placeId);
}

function mergeTasteSignals(
  storedTaste: RankingTasteSignal[],
  guestTasteBadgeIds: string[],
) {
  const signals = new Map<string, RankingTasteSignal>();
  storedTaste.forEach((signal) => signals.set(signal.badgeId, signal));
  guestTasteBadgeIds.forEach((badgeId) => {
    if (!signals.has(badgeId)) {
      signals.set(badgeId, {
        badgeId,
        score: GUEST_TASTE_SIGNAL_SCORE,
        source: "USER",
      });
    }
  });
  return [...signals.values()];
}

export async function loadRecommendationCandidateContext(db: AppDb, input: {
  userId?: string | null;
  tasteBadgeIds?: string[];
  bbox: [number, number, number, number];
  categorySlug?: string;
  now: string;
  goldenContext?: GoldenContextPolicy;
}): Promise<RecommendationCandidateContext> {
  const goldenPolicy = input.goldenContext ?? "required";
  const goldenPromise = goldenPolicy === "omit"
    ? Promise.resolve(null)
    : loadFullGoldenPickContext(db, input.now).catch((error) => {
        if (goldenPolicy === "required") throw error;
        return null;
      });
  const [places, storedTaste, userDislikedIds, goldenContext] = await Promise.all([
    listRecommendationCandidates(db, {
      bbox: input.bbox,
      categorySlug: input.categorySlug,
      limit: 500,
    }),
    loadStoredTasteSignals(db, input.userId),
    loadDislikedPlaceIds(db, input.userId),
    goldenPromise,
  ]);
  const placeIds = places.map((place) => place.id);
  const disliked = new Set(userDislikedIds);
  const dislikedPlaceIds = placeIds.filter((placeId) => disliked.has(placeId));
  const candidates = places.filter((place) => evaluateAppEligibility({
    // 이 공통 후보 계층은 기존 계약대로 현재 비추천 장소만 제외한다.
    // 홈 품질 하한은 home-curation의 모드별 랭킹 단계에서 별도로 적용한다.
    sampleCount: 0,
    visibleScore: 100,
    currentlyDisliked: disliked.has(place.id),
  }).decision === "ALLOW");

  return {
    candidates,
    dislikedPlaceIds,
    goldenPicks: goldenContext?.activePicks ?? [],
    goldenSummaries: goldenContext ? [...goldenContext.summaries.values()] : [],
    tasteSignals: mergeTasteSignals(storedTaste, input.tasteBadgeIds ?? []),
    goldenContextStatus: goldenPolicy === "omit"
      ? "NOT_REQUESTED"
      : goldenContext ? "AVAILABLE" : "UNAVAILABLE",
  };
}
