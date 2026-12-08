import { describe, expect, it, vi } from "vitest";

import { createNaverBlogSearchAdapter } from "../../app/features/candidates/naver-blog-search.server";

const input = { businessName: "미성해물칼국수", address: "전남광주통합특별시 여수시 동문로 125 1층", regionCode: "JEONNAM" as const };
const env = { NAVER_LOCAL_SEARCH_ENABLED: "true", NAVER_API_HUB_KEY_ID: "id", NAVER_API_HUB_KEY: "key", NAVER_LOCAL_SEARCH_DAILY_LIMIT: "20000" };

function quotaDb() {
  let attempt: Record<string, unknown> | null = null;
  return {
    batch: vi.fn(async () => {
      attempt = { id: "attempt" };
      return [{}, {}, { meta: { changes: 1 } }];
    }),
    prepare: vi.fn((sql: string) => ({
      bind: (...values: unknown[]) => ({
        run: vi.fn(async () => ({ meta: { changes: 1 } })),
      }),
    })),
  } as unknown as D1Database;
}

describe("createNaverBlogSearchAdapter", () => {
  it("uses the official blog endpoint and projects only review-discovery fields", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      total: 1,
      items: [{
        title: "<b>미성해물칼국수</b> 방문기",
        link: "https://blog.naver.com/example/223000000001",
        description: "동문로 125 방문 후기",
        bloggername: "공개 블로거",
        bloggerlink: "https://blog.naver.com/example",
        postdate: "20261201",
        extra: "not projected",
      }],
    })));
    const adapter = createNaverBlogSearchAdapter(env, { database: quotaDb(), fetchImpl });

    await expect(adapter.search(input, { source: "VISUAL_SOURCE_DISCOVERY" })).resolves.toEqual([{
      title: "미성해물칼국수 방문기",
      link: "https://blog.naver.com/example/223000000001",
      description: "동문로 125 방문 후기",
      postdate: "20261201",
    }]);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe("https://naverapihub.apigw.ntruss.com/search/v1/blog");
    expect(parsed.searchParams.get("query")).toBe("미성해물칼국수 여수시 동문로 125");
    expect(parsed.searchParams.get("display")).toBe("5");
    expect(new Headers(init.headers).get("X-NCP-APIGW-API-KEY-ID")).toBe("id");
  });
  it("retries with a city-only relaxed query when the strict query returns zero items", async () => {
    const queries: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      const query = new URL(url).searchParams.get("query") ?? "";
      queries.push(query);
      const relaxed = queries.length > 1;
      return new Response(JSON.stringify({
        total: relaxed ? 3 : 0,
        items: relaxed ? [{
          title: "<b>미성해물칼국수</b> 방문기",
          link: "https://blog.naver.com/example/223000000001",
          description: "여수 칼국수 후기",
          bloggername: "공개 블로거",
          bloggerlink: "https://blog.naver.com/example",
          postdate: "20261201",
        }] : [],
      }));
    }) as never;
    const adapter = createNaverBlogSearchAdapter(env, { database: quotaDb(), fetchImpl });
    const results = await adapter.search(input, { source: "VISUAL_SOURCE_DISCOVERY" });
    expect(results).toHaveLength(1);
    expect(queries).toHaveLength(2);
    expect(queries[0]).toBe("미성해물칼국수 여수시 동문로 125");
    expect(queries[1]).toBe("미성해물칼국수 여수시");
  });

  it("does not retry when the strict query already returns items", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      return new Response(JSON.stringify({
        total: 1,
        items: [{
          title: "<b>미성해물칼국수</b> 방문기",
          link: "https://blog.naver.com/example/223000000001",
          description: "동문로 125",
          bloggername: "공개 블로거",
          bloggerlink: "https://blog.naver.com/example",
          postdate: "20261201",
        }],
      }));
    }) as never;
    const adapter = createNaverBlogSearchAdapter(env, { database: quotaDb(), fetchImpl });
    await expect(adapter.search(input, { source: "VISUAL_SOURCE_DISCOVERY" })).resolves.toHaveLength(1);
    expect(calls).toBe(1);
  });

  it("keeps the non-secret upstream HTTP status in the diagnostic message", async () => {
    const adapter = createNaverBlogSearchAdapter(env, { database: quotaDb(), fetchImpl: async () => new Response("no", { status: 403 }), clock: () => new Date("2026-12-07T14:00:00.000Z") });
    await expect(adapter.search(input, { source: "VISUAL_SOURCE_DISCOVERY" })).rejects.toMatchObject({
      code: "NAVER_LOCAL_SEARCH_REJECTED",
      message: "NAVER_LOCAL_SEARCH_REJECTED:API_HUB_HTTP_403",
    });
  });

  it("prefers the API hub over legacy credentials when both are configured", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ total: 0, items: [] })));
    const adapter = createNaverBlogSearchAdapter({ ...env, NAVER_LOCAL_SEARCH_CLIENT_ID: "legacy-id", NAVER_LOCAL_SEARCH_CLIENT_SECRET: "legacy-secret" }, { database: quotaDb(), fetchImpl });

    await expect(adapter.search(input, { source: "VISUAL_SOURCE_DISCOVERY" })).resolves.toEqual([]);
    const [url] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(new URL(url).origin + new URL(url).pathname).toBe("https://naverapihub.apigw.ntruss.com/search/v1/blog");
  });

  it("falls back to legacy credentials when the API hub rejects the request", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes("naverapihub")) return new Response("forbidden", { status: 403 });
      return new Response(JSON.stringify({
        total: 1,
        items: [{ title: "<b>미성해물칼국수</b>", link: "https://blog.naver.com/x/1", description: "후기", postdate: "20261201" }],
      }));
    });
    const adapter = createNaverBlogSearchAdapter({ ...env, NAVER_LOCAL_SEARCH_CLIENT_ID: "legacy-id", NAVER_LOCAL_SEARCH_CLIENT_SECRET: "legacy-secret" }, { database: quotaDb(), fetchImpl });

    await expect(adapter.search(input, { source: "VISUAL_SOURCE_DISCOVERY" })).resolves.toEqual([{
      title: "미성해물칼국수",
      link: "https://blog.naver.com/x/1",
      description: "후기",
      postdate: "20261201",
    }]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [secondUrl, secondInit] = fetchImpl.mock.calls[1] as [string, RequestInit];
    expect(new URL(secondUrl).origin + new URL(secondUrl).pathname).toBe("https://openapi.naver.com/v1/search/blog.json");
    expect(new Headers(secondInit.headers).get("X-Naver-Client-Id")).toBe("legacy-id");
  });

  it("does not fall back when the hub failure is not a rejection", async () => {
    const fetchImpl = vi.fn(async () => new Response("err", { status: 500 }));
    const adapter = createNaverBlogSearchAdapter({ ...env, NAVER_LOCAL_SEARCH_CLIENT_ID: "legacy-id", NAVER_LOCAL_SEARCH_CLIENT_SECRET: "legacy-secret" }, { database: quotaDb(), fetchImpl });

    await expect(adapter.search(input, { source: "VISUAL_SOURCE_DISCOVERY" })).rejects.toMatchObject({ code: "NAVER_LOCAL_SEARCH_UNAVAILABLE" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reports the legacy rejection detail when both modes are rejected", async () => {
    const fetchImpl = vi.fn(async () => new Response("no", { status: 403 }));
    const adapter = createNaverBlogSearchAdapter({ ...env, NAVER_LOCAL_SEARCH_CLIENT_ID: "legacy-id", NAVER_LOCAL_SEARCH_CLIENT_SECRET: "legacy-secret" }, { database: quotaDb(), fetchImpl });

    await expect(adapter.search(input, { source: "VISUAL_SOURCE_DISCOVERY" })).rejects.toMatchObject({
      code: "NAVER_LOCAL_SEARCH_REJECTED",
      message: "NAVER_LOCAL_SEARCH_REJECTED:LEGACY_HTTP_403",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("uses the legacy official Search endpoint only when hub credentials are absent", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ total: 0, items: [] })));
    const adapter = createNaverBlogSearchAdapter({ NAVER_LOCAL_SEARCH_ENABLED: "true", NAVER_LOCAL_SEARCH_DAILY_LIMIT: "20000", NAVER_LOCAL_SEARCH_CLIENT_ID: "legacy-id", NAVER_LOCAL_SEARCH_CLIENT_SECRET: "legacy-secret" }, { database: quotaDb(), fetchImpl });

    await expect(adapter.search(input, { source: "VISUAL_SOURCE_DISCOVERY" })).resolves.toEqual([]);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(new URL(url).origin + new URL(url).pathname).toBe("https://openapi.naver.com/v1/search/blog.json");
    expect(new Headers(init.headers).get("X-Naver-Client-Id")).toBe("legacy-id");
    expect(new Headers(init.headers).get("X-NCP-APIGW-API-KEY-ID")).toBeNull();
    expect(new URL(url).searchParams.get("format")).toBeNull();
  });

});
