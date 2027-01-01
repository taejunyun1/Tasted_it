import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { loader as placeDetailLoader } from "../../app/routes/place-detail";
import { action } from "../../app/routes/place-views-resource";

const ORIGIN = "https://retaste.test";
const BROWSER = "Mozilla/5.0 (iPhone; CPU iPhone OS 20_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/20.0 Mobile/15E148 Safari/604.1";
const now = "2026-12-31T00:00:00Z";
let placeId: string;
let hiddenPlaceId: string;

beforeEach(async () => {
  placeId = `view-${crypto.randomUUID()}`;
  hiddenPlaceId = `${placeId}-hidden`;
  const categoryId = `${placeId}-category`;
  await env.DB.prepare("INSERT INTO categories(id,slug,name,emoji,sort_order,created_at,updated_at) VALUES(?,?,?,'🍲',1,?,?)")
    .bind(categoryId, categoryId, "국밥·해장국", now, now).run();
  for (const [id, status] of [[placeId, "PUBLISHED"], [hiddenPlaceId, "HIDDEN"]]) {
    await env.DB.prepare("INSERT INTO places(id,slug,name,status,address,neighborhood,latitude,longitude,search_text,created_at,updated_at) VALUES(?,?,?,?,'합성 주소','합성 동네',35.14,126.92,?,?,?)")
      .bind(id, id, "합성 국밥", status, "합성 국밥", now, now).run();
    await env.DB.prepare("INSERT INTO place_categories(place_id,category_id,is_primary) VALUES(?,?,1)").bind(id, categoryId).run();
  }
});

async function send(id: string, headers: Record<string, string> = { Origin: ORIGIN }, method = "POST") {
  const response = await action({
    request: new Request(`${ORIGIN}/resources/place-views/${id}`, { method, headers: { "User-Agent": BROWSER, ...headers } }),
    params: { placeId: id },
  } as never);
  return response.status;
}

async function views(id = placeId) {
  const row = await env.DB.prepare("SELECT SUM(detail_views) AS n FROM place_daily_metrics WHERE place_id=?").bind(id).first<{ n: number | null }>();
  return row?.n ?? 0;
}

describe("place detail view counter", () => {
  it("adds one view for each opened detail", async () => {
    expect(await send(placeId)).toBe(204);
    expect(await send(placeId)).toBe(204);
    expect(await views()).toBe(2);
  });

  it("rejects requests that another site or no browser page sent", async () => {
    expect(await send(placeId, { Origin: "https://elsewhere.invalid" })).toBe(403);
    expect(await send(placeId, { Origin: "null" })).toBe(403);
    expect(await send(placeId, {})).toBe(403);
    expect(await send(placeId, { Origin: ORIGIN }, "PUT")).toBe(405);
    expect(await views()).toBe(0);
  });

  it("does not count crawlers that run the page", async () => {
    expect(await send(placeId, { Origin: ORIGIN, "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" })).toBe(204);
    expect(await views()).toBe(0);
  });

  it("does not count places that are missing or not public", async () => {
    expect(await send(hiddenPlaceId)).toBe(404);
    expect(await send("missing-place")).toBe(404);
    expect(await views(hiddenPlaceId)).toBe(0);
  });

  it("uses the same definition of public as the detail page", async () => {
    await env.DB.prepare("UPDATE places SET non_restaurant_name_match=1 WHERE id=?").bind(placeId).run();
    await expect(placeDetailLoader({ request: new Request(`${ORIGIN}/places/${placeId}`), params: { placeSlug: placeId } } as never)).rejects.toMatchObject({ status: 404 });
    expect(await send(placeId)).toBe(404);
    expect(await views()).toBe(0);
  });

  it("keeps the detail GET free of metric writes (SEC-11)", async () => {
    await placeDetailLoader({ request: new Request(`${ORIGIN}/places/${placeId}`), params: { placeSlug: placeId } } as never);
    expect(await views()).toBe(0);
  });
});
