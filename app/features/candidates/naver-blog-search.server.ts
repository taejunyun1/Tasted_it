import { z } from "zod";

import type { RegionCode } from "./public-data";
import { markNaverDispatch, NaverAccountingError, reserveNaverAttempt, settleNaverAttempt, type NaverAttemptContext } from "../operations/provider-usage.server";
import { NaverLocalSearchError, type NaverLocalSearchEnv } from "./naver-local-search.server";

const NAVER_BLOG_SEARCH_URL = "https://naverapihub.apigw.ntruss.com/search/v1/blog";
const NAVER_LEGACY_BLOG_SEARCH_URL = "https://openapi.naver.com/v1/search/blog.json";
const NAVER_BLOG_SEARCH_TIMEOUT_MS = 4_000;
const NAVER_BLOG_SEARCH_RESULT_LIMIT = 5;

const itemSchema = z.object({
  title: z.string(),
  link: z.string(),
  description: z.string(),
  postdate: z.string().regex(/^\d{8}$/),
}).strict();

const responseSchema = z.object({
  total: z.number().int().nonnegative(),
  items: z.array(itemSchema).max(NAVER_BLOG_SEARCH_RESULT_LIMIT),
}).strict();

type NaverBlogSearchEnv = NaverLocalSearchEnv & {
  NAVER_LOCAL_SEARCH_CLIENT_ID?: string;
  NAVER_LOCAL_SEARCH_CLIENT_SECRET?: string;
};

export type NaverBlogSearchInput = {
  businessName: string;
  address: string;
  regionCode: RegionCode;
};

export type NaverBlogCandidate = {
  title: string;
  link: string;
  description: string;
  postdate: string;
};

export type NaverBlogSearch = (input: NaverBlogSearchInput, context?: NaverAttemptContext) => Promise<NaverBlogCandidate[]>;

export function createNaverBlogSearchAdapter(
  env: NaverBlogSearchEnv,
  options: { database: D1Database; fetchImpl?: typeof fetch; clock?: () => Date },
): { search: NaverBlogSearch } {
  const fetchImpl = options.fetchImpl ?? fetch;
  const clock = options.clock ?? (() => new Date());
  return {
    async search(input, context) {
      const useApiHub = Boolean(env.NAVER_API_HUB_KEY_ID?.trim() && env.NAVER_API_HUB_KEY?.trim());
      const useLegacy = !useApiHub && Boolean(env.NAVER_LOCAL_SEARCH_CLIENT_ID?.trim() && env.NAVER_LOCAL_SEARCH_CLIENT_SECRET?.trim());
      const configured = useLegacy || useApiHub;
      if (env.NAVER_LOCAL_SEARCH_ENABLED !== "true" || !configured) {
        throw new NaverLocalSearchError("NAVER_LOCAL_SEARCH_DISABLED");
      }
      if (!validInput(input)) throw new NaverLocalSearchError("NAVER_LOCAL_SEARCH_REJECTED");
      if (!context) throw new NaverLocalSearchError("NAVER_ACCOUNTING_UNAVAILABLE");

      let attemptId = "";
      try {
        for (let rollover = 0; rollover < 3; rollover++) {
          const permit = await reserveNaverAttempt(options.database, { regionCode: input.regionCode, context, now: clock().toISOString(), env });
          const dispatchAt = clock().toISOString();
          if (dispatchAt.slice(0, 10) !== permit.utcDay) continue;
          await markNaverDispatch(options.database, permit.id, dispatchAt);
          if (clock().toISOString().slice(0, 10) !== permit.utcDay) {
            await settleNaverAttempt(options.database, { id: permit.id, now: clock().toISOString(), outcome: "UNKNOWN", failureCode: "UTC_DAY_CHANGED" });
            continue;
          }
          attemptId = permit.id;
          break;
        }
        if (!attemptId) throw new NaverAccountingError("NAVER_ACCOUNTING_UNAVAILABLE");
      } catch (error) {
        throw new NaverLocalSearchError(error instanceof NaverAccountingError ? error.code : "NAVER_ACCOUNTING_UNAVAILABLE");
      }

      const hasLegacyKeys = Boolean(env.NAVER_LOCAL_SEARCH_CLIENT_ID?.trim() && env.NAVER_LOCAL_SEARCH_CLIENT_SECRET?.trim());
      const legacyCascade: boolean[] = useApiHub ? (hasLegacyKeys ? [false, true] : [false]) : [true];
      let responseReceived = false;
      const requestOnce = async (legacyMode: boolean, query: string): Promise<NaverBlogCandidate[]> => {
        const url = new URL(legacyMode ? NAVER_LEGACY_BLOG_SEARCH_URL : NAVER_BLOG_SEARCH_URL);
        const searchParams = new URLSearchParams({
          query,
          display: String(NAVER_BLOG_SEARCH_RESULT_LIMIT),
          start: "1",
          sort: "sim",
        });
        if (!legacyMode) searchParams.set("format", "json");
        url.search = searchParams.toString();
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), NAVER_BLOG_SEARCH_TIMEOUT_MS);
        try {
          let response: Response;
          try {
            response = await fetchImpl(url.toString(), {
              headers: legacyMode ? {
                "X-Naver-Client-Id": env.NAVER_LOCAL_SEARCH_CLIENT_ID!,
                "X-Naver-Client-Secret": env.NAVER_LOCAL_SEARCH_CLIENT_SECRET!,
              } : {
                "X-NCP-APIGW-API-KEY-ID": env.NAVER_API_HUB_KEY_ID,
                "X-NCP-APIGW-API-KEY": env.NAVER_API_HUB_KEY,
              },
              signal: controller.signal,
            });
          } catch {
            throw new NaverLocalSearchError(controller.signal.aborted ? "NAVER_LOCAL_SEARCH_TIMEOUT" : "NAVER_LOCAL_SEARCH_UNAVAILABLE", !controller.signal.aborted);
          }
          responseReceived = true;
          if (!response.ok) throw httpError(response.status, legacyMode ? "LEGACY" : "API_HUB");
          let payload: unknown;
          try {
            payload = await response.json();
          } catch {
            throw new NaverLocalSearchError(controller.signal.aborted ? "NAVER_LOCAL_SEARCH_TIMEOUT" : "NAVER_LOCAL_SEARCH_RESPONSE_INVALID");
          }
          const parsed = responseSchema.safeParse(projectResponse(payload));
          if (!parsed.success) throw new NaverLocalSearchError("NAVER_LOCAL_SEARCH_RESPONSE_INVALID");
          return parsed.data.items.map((item) => ({
            title: stripMarkup(item.title).trim(),
            link: item.link.trim(),
            description: stripMarkup(item.description).trim(),
            postdate: item.postdate,
          }));
        } finally {
          clearTimeout(timeout);
        }
      };
      let lastError: unknown = null;
      const searchWithCascade = async (query: string): Promise<NaverBlogCandidate[] | null> => {
        for (const legacyMode of legacyCascade) {
          try {
            return await requestOnce(legacyMode, query);
          } catch (error) {
            lastError = error;
            const code = error instanceof NaverLocalSearchError ? error.code : "NAVER_LOCAL_SEARCH_UNAVAILABLE";
            const isLastMode = legacyMode === legacyCascade[legacyCascade.length - 1];
            if (code !== "NAVER_LOCAL_SEARCH_REJECTED" || isLastMode) break;
          }
        }
        return null;
      };
      // recall cascade: strict query first, then a city-only relaxed retry when strict is empty —
      // same permit, mirroring the apihub→legacy cascade (upstream volume stays trivial vs the daily cap).
      let result: NaverBlogCandidate[] | null = await searchWithCascade(buildQuery(input));
      if (result !== null && result.length === 0) {
        result = await searchWithCascade(buildQuery(input, true));
      }
      if (result !== null) {
        await settleNaverAttempt(options.database, { id: attemptId, now: clock().toISOString(), outcome: "SUCCEEDED" });
        return result;
      }
      if (lastError instanceof NaverAccountingError) throw new NaverLocalSearchError("NAVER_ACCOUNTING_UNAVAILABLE");
      const code = lastError instanceof NaverLocalSearchError ? lastError.code : "NAVER_LOCAL_SEARCH_UNAVAILABLE";
      try { await settleNaverAttempt(options.database, { id: attemptId, now: clock().toISOString(), outcome: !responseReceived || code === "NAVER_LOCAL_SEARCH_TIMEOUT" ? "UNKNOWN" : "FAILED", failureCode: code }); }
      catch { throw new NaverLocalSearchError("NAVER_ACCOUNTING_UNAVAILABLE"); }
      throw lastError instanceof Error ? lastError : new NaverLocalSearchError("NAVER_LOCAL_SEARCH_UNAVAILABLE");
    },
  };
}

