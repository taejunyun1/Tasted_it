import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { createCatalogReadDb } from "../../app/db/client.server";
import { getPublicPlacePage } from "../../app/features/places/place.server";

const now = "2026-11-18T02:00:00.000Z";
const bbox = [126.8, 35.1, 127, 35.2] as [number, number, number, number];

async function fixture() {
  const key = `replica-${crypto.randomUUID()}`, category = `${key}-category`;
  await env.DB.prepare("INSERT INTO categories(id,slug,name,emoji,sort_order,is_active,created_at,updated_at) VALUES(?,?,'합성 식당','🍚',1,1,?,?)").bind(category, category, now, now).run();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO places(id,slug,name,status,address,neighborhood,latitude,longitude,search_text,created_at,updated_at) VALUES(?,?,'복제맛집','PUBLISHED','합성 주소','합성',35.15,126.9,?,?,?)").bind(key, key, key, now, now),
    env.DB.prepare("INSERT INTO place_categories(place_id,category_id,is_primary) VALUES(?,?,1)").bind(key, category),
  ]);
  return { key, category };
}

it("returns catalog reads through a replication session identical to primary", async () => {
  const { key, category } = await fixture();
  const primary = createCatalogReadDb(env.DB, { replicationEnabled: "false" });
  const replica = createCatalogReadDb(env.DB, { replicationEnabled: "true" });
  const filters = { query: key, categorySlug: category, bbox };
  const [primaryPage, replicaPage] = await Promise.all([
    getPublicPlacePage(primary, filters, 1),
    getPublicPlacePage(replica, filters, 1),
  ]);
  expect(replicaPage).toEqual(primaryPage);
  expect(replicaPage.places.map((place) => place.id)).toEqual([key]);
});
