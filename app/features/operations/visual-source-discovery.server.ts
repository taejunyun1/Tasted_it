import { and, eq, gte, inArray } from "drizzle-orm";
import { z } from "zod";

import { createDb, type AppDb } from "../../db/client.server";
import { adminAuditLogs, businessLicenses, naverLocalCategoryVerifications, places, placeSourceLinks } from "../../db/schema";
import { matchNaverLocalPlace } from "../candidates/naver-local-category";
import { assertNaverLocalSearchEnabled, createNaverLocalSearchAdapter, NaverLocalSearchError, type NaverLocalSearchAdapter } from "../candidates/naver-local-search.server";
import { INTERNAL_OPS_TOKEN_HEADER } from "./intake-naver-verification.server";
import { rsiTokensMatch } from "./rsi-self-check.server";
import { searchKakaoPlaces, searchKakaoPlacesByCategory, searchKakaoBlogPosts, searchKakaoCafePosts, searchKakaoVclipPosts, searchKakaoImagePosts, KakaoLocalError, type KakaoBlogCandidate, type KakaoImageCandidate, type KakaoPlaceCandidate, type KakaoPlaceSearchResult } from "../places/kakao-local.server";
import { createNaverBlogSearchAdapter, type NaverBlogCandidate, type NaverBlogSearch } from "../candidates/naver-blog-search.server";
import { normalizeLivenessName, sameLivenessName } from "../places/place-liveness";
import { normalizePlaceIdentity, distanceMeters } from "../places/place-duplicate-policy";


const KAKAO_CONTENT_STRATEGIES = new Set(["kakao-blog", "kakao-blog-relaxed", "kakao-cafe", "kakao-cafe-relaxed", "kakao-vclip", "kakao-vclip-relaxed", "kakao-image", "kakao-image-relaxed"]);
function isKakaoContentScan(strategy: string | undefined) {
  return strategy != null && KAKAO_CONTENT_STRATEGIES.has(strategy);
}
function isKakaoCafeScan(strategy: string | undefined) {
  return strategy === "kakao-cafe" || strategy === "kakao-cafe-relaxed";
}
function isKakaoVclipScan(strategy: string | undefined) {
  return strategy === "kakao-vclip" || strategy === "kakao-vclip-relaxed";
}
function isKakaoImageScan(strategy: string | undefined) {
  return strategy === "kakao-image" || strategy === "kakao-image-relaxed";
}
function isRelaxedContentScan(strategy: string | undefined) {
  return strategy === "kakao-blog-relaxed" || strategy === "kakao-cafe-relaxed" || strategy === "kakao-vclip-relaxed" || strategy === "kakao-image-relaxed";
}

export const VISUAL_SOURCE_DISCOVERY_PATH = "/internal/visual-source-discovery";
export const VISUAL_SOURCE_DISCOVERY_MAX_PLACES = 10;
export const KAKAO_VISUAL_SOURCE_MONTHLY_LIMIT = 3_000;
export const KAKAO_BLOG_VISUAL_SOURCE_DAILY_LIMIT = 1_000;

const payloadSchema = z.object({
  placeIds: z.array(z.string().trim().min(1).max(128)).min(1).max(VISUAL_SOURCE_DISCOVERY_MAX_PLACES),
  provider: z.enum(["NAVER", "KAKAO"]).default("NAVER"),
  strategy: z.enum(["keyword", "category", "keyword-wide", "blog", "kakao-blog", "kakao-blog-relaxed", "kakao-cafe", "kakao-cafe-relaxed", "kakao-vclip", "kakao-vclip-relaxed", "kakao-image", "kakao-image-relaxed"]).default("keyword"),
}).strict();

type VisualSourceDiscoveryEnv = Pick<Env,
  "DB" | "NAVER_LOCAL_SEARCH_ENABLED" | "NAVER_LOCAL_SEARCH_DAILY_LIMIT"
> & {
  NAVER_API_HUB_KEY_ID?: string;
  NAVER_API_HUB_KEY?: string;
  NAVER_LOCAL_SEARCH_CLIENT_ID?: string;
  NAVER_LOCAL_SEARCH_CLIENT_SECRET?: string;
  INTERNAL_OPS_TOKEN?: string;
  KAKAO_REST_API_KEY?: string;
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

export type VisualSourceReviewCandidate = {
  kakaoPlaceId: string;
  name: string;
  address: string;
  categoryGroupCode: string;
  distanceMeters: number | null;
  sameAddress: boolean;
  nameEvidence: "EXACT" | "BRANCH" | "CONTAINED";
  locationEvidence: "EXACT_ADDRESS" | "WITHIN_50M" | "WITHIN_100M" | "BEYOND_100M";
  placeUrl: string | null;
  phone: string | null;
};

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
  provider: "NAVER" | "KAKAO";
  kakaoPlaceId: string | null;
  reviewCandidates: VisualSourceReviewCandidate[];
  blogCandidates?: VisualSourceBlogCandidate[];
  scanDiagnostics?: { providerResults: number; resultHosts: string[]; resultSample: { title: string; link: string }[] } | null;
  imageCandidates?: { docUrl: string; imageUrl: string; siteName: string; collection: string; width: number; height: number; datetime: string }[] | null;
};

