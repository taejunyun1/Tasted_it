import { eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { createDb, type AppDb } from "../../db/client.server";
import { adminAuditLogs, businessLicenses, naverLocalCategoryVerifications, places, placeSourceLinks } from "../../db/schema";
import { matchNaverLocalPlace } from "../candidates/naver-local-category";
import { assertNaverLocalSearchEnabled, createNaverLocalSearchAdapter, NaverLocalSearchError, type NaverLocalSearchAdapter } from "../candidates/naver-local-search.server";
import { INTERNAL_OPS_TOKEN_HEADER } from "./intake-naver-verification.server";
import { rsiTokensMatch } from "./rsi-self-check.server";

export const VISUAL_SOURCE_DISCOVERY_PATH = "/internal/visual-source-discovery";
export const VISUAL_SOURCE_DISCOVERY_MAX_PLACES = 10;

const payloadSchema = z.object({
  placeIds: z.array(z.string().trim().min(1).max(128)).min(1).max(VISUAL_SOURCE_DISCOVERY_MAX_PLACES),
}).strict();

type VisualSourceDiscoveryEnv = Pick<Env,
  "DB" | "NAVER_LOCAL_SEARCH_ENABLED" | "NAVER_LOCAL_SEARCH_DAILY_LIMIT"
> & {
  NAVER_API_HUB_KEY_ID?: string;
  NAVER_API_HUB_KEY?: string;
  INTERNAL_OPS_TOKEN?: string;
};

type DiscoveryRow = {
  placeId: string;
  placeName: string;
  placeAddress: string;
  placeStatus: string;
  businessLicenseId: string;
  businessName: string;
  licenseAddress: string | null;
  licenseLotAddress: string | null;
  licenseLatitude: number | null;
  licenseLongitude: number | null;
  regionCode: "GWANGJU" | "JEONNAM";
  licenseOpen: string;
  licenseReviewStatus: string;
  verificationStatus: string | null;
  evidenceCodesJson: string | null;
  isPrimary: boolean | number | null;
};

type DiscoveryStatus = "MATCHED" | "NO_PLACE_LINK" | "INELIGIBLE" | "AMBIGUOUS" | "LIKELY" | "NO_MATCH" | "OUT_OF_SCOPE" | "PROVIDER_ERROR";

export type VisualSourceDiscoveryItem = {
  placeId: string;
  businessLicenseId: string | null;
  status: DiscoveryStatus;
  reasonCode: string | null;
  placeName: string;
  placeAddress: string;
  naverName: string | null;
  naverAddress: string | null;
  naverCategory: string | null;
  naverPlaceId: string | null;
  photoUrl: string | null;
  evidenceCodes: string[];
  errorCode: string | null;
};

async function parsePayload(request: Request) {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 4_096) return null;
  try {
    const parsed = payloadSchema.safeParse(await request.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function naverPlaceIdFromLink(link: string | undefined) {
  if (!link) return null;
  let url: URL;
  try { url = new URL(link); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (host !== "naver.com" && !host.endsWith(".naver.com")) return null;
  const match = url.pathname.match(/^\/(?:place|restaurant)\/(\d{5,20})(?:\/|$)/);
  return match?.[1] ?? null;
}

export function naverPhotoSourceUrl(placeId: string) {
  return `https://map.naver.com/p/entry/place/${placeId}?placePath=%2Fphoto`;
}

function evidenceCodes(value: string | null) {
  try {
    const parsed = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function hasPriorExactVerification(row: DiscoveryRow) {
  if (row.verificationStatus !== "VERIFIED") return false;
  const codes = evidenceCodes(row.evidenceCodesJson);
  const name = codes.includes("NAVER_EXACT_NAME") || codes.includes("NAVER_BRANCH_NORMALIZED_NAME");
  const location = codes.includes("NAVER_EXACT_ADDRESS") || codes.includes("NAVER_COORDINATES_WITHIN_100M");
  return name && location;
}

function baseItem(row: DiscoveryRow): VisualSourceDiscoveryItem {
  return {
    placeId: row.placeId,
    businessLicenseId: row.businessLicenseId,
    status: "INELIGIBLE",
    reasonCode: null,
    placeName: row.placeName,
    placeAddress: row.placeAddress,
    naverName: null,
    naverAddress: null,
    naverCategory: null,
    naverPlaceId: null,
    photoUrl: null,
    evidenceCodes: [],
    errorCode: null,
  };
}

function firstRowsByPlace(rows: DiscoveryRow[]) {
  const byPlace = new Map<string, DiscoveryRow>();
  for (const row of rows) {
    const existing = byPlace.get(row.placeId);
    if (!existing || (!existing.isPrimary && row.isPrimary)) byPlace.set(row.placeId, row);
  }
  return byPlace;
}

function stopImmediately(error: unknown) {
  const code = error instanceof NaverLocalSearchError ? error.code : "";
  return code === "NAVER_LOCAL_SEARCH_QUOTA"
    || code === "NAVER_LOCAL_SEARCH_DISABLED"
    || code === "NAVER_LOCAL_SEARCH_REJECTED"
    || code === "NAVER_ACCOUNTING_UNAVAILABLE";
}

export async function runVisualSourceDiscovery(db: AppDb, input: {
  placeIds: string[];
  now: string;
  adapter: NaverLocalSearchAdapter;
}) {
  const placeIds = [...new Set(input.placeIds)];
  const rows = placeIds.length ? await db.select({
    placeId: places.id,
    placeName: places.name,
    placeAddress: places.address,
    placeStatus: places.status,
    businessLicenseId: businessLicenses.id,
    businessName: businessLicenses.businessName,
    licenseAddress: businessLicenses.roadAddress,
    licenseLotAddress: businessLicenses.lotAddress,
    licenseLatitude: businessLicenses.latitude,
    licenseLongitude: businessLicenses.longitude,
    regionCode: businessLicenses.regionCode,
    licenseOpen: businessLicenses.normalizedStatus,
    licenseReviewStatus: businessLicenses.reviewStatus,
    verificationStatus: naverLocalCategoryVerifications.status,
    evidenceCodesJson: naverLocalCategoryVerifications.evidenceCodesJson,
    isPrimary: placeSourceLinks.isPrimary,
  }).from(places)
    .innerJoin(placeSourceLinks, eq(placeSourceLinks.placeId, places.id))
    .innerJoin(businessLicenses, eq(businessLicenses.id, placeSourceLinks.businessLicenseId))
    .leftJoin(naverLocalCategoryVerifications, eq(naverLocalCategoryVerifications.businessLicenseId, businessLicenses.id))
    .where(inArray(places.id, placeIds)) : [];
  const byPlace = firstRowsByPlace(rows as DiscoveryRow[]);
  const runId = crypto.randomUUID();
  const results: VisualSourceDiscoveryItem[] = [];

  for (const placeId of placeIds) {
    const row = byPlace.get(placeId);
    if (!row) {
      results.push({
        placeId,
        businessLicenseId: null,
        status: "INELIGIBLE",
        reasonCode: "PLACE_OR_LICENSE_LINK_MISSING",
        placeName: "",
        placeAddress: "",
        naverName: null,
        naverAddress: null,
        naverCategory: null,
        naverPlaceId: null,
        photoUrl: null,
        evidenceCodes: [],
        errorCode: null,
      });
      continue;
    }
    const item = baseItem(row);
    const licenseAddress = row.licenseAddress ?? row.licenseLotAddress;
    if (row.placeStatus !== "PUBLISHED" || row.licenseOpen !== "OPEN" || row.licenseReviewStatus !== "APPROVED" || !licenseAddress) {
      item.reasonCode = "PUBLIC_LICENSE_SUBJECT_INELIGIBLE";
      results.push(item);
      continue;
    }
    if (!hasPriorExactVerification(row)) {
      item.reasonCode = "PRIOR_VERIFICATION_MISSING";
      results.push(item);
      continue;
    }

    try {
      const providerResults = await input.adapter.search({
        businessName: row.businessName,
        address: licenseAddress,
        regionCode: row.regionCode,
      }, { source: "VISUAL_SOURCE_DISCOVERY", runId });
      const matched = matchNaverLocalPlace({
        businessName: row.businessName,
        address: licenseAddress,
        latitude: row.licenseLatitude,
        longitude: row.licenseLongitude,
        regionCode: row.regionCode,
        results: providerResults,
      });
      item.status = matched.status === "VERIFIED" ? "NO_PLACE_LINK" : matched.status;
      item.evidenceCodes = matched.evidenceCodes;
      if (matched.result) {
        item.naverName = matched.result.name;
        item.naverAddress = matched.result.address;
        item.naverCategory = matched.result.category;
        item.naverPlaceId = naverPlaceIdFromLink(matched.result.link);
        if (matched.status === "VERIFIED" && item.naverPlaceId) {
          item.status = "MATCHED";
          item.photoUrl = naverPhotoSourceUrl(item.naverPlaceId);
        }
      }
      results.push(item);
    } catch (error) {
      if (stopImmediately(error)) throw error;
      item.status = "PROVIDER_ERROR";
      item.errorCode = error instanceof NaverLocalSearchError ? error.code : "NAVER_LOCAL_SEARCH_UNAVAILABLE";
      results.push(item);
    }
  }

  const summary = {
    runId,
    requested: placeIds.length,
    scanned: results.length,
    matched: results.filter((item) => item.status === "MATCHED").length,
    noPlaceLink: results.filter((item) => item.status === "NO_PLACE_LINK").length,
    ineligible: results.filter((item) => item.status === "INELIGIBLE").length,
    ambiguous: results.filter((item) => item.status === "AMBIGUOUS").length,
    likely: results.filter((item) => item.status === "LIKELY").length,
    noMatch: results.filter((item) => item.status === "NO_MATCH").length,
    outOfScope: results.filter((item) => item.status === "OUT_OF_SCOPE").length,
    providerErrors: results.filter((item) => item.status === "PROVIDER_ERROR").length,
  };
  await db.insert(adminAuditLogs).values({
    id: crypto.randomUUID(),
    actorUserId: null,
    action: "VISUAL_SOURCE_DISCOVERY",
    targetType: "OPERATIONS",
    targetId: runId,
    afterState: JSON.stringify(summary),
    createdAt: input.now,
  });
  return { ...summary, results };
}

export async function handleVisualSourceDiscoveryRequest(request: Request, env: VisualSourceDiscoveryEnv) {
  const url = new URL(request.url);
  if (url.pathname !== VISUAL_SOURCE_DISCOVERY_PATH) return null;
  const expected = env.INTERNAL_OPS_TOKEN?.trim() ?? "";
  const provided = request.headers.get(INTERNAL_OPS_TOKEN_HEADER) ?? "";
  if (request.method !== "POST" || !rsiTokensMatch(provided, expected)) return new Response(null, { status: 404 });

  const parsed = await parsePayload(request);
  if (!parsed) {
    return Response.json({ error: { code: "INVALID_REQUEST", message: "placeIds는 1-10개의 장소 ID 배열이어야 합니다." } }, { status: 400 });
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
    return Response.json({ error: { code: "NAVER_LOCAL_SEARCH_DISABLED", message: "NAVER 시각 출처 검색이 비활성화되어 있습니다." } }, { status: 503 });
  }

  try {
    const result = await runVisualSourceDiscovery(createDb(env.DB), {
      placeIds: parsed.placeIds,
      now: new Date().toISOString(),
      adapter: createNaverLocalSearchAdapter(naverEnv, { database: env.DB }),
    });
    return Response.json({ ok: true, ...result });
  } catch (error) {
    console.error("VISUAL_SOURCE_DISCOVERY_FAILED", { message: error instanceof Error ? error.message : "unknown" });
    return Response.json({ error: { code: "VISUAL_SOURCE_DISCOVERY_FAILED", message: "시각 출처 검색을 완료하지 못했습니다." } }, { status: 503 });
  }
}