function validInput(input: NaverBlogSearchInput) {
  return input.businessName.trim().length > 0 && input.businessName.length <= 120
    && input.address.trim().length > 0 && input.address.length <= 240
    && (input.regionCode === "GWANGJU" || input.regionCode === "JEONNAM");
}

function buildQuery(input: NaverBlogSearchInput, relaxed = false) {
  const tokens = blogQueryAddressTokens(input.address);
  // relaxed recall: city/district token only — road+number AND-constraints collapse recall
  // for places whose blog coverage never mentions the exact road.
  return `${input.businessName.trim()} ${tokens.slice(0, relaxed ? 1 : 3).join(" ")}`.trim();
}

// Bloggers rarely write the merged top-level administrative token (전남광주통합특별시 등).
// Keeping it in the AND-query collapses recall to zero, so drop it and keep city/road discipline.
export function blogQueryAddressTokens(address: string) {
  const tokens = address.trim().split(/[\s,]+/u).filter(Boolean);
  return tokens.length > 1 && /(?:특별자치시|특별자치도|특별시|광역시|도)$/u.test(tokens[0]!) ? tokens.slice(1) : tokens;
}

function httpError(status: number, authMode: "API_HUB" | "LEGACY") {
  const detail = `${authMode}_HTTP_${status}`;
  if (status === 429) return new NaverLocalSearchError("NAVER_LOCAL_SEARCH_QUOTA", false, detail);
  if (status >= 500 && status <= 599) return new NaverLocalSearchError("NAVER_LOCAL_SEARCH_UNAVAILABLE", true, detail);
  return new NaverLocalSearchError("NAVER_LOCAL_SEARCH_REJECTED", false, detail);
}

function projectResponse(payload: unknown) {
  if (!payload || typeof payload !== "object" || !("items" in payload) || !Array.isArray(payload.items)) return payload;
  const value = payload as Record<string, unknown>;
  return {
    total: value.total,
    items: (value.items as unknown[]).map((item) => {
      if (!item || typeof item !== "object") return item;
      const raw = item as Record<string, unknown>;
      return { title: raw.title, link: raw.link, description: raw.description, postdate: raw.postdate };
    }),
  };
}

function stripMarkup(value: string) {
  return value.replace(/<[^>]+>/g, "");
}
