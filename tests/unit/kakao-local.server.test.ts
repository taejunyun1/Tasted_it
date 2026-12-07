import { describe, expect, it, vi } from "vitest";

import {
  KakaoLocalError,
  searchKakaoPlaces,
  searchKakaoPlacesByCategory,
  searchKakaoBlogPosts,
} from "../../app/features/places/kakao-local.server";

const input = {
  apiKey: "test-key",
  query: "테스트식당 광주광역시 동구 테스트로 1",
  longitude: 126.9,
  latitude: 35.1,
};

function kakaoResponse(documents: unknown[] = [
  {
    id: "123",
    place_name: "테스트식당",
    category_group_code: "FD6",
    address_name: "광주광역시 동구 테스트동 1",
    road_address_name: "광주광역시 동구 테스트로 1",
    x: "126.9",
    y: "35.1",
    phone: "062-123-4567",
    place_url: "https://place.map.kakao.com/123",
  },
]) {
  return new Response(JSON.stringify({ documents }));
}

function errorDetails(error: unknown) {
  expect(error).toBeInstanceOf(KakaoLocalError);
  return error as KakaoLocalError;
}

describe("searchKakaoPlaces", () => {
  it("performs one constrained request and returns only the required candidate fields", async () => {
    const fetchImpl = vi.fn(async () => kakaoResponse());

    const result = await searchKakaoPlaces({ ...input, fetchImpl });

    expect(fetchImpl).toHaveBeenCalledOnce();
    const [requestUrl, requestInit] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const url = new URL(requestUrl);
    expect(url.origin + url.pathname).toBe("https://dapi.kakao.com/v2/local/search/keyword.json");
    expect(Object.fromEntries(url.searchParams)).toEqual({ query: input.query, x: "126.9", y: "35.1", radius: "1000", size: "5" });
    const headers = new Headers(requestInit.headers);
    expect([...headers.keys()]).toEqual(["authorization"]);
    expect(headers.get("Authorization")).toBe("KakaoAK test-key");
    expect(result.documents).toEqual([{
      id: "123",
      name: "테스트식당",
      categoryGroupCode: "FD6",
      address: "광주광역시 동구 테스트동 1",
      roadAddress: "광주광역시 동구 테스트로 1",
      longitude: 126.9,
      latitude: 35.1,
      phone: "062-123-4567",
    }]);
  });

  it("keeps place URLs out of liveness searches unless visual provenance explicitly requests them", async () => {
    const normalFetch = vi.fn(async () => kakaoResponse());
    const normal = await searchKakaoPlaces({ ...input, fetchImpl: normalFetch });
    expect(normal.documents[0]).not.toHaveProperty("placeUrl");

    const visualFetch = vi.fn(async () => kakaoResponse());
    const visual = await searchKakaoPlaces({ ...input, includePlaceUrl: true, fetchImpl: visualFetch });
    expect(visual.documents[0]).toMatchObject({ placeUrl: "https://place.map.kakao.com/123" });
  });

  it("uses the bounded wider result size only when explicitly requested", async () => {
    const fetchImpl = vi.fn(async () => kakaoResponse([]));

    await searchKakaoPlaces({ ...input, size: 15, fetchImpl });
    expect(new URL((fetchImpl.mock.calls[0] as [string])[0]).searchParams.get("size")).toBe("15");

    await searchKakaoPlaces({ ...input, size: 30, fetchImpl });
    expect(new URL((fetchImpl.mock.calls[1] as [string])[0]).searchParams.get("size")).toBe("15");
  });

  it("caps a supplied radius at 1000 and accepts empty documents", async () => {
    const fetchImpl = vi.fn(async () => kakaoResponse([]));

    await expect(searchKakaoPlaces({ ...input, radius: 2_000, fetchImpl })).resolves.toEqual({ documents: [] });
    const [requestUrl] = fetchImpl.mock.calls[0] as [string];
    expect(new URL(requestUrl).searchParams.get("radius")).toBe("1000");
  });

  it.each([
    [429, "KAKAO_RATE_LIMITED", true],
    [500, "KAKAO_SERVER_ERROR", true],
    [401, "KAKAO_AUTH_FAILED", false],
  ])("maps HTTP %i to a safe retry policy", async (status, code, retryable) => {
    const fetchImpl = vi.fn(async () => new Response(null, { status }));

    await expect(searchKakaoPlaces({ ...input, fetchImpl })).rejects.toSatisfy((error: unknown) => {
      const details = errorDetails(error);
      return details.code === code && details.retryable === retryable;
    });
  });

  it("aborts the single request after three seconds", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    }));
    const pending = searchKakaoPlaces({ ...input, fetchImpl });
    const rejection = expect(pending).rejects.toSatisfy((error: unknown) => {
      const details = errorDetails(error);
      return details.code === "KAKAO_REQUEST_TIMEOUT" && details.retryable === false;
    });

    await vi.advanceTimersByTimeAsync(3_000);

    await rejection;
    vi.useRealTimers();
  });

  it("aborts a response body that stalls after fetch resolves", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const response = {
      ok: true,
      json: vi.fn(() => new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      })),
    } as unknown as Response;
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return Promise.resolve(response);
    });
    const pending = searchKakaoPlaces({ ...input, fetchImpl });
    const outcome = pending.then(
      () => ({ state: "resolved" as const }),
      (error: unknown) => ({ state: "rejected" as const, error }),
    );

    await vi.advanceTimersByTimeAsync(3_000);
    const result = Promise.race([
      outcome,
      new Promise<{ state: "pending" }>((resolve) => setTimeout(() => resolve({ state: "pending" }), 1)),
    ]);
    await vi.advanceTimersByTimeAsync(1);

    await expect(result).resolves.toMatchObject({
      state: "rejected",
      error: expect.objectContaining({ code: "KAKAO_REQUEST_TIMEOUT", retryable: false }),
    });
    vi.useRealTimers();
  });

  it("queries nearby food and cafe candidates through the official category endpoint", async () => {
    const fetchImpl = vi.fn(async () => kakaoResponse());

    const result = await searchKakaoPlacesByCategory({
      apiKey: input.apiKey,
      categoryGroupCode: "FD6",
      longitude: input.longitude,
      latitude: input.latitude,
      radius: 150,
      includePlaceUrl: true,
      fetchImpl,
    });

    const [requestUrl, requestInit] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const url = new URL(requestUrl);
    expect(url.origin + url.pathname).toBe("https://dapi.kakao.com/v2/local/search/category.json");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      category_group_code: "FD6", x: "126.9", y: "35.1", radius: "150", size: "15", sort: "distance",
    });
    expect(new Headers(requestInit.headers).get("Authorization")).toBe("KakaoAK test-key");
    expect(result.documents[0]).toMatchObject({ id: "123", placeUrl: "https://place.map.kakao.com/123" });
  });

  it("rejects malformed JSON without exposing request data", async () => {
    const fetchImpl = vi.fn(async () => new Response("not-json"));

    await expect(searchKakaoPlaces({ ...input, fetchImpl })).rejects.toSatisfy((error: unknown) => {
      const details = errorDetails(error);
      const rendered = JSON.stringify(details);
      return details.code === "KAKAO_RESPONSE_INVALID"
        && details.retryable === false
        && !rendered.includes(input.query)
        && !rendered.includes(input.apiKey)
        && !rendered.includes("dapi.kakao.com");
    });
  });
});