export type VisualSourceBlogCandidate = {
  title: string;
  link: string;
  postdate: string;
  thumbnailUrl?: string | null;
  nameEvidence: "EXACT" | "CONTAINED" | "SHORT";
  locationEvidence: "EXACT_ADDRESS" | "ROAD_ONLY" | "NEIGHBORHOOD" | "NONE";
};

type VisualBlogCandidate = NaverBlogCandidate & { thumbnailUrl?: string | null };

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

function baseItem(row: DiscoveryRow, provider: "NAVER" | "KAKAO"): VisualSourceDiscoveryItem {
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
    provider,
    kakaoPlaceId: null,
    reviewCandidates: [],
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

type KakaoVisualSearch = (input: {
  query: string;
  longitude: number;
  latitude: number;
  radius?: number;
  size?: number;
  includePlaceUrl?: boolean;
  categoryGroupCode?: "FD6" | "CE7";
  fetchImpl?: typeof fetch;
}) => Promise<KakaoPlaceSearchResult>;

function normalizeVisualAddress(value: string) {
  return normalizePlaceIdentity({ name: "", address: value }).address;
}

function kakaoCanonicalPlaceUrl(candidate: KakaoPlaceCandidate) {
  if (!/^\d{4,20}$/.test(candidate.id) || !candidate.placeUrl) return null;
  try {
    const url = new URL(candidate.placeUrl);
    if (url.hostname.toLowerCase() !== "place.map.kakao.com" || url.pathname !== `/${candidate.id}`) return null;
    return `https://place.map.kakao.com/${candidate.id}`;
  } catch {
    return null;
  }
}

function matchKakaoVisualPlace(input: {
  businessName: string;
  address: string;
  latitude: number;
  longitude: number;
  candidates: KakaoPlaceCandidate[];
  allowContainedName?: boolean;
}) {
  const candidates = input.candidates.map((candidate) => {
    const normalizedInputName = normalizeLivenessName(input.businessName);
    const normalizedCandidateName = normalizeLivenessName(candidate.name);
    const exactName = normalizedInputName === normalizedCandidateName;
    const branchName = !exactName && sameLivenessName(input.businessName, candidate.name);
    const shorter = normalizedInputName.length <= normalizedCandidateName.length ? normalizedInputName : normalizedCandidateName;
    const longer = normalizedInputName.length <= normalizedCandidateName.length ? normalizedCandidateName : normalizedInputName;
    const containedName = input.allowContainedName === true && shorter.length >= 3 && shorter !== longer && longer.includes(shorter);
    const inputAddress = normalizeVisualAddress(input.address);
    const sameAddress = inputAddress === normalizeVisualAddress(candidate.address)
      || (candidate.roadAddress.trim().length > 0 && inputAddress === normalizeVisualAddress(candidate.roadAddress));
    const distance = distanceMeters(
      { name: input.businessName, address: input.address, latitude: input.latitude, longitude: input.longitude },
      { name: candidate.name, address: candidate.address, latitude: candidate.latitude, longitude: candidate.longitude },
    ) ?? Infinity;
    const closeCoordinates = distance <= 100;
    const veryCloseCoordinates = distance <= 50;
    const foodOrCafe = candidate.categoryGroupCode === "FD6" || candidate.categoryGroupCode === "CE7";
    const exactVerified = (exactName || branchName) && (sameAddress || closeCoordinates);
    return {
      candidate, exactName, branchName, containedName, sameAddress, closeCoordinates, veryCloseCoordinates,
      foodOrCafe, exactVerified, distance: Number.isFinite(distance) ? distance : null,
    };
  });
  const reviewCandidates = candidates
    .filter((candidate) => candidate.foodOrCafe && (candidate.exactName || candidate.branchName || candidate.containedName))
    .sort((left, right) => (left.distance ?? Infinity) - (right.distance ?? Infinity) || left.candidate.id.localeCompare(right.candidate.id))
    .slice(0, 3)
    .map((candidate) => ({
      kakaoPlaceId: candidate.candidate.id,
      name: candidate.candidate.name,
      address: candidate.candidate.roadAddress || candidate.candidate.address,
      categoryGroupCode: candidate.candidate.categoryGroupCode,
      distanceMeters: candidate.distance,
      sameAddress: candidate.sameAddress,
      nameEvidence: candidate.exactName ? "EXACT" as const : candidate.branchName ? "BRANCH" as const : "CONTAINED" as const,
      locationEvidence: candidate.sameAddress ? "EXACT_ADDRESS" as const : candidate.veryCloseCoordinates ? "WITHIN_50M" as const : candidate.closeCoordinates ? "WITHIN_100M" as const : "BEYOND_100M" as const,
      placeUrl: kakaoCanonicalPlaceUrl(candidate.candidate),
      phone: candidate.candidate.phone,
    }));
  const verified = candidates.filter((candidate) => candidate.exactVerified && candidate.foodOrCafe);
  if (verified.length > 1) return { status: "AMBIGUOUS" as const, candidate: null, evidenceCodes: [] as string[], reviewCandidates };
  if (verified.length === 1) {
    const matched = verified[0];
    return {
      status: "VERIFIED" as const,
      candidate: matched.candidate,
      evidenceCodes: [
        matched.exactName ? "KAKAO_EXACT_NAME" : "KAKAO_BRANCH_NORMALIZED_NAME",
        matched.sameAddress ? "KAKAO_EXACT_ADDRESS" : "KAKAO_COORDINATES_WITHIN_100M",
      ],
      reviewCandidates,
    };
  }
  if (reviewCandidates.length > 0) {
    return { status: "LIKELY" as const, candidate: null, evidenceCodes: [] as string[], reviewCandidates };
  }
  return { status: "NO_MATCH" as const, candidate: null, evidenceCodes: [] as string[], reviewCandidates };
}


function compactVisualText(value: string) {
  // NAVER search highlights every query term with <b> tags; without stripping them the tag letters
  // survive compaction and fragment every contiguous name/address match.
  return value.replace(/<[^>]+>/gu, "").normalize("NFKC").toLocaleLowerCase("ko-KR").replace(/[\s\p{P}\p{S}]+/gu, "");
}

function roadEvidenceParts(address: string) {
  const tokens = address.split(/[\s,]+/u).filter(Boolean);
  let roadName: string | null = null;
  let roadWithNumber: string | null = null;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (!/(?:로|길)$/u.test(token) && !/(?:로|길)\d/u.test(token)) continue;
    const next = tokens[index + 1] ?? "";
    const number = next.match(/^\d+(?:-\d+)?/u)?.[0] ?? token.match(/(?:로|길)(\d+(?:-\d+)?)$/u)?.[1] ?? "";
    roadName = compactVisualText(token.replace(/\d+(?:-\d+)?$/u, ""));
    roadWithNumber = compactVisualText(token + (number && !token.endsWith(number) ? number : ""));
    break;
  }
  if (!roadWithNumber) {
    const match = address.match(/([가-힣A-Za-z0-9]+(?:로|길)\s*\d+(?:-\d+)?)/u);
    if (match) {
      roadWithNumber = compactVisualText(match[1]!);
      roadName = compactVisualText(match[1]!.replace(/\s*\d+(?:-\d+)?$/u, ""));
    }
  }
  const neighborhoodMatch = address.match(/\(([^)]+)\)/u) ?? address.match(/([가-힣]+(?:동|읍|면|리|가))(?:\s|,|$)/u);
  return { roadWithNumber, roadName, neighborhood: neighborhoodMatch ? compactVisualText(neighborhoodMatch[1]!.split(/[,\s]/u)[0]!) : null };
}

