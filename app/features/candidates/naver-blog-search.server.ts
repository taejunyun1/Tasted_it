import { z } from "zod";

import type { RegionCode } from "./public-data";
import { markNaverDispatch, NaverAccountingError, reserveNaverAttempt, settleNaverAttempt, type NaverAttemptContext } from "../operations/provider-usage.server";
import { NaverLocalSearchError, type NaverLocalSearchEnv } from "./naver-local-search.server";

const NAVER_BLOG_SEARCH_URL = "https://naverapihub.apigw.ntruss.com/search/v1/blog";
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
  env: NaverLocalSearchEnv,
  options: { database: D1Database; fetchImpl?: typeof fetch; clock?: () => Date },
): { search: NaverBlogSearch } {
  const fetchImpl = options.fetchImpl ?? fetch;
  const clock = options.clock ?? (() => new Date());
  return {
    async search(input, context) {
      if (env.NAVER_LOCAL_SEARCH_ENABLED !== "true" || !env.NAVER_API_HUB_KEY_ID?.trim() || !env.NAVER_API_HUB_KEY?.trim()) {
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

      const url = new URL(NAVER_BLOG_SEARCH_URL);
      url.search = new URLSearchParams({
        query: buildQuery(input),
        display: String(NAVER_BLOG_SEARCH_RESULT_LIMIT),
        start: "1",
        sort: "sim",
        format: "json",
      }).toString();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), NAVER_BLOG_SEARCH_TIMEOUT_MS);
      let responseReceived = false;
      try {
        let response: Response;
        try {
          response = await fetchImpl(url.toString(), {
            headers: {
              "X-NCP-APIGW-API-KEY-ID": env.NAVER_API_HUB_KEY_ID,
              "X-NCP-APIGW-API-KEY": env.NAVER_API_HUB_KEY,
            },
            signal: controller.signal,
          });
        } catch {
          throw new NaverLocalSearchError(controller.signal.aborted ? "NAVER_LOCAL_SEARCH_TIMEOUT" : "NAVER_LOCAL_SEARCH_UNAVAILABLE", !controller.signal.aborted);
        }
        responseReceived = true;
        if (!response.ok) throw httpError(response.status);
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          throw new NaverLocalSearchError(controller.signal.aborted ? "NAVER_LOCAL_SEARCH_TIMEOUT" : "NAVER_LOCAL_SEARCH_RESPONSE_INVALID");
        }
        const parsed = responseSchema.safeParse(projectResponse(payload));
        if (!parsed.success) throw new NaverLocalSearchError("NAVER_LOCAL_SEARCH_RESPONSE_INVALID");
        await settleNaverAttempt(options.database, { id: attemptId, now: clock().toISOString(), outcome: "SUCCEEDED" });
        return parsed.data.items.map((item) => ({
          title: stripMarkup(item.title).trim(),
          link: item.link.trim(),
          description: stripMarkup(item.description).trim(),
          postdate: item.postdate,
        }));
      } catch (error) {
        if (error instanceof NaverAccountingError) throw new NaverLocalSearchError("NAVER_ACCOUNTING_UNAVAILABLE");
        const code = error instanceof NaverLocalSearchError ? error.code : "NAVER_LOCAL_SEARCH_UNAVAILABLE";
        try { await settleNaverAttempt(options.database, { id: attemptId, now: clock().toISOString(), outcome: !responseReceived || code === "NAVER_LOCAL_SEARCH_TIMEOUT" ? "UNKNOWN" : "FAILED", failureCode: code }); }
        catch { throw new NaverLocalSearchError("NAVER_ACCOUNTING_UNAVAILABLE"); }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}

function validInput(input: NaverBlogSearchInput) {
  return input.businessName.trim().length > 0 && input.businessName.length <= 120
    && input.address.trim().length > 0 && input.address.length <= 240
    && (input.regionCode === "GWANGJU" || input.regionCode === "JEONNAM");
}

function buildQuery(input: NaverBlogSearchInput) {
  return `${input.businessName.trim()} ${input.address.trim().split(/\s+/).slice(0, 4).join(" ")}`.trim();
}

function httpError(status: number) {
  if (status === 429) return new NaverLocalSearchError("NAVER_LOCAL_SEARCH_QUOTA", false, `HTTP_${status}`);
  if (status >= 500 && status <= 599) return new NaverLocalSearchError("NAVER_LOCAL_SEARCH_UNAVAILABLE", true, `HTTP_${status}`);
  return new NaverLocalSearchError("NAVER_LOCAL_SEARCH_REJECTED", false, `HTTP_${status}`);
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