describe("searchKakaoBlogPosts", () => {
  it("uses one bounded official blog search request and projects only review evidence fields", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      meta: { total_count: 1, pageable_count: 1, is_end: true },
      documents: [{
        title: "<b>미성해물칼국수</b> 방문기",
        contents: "동문로 125에서 먹은 후기",
        url: "https://example.tistory.com/123",
        blogname: "공개 블로그",
        thumbnail: "http://search3.kakaocdn.net/argon/130x130_85_c/example",
        datetime: "2026-12-01T10:00:00.000+09:00",
        extra: "not projected",
      }],
    })));

    const result = await searchKakaoBlogPosts({ apiKey: input.apiKey, query: input.query, fetchImpl });

    expect(result).toEqual({ documents: [{
      title: "미성해물칼국수 방문기",
      contents: "동문로 125에서 먹은 후기",
      url: "https://example.tistory.com/123",
      thumbnail: "http://search3.kakaocdn.net/argon/130x130_85_c/example",
      datetime: "2026-12-01T10:00:00.000+09:00",
    }] });
    const [requestUrl, requestInit] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const url = new URL(requestUrl);
    expect(url.origin + url.pathname).toBe("https://dapi.kakao.com/v2/search/blog");
    expect(Object.fromEntries(url.searchParams)).toEqual({ query: input.query, sort: "accuracy", page: "1", size: "5" });
    expect(new Headers(requestInit.headers).get("Authorization")).toBe("KakaoAK test-key");
  });
});