function canonicalNaverBlogPostUrl(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (host !== "blog.naver.com" && host !== "m.blog.naver.com") return null;
    const pathParts = url.pathname.split("/").filter(Boolean);
    if (pathParts.length === 2 && /^[a-zA-Z0-9_-]{2,80}$/.test(pathParts[0]!) && /^\d{5,20}$/.test(pathParts[1]!)) {
      return `https://m.blog.naver.com/${pathParts[0]}/${pathParts[1]}`;
    }
    if (pathParts[0] === "PostView.naver" || pathParts[0] === "PostView.nhn") {
      const blogId = url.searchParams.get("blogId") ?? "";
      const logNo = url.searchParams.get("logNo") ?? "";
      if (/^[a-zA-Z0-9_-]{2,80}$/.test(blogId) && /^\d{5,20}$/.test(logNo)) return `https://m.blog.naver.com/${blogId}/${logNo}`;
    }
    return null;
  } catch {
    return null;
  }
}

function visualBlogAddressTokens(address: string) {
  const tokens = address.trim().split(/[\s,]+/u).filter(Boolean);
  // Bloggers rarely write the merged top-level administrative token (전남광주통합특별시 등); drop it for recall.
  return tokens.length > 1 && /(?:특별자치시|특별자치도|특별시|광역시|도)$/u.test(tokens[0]!) ? tokens.slice(1) : tokens;
}

// City/district/neighborhood tokens only — road and number tokens belong to the road evidence part,
// and including them in the region portion duplicates terms in the AND-query.
function visualBlogRegionTokens(address: string) {
  return visualBlogAddressTokens(address).filter((token) => !/(?:로|길)$/u.test(token) && !/^\d/u.test(token)).slice(0, 2);
}

function visualBlogQuery(businessName: string, address: string) {
  const road = address.match(/([가-힣A-Za-z0-9]+(?:로|길)\s*\d+(?:-\d+)?)/u)?.[1]?.replace(/\s+/g, " ");
  const region = visualBlogRegionTokens(address).join(" ");
  const fallback = visualBlogAddressTokens(address).slice(1, 3).join(" ");
  return `${businessName.trim()} ${region} ${road ?? fallback}`.replace(/\s+/g, " ").trim();
}

