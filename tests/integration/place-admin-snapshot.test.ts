import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { placeSnapshotStatement } from "../../app/features/places/place-admin-snapshot.server";

it("reads the publication catalog after the catalog passes the previous 3000-place boundary", async () => {
  await env.DB.prepare(`WITH RECURSIVE seq(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM seq WHERE x<3001)
    INSERT INTO places(id,slug,name,status,address,neighborhood,latitude,longitude,search_text,created_at,updated_at)
    SELECT 'bulk-'||x,'bulk-'||x,'합성 식당 '||x,'PUBLISHED','광주광역시 동구 동명로 '||x||' (동명동)','동명동',35.15,126.92,'합성 식당 '||x,'2026-12-07T00:00:00.000Z','2026-12-07T00:00:00.000Z' FROM seq`).run();
  const snapshot = await placeSnapshotStatement(env.DB, {}, true).read();
  expect(snapshot.rows.catalog).toHaveLength(3001);
});
