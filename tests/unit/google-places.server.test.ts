import { describe, expect, it, vi } from "vitest";

import { searchGooglePlacesByText, resolveGooglePlacePhotoUri, GooglePlacesError } from "../../app/features/places/google-places.server";

const searchFixture = {
  places: [{
    id: "ChIJabc123",
    displayName: { text: "만나공원", languageCode: "ko" },
    formattedAddress: "대한민국 전라남도 목포시",
    location: { latitude: 34.8, longitude: 126.4 },
    googleMapsUri: "https://maps.google.com/?cid=123",
    photos: [{
      name: "places/ChIJabc123/photos/photoRef1",
      widthPx: 1200,
      heightPx: 800,
      authorAttributions: [{
        displayName: "사용자",
        uri: "https://maps.google.com/contrib/1",
        photoUri: "https://lh3.googleusercontent.com/example",
      }],
    }],
  }],
};

describe("searchGooglePlacesByText", () => {
  it("posts textQuery with minimal Pro-tier field mask and projects candidates", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(searchFixture)));
    const result = await searchGooglePlacesByText("만나공원 목포", { apiKey: "key", fetch: fetchImpl as unknown as typeof fetch });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: "ChIJabc123",
      displayName: "만나공원",
      latitude: 34.8,
      photos: [{ name: "places/ChIJabc123/photos/photoRef1" }],
    });
    expect(result[0].photos[0].authorAttributions[0].displayName).toBe("사용자");
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://places.googleapis.com/v1/places:searchText");
    const headers = new Headers(init.headers);
    expect(headers.get("X-Goog-Api-Key")).toBe("key");
    const mask = headers.get("X-Goog-FieldMask") ?? "";
    expect(mask).toContain("places.photos");
    expect(mask).not.toContain("nationalPhoneNumber");
    const body = JSON.parse(String(init.body));
    expect(body.textQuery).toBe("만나공원 목포");
    expect(body.languageCode).toBe("ko");
    expect(body.regionCode).toBe("KR");
  });

  it("returns empty array when places field is absent", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({})));
    await expect(searchGooglePlacesByText("x", { apiKey: "k", fetch: fetchImpl as unknown as typeof fetch })).resolves.toEqual([]);
  });

  it("classifies auth rejection as non-retryable", async () => {
    const fetchImpl = vi.fn(async () => new Response("denied", { status: 403 }));
    const error = await searchGooglePlacesByText("x", { apiKey: "k", fetch: fetchImpl as unknown as typeof fetch }).catch((e) => e);
    expect(error).toBeInstanceOf(GooglePlacesError);
    expect((error as GooglePlacesError).code).toBe("GOOGLE_PLACES_AUTH_REJECTED");
    expect((error as GooglePlacesError).retryable).toBe(false);
  });

  it("classifies rate limiting and upstream errors as retryable", async () => {
    for (const status of [429, 503]) {
      const fetchImpl = vi.fn(async () => new Response("x", { status }));
      const error = await searchGooglePlacesByText("x", { apiKey: "k", fetch: fetchImpl as unknown as typeof fetch }).catch((e) => e);
      expect((error as GooglePlacesError).retryable).toBe(true);
    }
  });

  it("rejects schema-mismatched success bodies", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ places: [{ unexpected: true }] })));
    const error = await searchGooglePlacesByText("x", { apiKey: "k", fetch: fetchImpl as unknown as typeof fetch }).catch((e) => e);
    expect((error as GooglePlacesError).code).toBe("GOOGLE_PLACES_SCHEMA");
  });
});

describe("resolveGooglePlacePhotoUri", () => {
  it("uses skipHttpRedirect and returns photoUri", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ name: "n", photoUri: "https://lh3.googleusercontent.com/abc" })));
    const result = await resolveGooglePlacePhotoUri("places/p/photos/r", { apiKey: "key", fetch: fetchImpl as unknown as typeof fetch });
    expect(result.photoUri).toBe("https://lh3.googleusercontent.com/abc");
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("skipHttpRedirect=true");
    expect(url).toContain("maxWidthPx=800");
    expect(new Headers(init.headers).get("X-Goog-Api-Key")).toBe("key");
  });

  it("clamps width bounds", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ photoUri: "u" })));
    await resolveGooglePlacePhotoUri("p", { apiKey: "k", maxWidthPx: 99999, fetch: fetchImpl as unknown as typeof fetch });
    expect((fetchImpl.mock.calls[0] as [string])[0]).toContain("maxWidthPx=4800");
  });
});