function visualBlogRelaxedQuery(businessName: string, address: string) {
  return `${businessName.trim()} ${visualBlogRegionTokens(address).join(" ")}`.replace(/\s+/g, " ").trim();
}

function httpsKakaoThumbnailUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!url.hostname.toLowerCase().endsWith(".kakaocdn.net")) return null;
    url.protocol = "https:";
    return url.toString();
  } catch {
    return null;
  }
}

function canonicalVisualBlogPostUrl(value: string, allowGeneralBlogHosts: boolean) {
  const naverUrl = canonicalNaverBlogPostUrl(value);
  if (naverUrl) return naverUrl;
  if (!allowGeneralBlogHosts) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if ((host === "www.youtube.com" || host === "m.youtube.com") && url.pathname === "/watch" && /^[a-zA-Z0-9_-]{6,20}$/.test(url.searchParams.get("v") ?? "")) {
      return `https://www.youtube.com/watch?v=${url.searchParams.get("v")}`;
    }
    if (host === "youtu.be" && /^\/[a-zA-Z0-9_-]{6,20}$/.test(url.pathname)) {
      return `https://www.youtube.com/watch?v=${url.pathname.slice(1)}`;
    }
    if (host === "tv.kakao.com" || host === "tv.naver.com" || host === "video.naver.com" || host === "m.tv.naver.com") {
      if (url.protocol !== "https:" && url.protocol !== "http:") return null;
      url.protocol = "https:";
      url.hash = "";
      return url.toString();
    }
    const allowed = host === "brunch.co.kr"
      || host === "blog.daum.net"
      || host === "m.blog.daum.net"
      || host === "cafe.daum.net"
      || host === "m.cafe.daum.net"
      || host.endsWith(".tistory.com")
      || host.endsWith(".blog.me");
    if (!allowed || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
    url.protocol = "https:";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function matchNaverBlogVisualPost(input: { businessName: string; address: string; candidates: VisualBlogCandidate[]; allowGeneralBlogHosts?: boolean }) {
  const targetName = compactVisualText(input.businessName);
  const { roadWithNumber, roadName, neighborhood } = roadEvidenceParts(input.address);
  const candidates = input.candidates.map((candidate) => {
    const text = compactVisualText(`${candidate.title} ${candidate.description}`);
    const includesName = targetName.length > 0 && text.includes(targetName);
    const prefixLength = Math.max(3, Math.floor(targetName.length * 0.7));
    const contained = !includesName && targetName.length >= 5 && text.includes(targetName.slice(0, prefixLength));
    const finalNameEvidence = includesName
      ? targetName.length >= 4 ? "EXACT" as const : "SHORT" as const
      : contained ? "CONTAINED" as const : null;
    const locationEvidence = roadWithNumber && text.includes(roadWithNumber) ? "EXACT_ADDRESS" as const
      : roadName && roadName.length >= 3 && text.includes(roadName) ? "ROAD_ONLY" as const
      : neighborhood && neighborhood.length >= 2 && text.includes(neighborhood) ? "NEIGHBORHOOD" as const
      : "NONE" as const;
    return {
      candidate,
      nameEvidence: finalNameEvidence,
      locationEvidence,
      canonicalUrl: canonicalVisualBlogPostUrl(candidate.link, input.allowGeneralBlogHosts === true),
      strong: Boolean(finalNameEvidence === "EXACT" && locationEvidence === "EXACT_ADDRESS"),
    };
  }).filter((candidate) => candidate.nameEvidence && candidate.canonicalUrl);
  const blogCandidates = candidates
    .sort((left, right) => Number(right.strong) - Number(left.strong) || right.candidate.postdate.localeCompare(left.candidate.postdate) || left.candidate.link.localeCompare(right.candidate.link))
    .slice(0, 3)
    .map((candidate) => ({
      title: candidate.candidate.title,
      link: candidate.canonicalUrl!,
      postdate: candidate.candidate.postdate,
      ...(candidate.candidate.thumbnailUrl ? { thumbnailUrl: candidate.candidate.thumbnailUrl } : {}),
      nameEvidence: candidate.nameEvidence!,
      locationEvidence: candidate.locationEvidence,
    }));
  const strong = candidates.filter((candidate) => candidate.strong);
  const uniqueStrong = [...new Map(strong.map((candidate) => [candidate.canonicalUrl, candidate])).values()];
  if (uniqueStrong.length > 1) return { status: "AMBIGUOUS" as const, candidate: null, blogCandidates };
  if (uniqueStrong.length === 1) return { status: "VERIFIED" as const, candidate: uniqueStrong[0]!, blogCandidates };
  return { status: blogCandidates.length ? "LIKELY" as const : "NO_MATCH" as const, candidate: null, blogCandidates };
}

async function kakaoVisualCallsThisMonth(db: AppDb, now: string) {
  const rows = await db.select({ afterState: adminAuditLogs.afterState }).from(adminAuditLogs)
    .where(and(eq(adminAuditLogs.action, "VISUAL_SOURCE_DISCOVERY"), gte(adminAuditLogs.createdAt, `${now.slice(0, 7)}-01T00:00:00.000Z`)));
  return rows.reduce((sum, row) => {
    try {
      const parsed = JSON.parse(row.afterState ?? "{}") as { provider?: string; kakaoCalls?: number };
      return sum + (parsed.provider === "KAKAO" && typeof parsed.kakaoCalls === "number" ? parsed.kakaoCalls : 0);
    } catch {
      return sum;
    }
  }, 0);
}

async function kakaoBlogVisualCallsToday(db: AppDb, now: string) {
  const rows = await db.select({ afterState: adminAuditLogs.afterState }).from(adminAuditLogs)
    .where(and(eq(adminAuditLogs.action, "VISUAL_SOURCE_DISCOVERY"), gte(adminAuditLogs.createdAt, `${now.slice(0, 10)}T00:00:00.000Z`)));
  return rows.reduce((sum, row) => {
    try {
      const parsed = JSON.parse(row.afterState ?? "{}") as { provider?: string; kakaoBlogCalls?: number };
      return sum + (parsed.provider === "KAKAO" && typeof parsed.kakaoBlogCalls === "number" ? parsed.kakaoBlogCalls : 0);
    } catch {
      return sum;
    }
  }, 0);
}

function kakaoStopImmediately(error: unknown) {
  return error instanceof KakaoLocalError && (error.code === "KAKAO_AUTH_FAILED" || error.code === "KAKAO_RATE_LIMITED");
}

function stopImmediately(error: unknown) {
  const code = error instanceof NaverLocalSearchError ? error.code : "";
  return code === "NAVER_LOCAL_SEARCH_QUOTA"
    || code === "NAVER_LOCAL_SEARCH_DISABLED"
    || code === "NAVER_LOCAL_SEARCH_REJECTED"
    || code === "NAVER_ACCOUNTING_UNAVAILABLE";
}

async function scanKakaoImageContent(row: DiscoveryRow, item: VisualSourceDiscoveryItem, input: VisualSourceDiscoveryInput, licenseAddress: string) {
  if (!input.kakaoImageSearch) throw new KakaoLocalError("KAKAO_REQUEST_INVALID");
  const query = isRelaxedContentScan(input.kakaoStrategy) ? visualBlogRelaxedQuery(row.businessName, licenseAddress) : visualBlogQuery(row.businessName, licenseAddress);
  const imageResults = await input.kakaoImageSearch({ query });
  item.imageCandidates = imageResults.documents.slice(0, 5).filter((document) => document.imageUrl.startsWith("https://") && document.docUrl.startsWith("https://")).map((document) => ({
    docUrl: document.docUrl,
    imageUrl: document.imageUrl,
    siteName: document.displaySitename,
    collection: document.collection,
    width: document.width,
    height: document.height,
    datetime: document.datetime,
  }));
  item.scanDiagnostics = {
    providerResults: imageResults.documents.length,
    resultHosts: [...new Set(imageResults.documents.slice(0, 10).map((document) => { try { return new URL(document.docUrl).hostname.toLowerCase(); } catch { return "invalid"; } }))].slice(0, 6),
    resultSample: imageResults.documents.slice(0, 3).map((document) => ({ title: `[${document.collection}] ${document.displaySitename}`.slice(0, 80), link: document.docUrl.slice(0, 120) })),
  };
  item.status = "NO_MATCH";
}

async function scanKakaoTextContent(row: DiscoveryRow, item: VisualSourceDiscoveryItem, input: VisualSourceDiscoveryInput, licenseAddress: string) {
  const contentSearch = isKakaoCafeScan(input.kakaoStrategy) ? input.kakaoCafeSearch : isKakaoVclipScan(input.kakaoStrategy) ? input.kakaoVclipSearch : input.kakaoBlogSearch;
  if (!contentSearch) throw new KakaoLocalError("KAKAO_REQUEST_INVALID");
  const query = isRelaxedContentScan(input.kakaoStrategy) ? visualBlogRelaxedQuery(row.businessName, licenseAddress) : visualBlogQuery(row.businessName, licenseAddress);
  const providerResults = await contentSearch({ query });
  const candidates = providerResults.documents.map((candidate) => ({
    title: candidate.title,
    link: candidate.url,
    description: candidate.contents,
    postdate: candidate.datetime.slice(0, 10).replaceAll("-", ""),
    thumbnailUrl: httpsKakaoThumbnailUrl(candidate.thumbnail),
  }));
  const matched = matchNaverBlogVisualPost({
    businessName: row.businessName,
    address: licenseAddress,
    candidates,
    allowGeneralBlogHosts: true,
  });
  item.status = matched.status === "VERIFIED" ? "NO_PLACE_LINK" : matched.status;
  item.blogCandidates = matched.blogCandidates;
  item.scanDiagnostics = {
    providerResults: candidates.length,
    resultHosts: [...new Set(candidates.slice(0, 10).map((c) => { try { return new URL(c.link).hostname.toLowerCase(); } catch { return "invalid"; } }))].slice(0, 6),
    resultSample: candidates.slice(0, 3).map((c) => ({ title: c.title.slice(0, 80), link: c.link.slice(0, 120) })),
  };
  if (matched.candidate) {
    item.naverName = matched.candidate.candidate.title;
    item.naverAddress = null;
    item.naverCategory = isKakaoCafeScan(input.kakaoStrategy) ? "KAKAO_CAFE" : isKakaoVclipScan(input.kakaoStrategy) ? "KAKAO_VCLIP" : "KAKAO_BLOG";
    item.evidenceCodes = isKakaoCafeScan(input.kakaoStrategy) ? ["KAKAO_CAFE_EXACT_NAME", "KAKAO_CAFE_EXACT_ADDRESS"] : isKakaoVclipScan(input.kakaoStrategy) ? ["KAKAO_VCLIP_EXACT_NAME", "KAKAO_VCLIP_EXACT_ADDRESS"] : ["KAKAO_BLOG_EXACT_NAME", "KAKAO_BLOG_EXACT_ADDRESS"];
    if (matched.status === "VERIFIED" && matched.candidate.canonicalUrl) {
      item.status = "MATCHED";
      item.photoUrl = matched.candidate.canonicalUrl;
    }
  }
}

async function scanKakaoPlace(row: DiscoveryRow, item: VisualSourceDiscoveryItem, input: VisualSourceDiscoveryInput, licenseAddress: string) {
  if (!input.kakaoSearch || row.licenseLatitude == null || row.licenseLongitude == null) throw new KakaoLocalError("KAKAO_REQUEST_INVALID");
  let documents: KakaoPlaceCandidate[];
  if (input.kakaoStrategy === "category") {
    const responses: KakaoPlaceSearchResult[] = [];
    for (const categoryGroupCode of ["FD6", "CE7"] as const) {
      responses.push(await input.kakaoSearch({
        query: row.businessName,
        categoryGroupCode,
        longitude: row.licenseLongitude,
        latitude: row.licenseLatitude,
        radius: 150,
        includePlaceUrl: true,
      }));
    }
    const byId = new Map<string, KakaoPlaceCandidate>();
    for (const candidate of responses.flatMap((response) => response.documents)) {
      if (!byId.has(candidate.id)) byId.set(candidate.id, candidate);
    }
    documents = [...byId.values()];
  } else {
    const wideKeyword = input.kakaoStrategy === "keyword-wide";
    documents = (await input.kakaoSearch({
      query: row.businessName,
      longitude: row.licenseLongitude,
      latitude: row.licenseLatitude,
      radius: wideKeyword ? 1_000 : 300,
      size: wideKeyword ? 15 : undefined,
      includePlaceUrl: true,
    })).documents;
  }
  const matched = matchKakaoVisualPlace({
    businessName: row.businessName,
    address: licenseAddress,
    latitude: row.licenseLatitude,
    longitude: row.licenseLongitude,
    candidates: documents,
    allowContainedName: input.kakaoStrategy === "category",
  });
  item.status = matched.status === "VERIFIED" ? "NO_PLACE_LINK" : matched.status;
  item.evidenceCodes = matched.evidenceCodes;
  item.reviewCandidates = matched.reviewCandidates;
  if (matched.candidate) {
    item.naverName = matched.candidate.name;
    item.naverAddress = matched.candidate.roadAddress || matched.candidate.address;
    item.naverCategory = matched.candidate.categoryGroupCode;
    item.kakaoPlaceId = matched.candidate.id;
    const photoUrl = kakaoCanonicalPlaceUrl(matched.candidate);
    if (matched.status === "VERIFIED" && photoUrl) {
      item.status = "MATCHED";
      item.photoUrl = photoUrl;
    }
  }
}

async function scanNaverBlogContent(row: DiscoveryRow, item: VisualSourceDiscoveryItem, input: VisualSourceDiscoveryInput, licenseAddress: string) {
  if (!input.naverBlogSearch) throw new NaverLocalSearchError("NAVER_LOCAL_SEARCH_UNAVAILABLE");
  const providerResults = await input.naverBlogSearch({
    businessName: row.businessName,
    address: licenseAddress,
    regionCode: row.regionCode,
  }, { source: "VISUAL_SOURCE_DISCOVERY" });
  const matched = matchNaverBlogVisualPost({ businessName: row.businessName, address: licenseAddress, candidates: providerResults });
  item.status = matched.status === "VERIFIED" ? "NO_PLACE_LINK" : matched.status;
  item.blogCandidates = matched.blogCandidates;
  item.scanDiagnostics = {
    providerResults: providerResults.length,
    resultHosts: [...new Set(providerResults.slice(0, 10).map((c) => { try { return new URL(c.link).hostname.toLowerCase(); } catch { return "invalid"; } }))].slice(0, 6),
    resultSample: providerResults.slice(0, 3).map((c) => ({ title: c.title.slice(0, 80), link: c.link.slice(0, 120) })),
  };
  if (matched.candidate) {
    item.naverName = matched.candidate.candidate.title;
    item.naverAddress = null;
    item.naverCategory = "NAVER_BLOG";
    item.evidenceCodes = ["NAVER_BLOG_EXACT_NAME", "NAVER_BLOG_EXACT_ADDRESS"];
    if (matched.status === "VERIFIED" && matched.candidate.canonicalUrl) {
      item.status = "MATCHED";
      item.photoUrl = matched.candidate.canonicalUrl;
    }
  }
}

async function scanNaverLocalPlace(row: DiscoveryRow, item: VisualSourceDiscoveryItem, input: VisualSourceDiscoveryInput, licenseAddress: string) {
  const providerResults = await input.adapter.search({
    businessName: row.businessName,
    address: licenseAddress,
    regionCode: row.regionCode,
  }, { source: "VISUAL_SOURCE_DISCOVERY" });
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
}

type VisualSourceDiscoveryInput = {
  placeIds: string[];
  now: string;
  adapter: NaverLocalSearchAdapter;
  provider?: "NAVER" | "KAKAO";
  kakaoStrategy?: "keyword" | "category" | "keyword-wide" | "kakao-blog" | "kakao-blog-relaxed" | "kakao-cafe" | "kakao-cafe-relaxed" | "kakao-vclip" | "kakao-vclip-relaxed" | "kakao-image" | "kakao-image-relaxed";
  kakaoSearch?: KakaoVisualSearch;
  kakaoBlogSearch?: (input: { query: string }) => Promise<{ documents: KakaoBlogCandidate[] }>;
  kakaoCafeSearch?: (input: { query: string }) => Promise<{ documents: KakaoBlogCandidate[] }>;
  kakaoVclipSearch?: (input: { query: string }) => Promise<{ documents: KakaoBlogCandidate[] }>;
  kakaoImageSearch?: (input: { query: string }) => Promise<{ documents: KakaoImageCandidate[] }>;
  naverStrategy?: "local" | "blog";
  naverBlogSearch?: NaverBlogSearch;
};

async function loadDiscoveryRows(db: AppDb, placeIds: string[]) {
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
  return rows;
}

async function assertKakaoVisualQuota(
  db: AppDb,
  input: VisualSourceDiscoveryInput,
  provider: "NAVER" | "KAKAO",
  byPlace: ReturnType<typeof firstRowsByPlace>,
  placeIds: string[],
): Promise<void> {
  if (provider === "KAKAO") {
    const callableRows = placeIds
      .map((placeId) => byPlace.get(placeId))
      .filter((row): row is DiscoveryRow => Boolean(row
        && row.placeStatus === "PUBLISHED"
        && row.licenseOpen === "OPEN"
        && row.licenseReviewStatus === "APPROVED"
        && (row.licenseAddress ?? row.licenseLotAddress)
        && hasPriorExactVerification(row)
        && (isKakaoContentScan(input.kakaoStrategy) || (row.licenseLatitude != null && row.licenseLongitude != null))));
    if (isKakaoContentScan(input.kakaoStrategy)) {
      const alreadyUsed = await kakaoBlogVisualCallsToday(db, input.now);
      if (alreadyUsed + callableRows.length > KAKAO_BLOG_VISUAL_SOURCE_DAILY_LIMIT) throw new Error("KAKAO_BLOG_VISUAL_SOURCE_DAILY_LIMIT");
    } else {
      const alreadyUsed = await kakaoVisualCallsThisMonth(db, input.now);
      const requiredCalls = callableRows.length * (input.kakaoStrategy === "category" ? 2 : 1);
      if (alreadyUsed + requiredCalls > KAKAO_VISUAL_SOURCE_MONTHLY_LIMIT) throw new Error("KAKAO_VISUAL_SOURCE_MONTHLY_LIMIT");
    }
  }
}

function summarizeDiscoveryResults(
  results: VisualSourceDiscoveryItem[],
  runId: string,
  provider: "NAVER" | "KAKAO",
  input: VisualSourceDiscoveryInput,
  placeIds: string[],
) {
  const scannedProviderRows = results.filter((item) => item.status !== "INELIGIBLE").length;
  const kakaoBlogCalls = provider === "KAKAO" && isKakaoContentScan(input.kakaoStrategy) ? scannedProviderRows : 0;
  const kakaoCalls = provider === "KAKAO" && !isKakaoContentScan(input.kakaoStrategy) ? scannedProviderRows * (input.kakaoStrategy === "category" ? 2 : 1) : 0;
  const summary = {
    runId,
    provider,
    kakaoCalls,
    kakaoBlogCalls,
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
  return summary;
}


export async function runVisualSourceDiscovery(db: AppDb, input: VisualSourceDiscoveryInput) {
  const provider = input.provider ?? "NAVER";
  const placeIds = [...new Set(input.placeIds)];
  const rows = await loadDiscoveryRows(db, placeIds);

  const byPlace = firstRowsByPlace(rows as DiscoveryRow[]);
  await assertKakaoVisualQuota(db, input, provider, byPlace, placeIds);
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
        provider,
        kakaoPlaceId: null,
        reviewCandidates: [],
      });
      continue;
    }
    const item = baseItem(row, provider);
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
      if (provider === "KAKAO" && isKakaoContentScan(input.kakaoStrategy)) {
        if (isKakaoImageScan(input.kakaoStrategy)) await scanKakaoImageContent(row, item, input, licenseAddress);
        else await scanKakaoTextContent(row, item, input, licenseAddress);
      } else if (provider === "KAKAO") {
        await scanKakaoPlace(row, item, input, licenseAddress);
      } else if (input.naverStrategy === "blog") {
        await scanNaverBlogContent(row, item, input, licenseAddress);
      } else {
        await scanNaverLocalPlace(row, item, input, licenseAddress);
      }
      results.push(item);
    } catch (error) {
      if (stopImmediately(error) || kakaoStopImmediately(error)) throw error;
      item.status = "PROVIDER_ERROR";
      item.errorCode = error instanceof NaverLocalSearchError || error instanceof KakaoLocalError ? error.code : "NAVER_LOCAL_SEARCH_UNAVAILABLE";
      results.push(item);
    }
  }

  const summary = summarizeDiscoveryResults(results, runId, provider, input, placeIds);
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
    NAVER_LOCAL_SEARCH_CLIENT_ID: env.NAVER_LOCAL_SEARCH_CLIENT_ID ?? "",
    NAVER_LOCAL_SEARCH_CLIENT_SECRET: env.NAVER_LOCAL_SEARCH_CLIENT_SECRET ?? "",
  };
  if (parsed.provider === "KAKAO" && parsed.strategy === "blog") {
    return Response.json({ error: { code: "INVALID_REQUEST", message: "blog strategy는 NAVER provider에만 사용할 수 있습니다." } }, { status: 400 });
  }
  if (parsed.provider === "NAVER" && isKakaoContentScan(parsed.strategy)) {
    return Response.json({ error: { code: "INVALID_REQUEST", message: "kakao-blog/kakao-cafe strategy는 KAKAO provider에만 사용할 수 있습니다." } }, { status: 400 });
  }
  if (parsed.provider === "NAVER") {
    try {
      assertNaverLocalSearchEnabled(naverEnv);
    } catch {
      return Response.json({ error: { code: "NAVER_LOCAL_SEARCH_DISABLED", message: "NAVER 시각 출처 검색이 비활성화되어 있습니다." } }, { status: 503 });
    }
  }
  const kakaoApiKey = env.KAKAO_REST_API_KEY?.trim() ?? "";
  if (parsed.provider === "KAKAO" && !kakaoApiKey) {
    return Response.json({ error: { code: "KAKAO_REST_API_KEY_REQUIRED", message: "Kakao 시각 출처 검색 자격정보가 필요합니다." } }, { status: 503 });
  }

  try {
    const result = await runVisualSourceDiscovery(createDb(env.DB), {
      placeIds: parsed.placeIds,
      now: new Date().toISOString(),
      adapter: createNaverLocalSearchAdapter(naverEnv, { database: env.DB }),
      provider: parsed.provider,
      kakaoStrategy: parsed.strategy === "blog" ? "keyword" : parsed.strategy,
      naverStrategy: parsed.strategy === "blog" ? "blog" : "local",
      naverBlogSearch: parsed.provider === "NAVER" && parsed.strategy === "blog"
        ? createNaverBlogSearchAdapter(naverEnv, { database: env.DB }).search
        : undefined,
      kakaoSearch: parsed.provider === "KAKAO" && !isKakaoContentScan(parsed.strategy)
        ? (searchInput) => searchInput.categoryGroupCode
          ? searchKakaoPlacesByCategory({ ...searchInput, categoryGroupCode: searchInput.categoryGroupCode, apiKey: kakaoApiKey })
          : searchKakaoPlaces({ ...searchInput, apiKey: kakaoApiKey })
        : undefined,
      kakaoBlogSearch: parsed.provider === "KAKAO" && (parsed.strategy === "kakao-blog" || parsed.strategy === "kakao-blog-relaxed")
        ? (searchInput) => searchKakaoBlogPosts({ ...searchInput, apiKey: kakaoApiKey })
        : undefined,
      kakaoCafeSearch: parsed.provider === "KAKAO" && isKakaoCafeScan(parsed.strategy)
        ? (searchInput) => searchKakaoCafePosts({ ...searchInput, apiKey: kakaoApiKey })
        : undefined,
      kakaoVclipSearch: parsed.provider === "KAKAO" && isKakaoVclipScan(parsed.strategy)
        ? (searchInput) => searchKakaoVclipPosts({ ...searchInput, apiKey: kakaoApiKey })
        : undefined,
      kakaoImageSearch: parsed.provider === "KAKAO" && isKakaoImageScan(parsed.strategy)
        ? (searchInput) => searchKakaoImagePosts({ ...searchInput, apiKey: kakaoApiKey })
        : undefined,
    });
    return Response.json({ ok: true, ...result });
  } catch (error) {
    console.error("VISUAL_SOURCE_DISCOVERY_FAILED", { message: error instanceof Error ? error.message : "unknown" });
    return Response.json({ error: { code: "VISUAL_SOURCE_DISCOVERY_FAILED", message: "시각 출처 검색을 완료하지 못했습니다." } }, { status: 503 });
  }
}
