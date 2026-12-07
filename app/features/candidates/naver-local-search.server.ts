import { z } from "zod";

import type { RegionCode } from "./public-data";
import { markNaverDispatch, NaverAccountingError, reserveNaverAttempt, settleNaverAttempt, type NaverAttemptContext } from "../operations/provider-usage.server";

const NAVER_LOCAL_SEARCH_URL = "https://naverapihub.apigw.ntruss.com/search/v1/local";
const NAVER_LOCAL_SEARCH_TIMEOUT_MS = 4_000;
const NAVER_LOCAL_SEARCH_RESULT_LIMIT = 5;
const NAVER_WGS84_SCALE = 10_000_000;

const itemSchema = z.object({
  title: z.string(),
  link: z.string().optional(),
  category: z.string(),
  address: z.string(),
  roadAddress: z.string(),
  mapx: z.union([z.string(), z.number()]),
  mapy: z.union([z.string(), z.number()]),
}).strict();

const responseSchema = z.object({
  total: z.number().int().nonnegative(),
  items: z.array(itemSchema).max(NAVER_LOCAL_SEARCH_RESULT_LIMIT),
}).strict();

export type NaverLocalSearchResult = {
  name: string;
  category: string;
  address: string;
  latitude: number;
  longitude: number;
  link?: string;
};

export type NaverLocalSearchInput = {
  businessName: string;
  address: string;
  regionCode: RegionCode;
};

export type NaverLocalSearchAdapter = {
  readonly accounted?: boolean;
  search(input: NaverLocalSearchInput, context?: NaverAttemptContext): Promise<NaverLocalSearchResult[]>;
};

export type NaverLocalSearchEnv = Pick<Cloudflare.Env,
  "NAVER_LOCAL_SEARCH_ENABLED" | "NAVER_API_HUB_KEY_ID" | "NAVER_API_HUB_KEY" | "NAVER_LOCAL_SEARCH_DAILY_LIMIT"
>;

export class NaverLocalSearchError extends Error {
  readonly retryable: boolean;

  constructor(
    readonly code:
      | "NAVER_LOCAL_SEARCH_DISABLED"
      | "NAVER_LOCAL_SEARCH_TIMEOUT"
      | "NAVER_LOCAL_SEARCH_QUOTA"
      | "NAVER_LOCAL_SEARCH_REJECTED"
      | "NAVER_LOCAL_SEARCH_UNAVAILABLE"
      | "NAVER_LOCAL_SEARCH_RESPONSE_INVALID"
      | "NAVER_ACCOUNTING_UNAVAILABLE",
    retryable = false,
    detail?: string,
  ) {
    super(detail ? `${code}:${detail}` : code);
    this.name = "NaverLocalSearchError";
    this.retryable = retryable;
  }
}

export function assertNaverLocalSearchEnabled(env: NaverLocalSearchEnv) {
  if (env.NAVER_LOCAL_SEARCH_ENABLED !== "true" || !hasCredentials(env)) {
    throw new NaverLocalSearchError("NAVER_LOCAL_SEARCH_DISABLED");
  }
}

export function createNaverLocalSearchAdapter(
  env: NaverLocalSearchEnv,
  options: { database: D1Database; fetchImpl?: typeof fetch; clock?: () => Date },
): NaverLocalSearchAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  const clock = options.clock ?? (() => new Date());
  return {
    accounted: true,
    async search(input, context) {
      assertNaverLocalSearchEnabled(env);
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

      const url = new URL(NAVER_LOCAL_SEARCH_URL);
      url.search = new URLSearchParams({
        query: buildQuery(input),
        display: String(NAVER_LOCAL_SEARCH_RESULT_LIMIT),
        start: "1",
        sort: "random",
      }).toString();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), NAVER_LOCAL_SEARCH_TIMEOUT_MS);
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
        const parsed = responseSchema.safeParse(projectResponse(payload, context.source === "VISUAL_SOURCE_DISCOVERY"));
        if (!parsed.success) throw new NaverLocalSearchError("NAVER_LOCAL_SEARCH_RESPONSE_INVALID");

        const results = parsed.data.items.map(toResult);
        if (results.some((result) => !validCoordinates(result.latitude, result.longitude) || !result.name || !result.category || !result.address)) {
          throw new NaverLocalSearchError("NAVER_LOCAL_SEARCH_RESPONSE_INVALID");
        }
        await settleNaverAttempt(options.database, { id: attemptId, now: clock().toISOString(), outcome: "SUCCEEDED" });
        return results;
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

function hasCredentials(env: NaverLocalSearchEnv) {
  return typeof env.NAVER_API_HUB_KEY_ID === "string" && env.NAVER_API_HUB_KEY_ID.trim().length > 0 && typeof env.NAVER_API_HUB_KEY === "string" && env.NAVER_API_HUB_KEY.trim().length > 0;
}

function validInput(input: NaverLocalSearchInput) {
  return input.businessName.trim().length > 0 && input.businessName.length <= 120
    && input.address.trim().length > 0 && input.address.length <= 240
    && (input.regionCode === "GWANGJU" || input.regionCode === "JEONNAM");
}

function buildQuery(input: NaverLocalSearchInput) {
  return `${input.businessName.trim()} ${input.address.trim().split(/\s+/).slice(0, 4).join(" ")}`.trim();
}

function httpError(status: number) {
  if (status === 429) return new NaverLocalSearchError("NAVER_LOCAL_SEARCH_QUOTA");
  if (status >= 500 && status <= 599) return new NaverLocalSearchError("NAVER_LOCAL_SEARCH_UNAVAILABLE", true);
  return new NaverLocalSearchError("NAVER_LOCAL_SEARCH_REJECTED");
}

function projectResponse(payload: unknown, includeLink = false) {
  if (!payload || typeof payload !== "object" || !("items" in payload) || !Array.isArray(payload.items)) return payload;
  const value = payload as Record<string, unknown>;
  const items = value.items as unknown[];
  return {
    total: value.total,
    items: items.map((item) => {
      if (!item || typeof item !== "object") return item;
      const raw = item as Record<string, unknown>;
      return {
        title: raw.title,
        ...(includeLink && typeof raw.link === "string" ? { link: raw.link } : {}),
        category: raw.category,
        address: raw.address,
        roadAddress: raw.roadAddress,
        mapx: raw.mapx,
        mapy: raw.mapy,
      };
    }),
  };
}

function toResult(item: z.infer<typeof itemSchema>): NaverLocalSearchResult {
  return {
    name: stripMarkup(item.title).trim(),
    category: item.category.trim(),
    address: (item.roadAddress || item.address).trim(),
    latitude: coordinate(item.mapy),
    longitude: coordinate(item.mapx),
    ...(item.link ? { link: item.link } : {}),
  };
}

function coordinate(value: string | number) {
  const parsed = typeof value === "number" ? value : Number(value);
  return parsed / NAVER_WGS84_SCALE;
}

function validCoordinates(latitude: number, longitude: number) {
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

function stripMarkup(value: string) {
  return value.replace(/<[^>]+>/g, "");
}
