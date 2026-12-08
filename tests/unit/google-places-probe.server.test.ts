import { describe, expect, it, vi } from "vitest";

import { handleGooglePlacesProbeRequest, GOOGLE_PLACES_PROBE_PATH } from "../../app/features/operations/google-places-probe.server";
import { INTERNAL_OPS_TOKEN_HEADER } from "../../app/features/operations/intake-naver-verification.server";

const env = { DB: {} as unknown as D1Database, INTERNAL_OPS_TOKEN: "token", GOOGLE_PLACES_API_KEY: "key" };

function post(body: unknown, token = "token") {
  return new Request(`https://example.com${GOOGLE_PLACES_PROBE_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", [INTERNAL_OPS_TOKEN_HEADER]: token },
    body: JSON.stringify(body),
  });
}

describe("handleGooglePlacesProbeRequest", () => {
  it("ignores other paths", async () => {
    const res = await handleGooglePlacesProbeRequest(new Request("https://example.com/other"), env);
    expect(res).toBeNull();
  });

  it("returns 404 without valid internal token", async () => {
    const res = await handleGooglePlacesProbeRequest(post({ queries: ["x"] }, "wrong"), env);
    expect(res?.status).toBe(404);
  });

  it("returns 503 when API key is missing", async () => {
    const res = await handleGooglePlacesProbeRequest(post({ queries: ["만나공원 목포"] }), { INTERNAL_OPS_TOKEN: "token" });
    expect(res?.status).toBe(503);
    const body = await res?.json() as { error: { code: string } };
    expect(body.error.code).toBe("GOOGLE_PLACES_API_KEY_REQUIRED");
  });

  it("rejects oversized query batches", async () => {
    const res = await handleGooglePlacesProbeRequest(post({ queries: ["a", "b", "c", "d", "e", "f"] }), env);
    expect(res?.status).toBe(400);
  });
});
