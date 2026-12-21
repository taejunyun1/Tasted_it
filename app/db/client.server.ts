import { drizzle } from "drizzle-orm/d1";

import * as schema from "./schema";

export function createDb(database: D1Database) {
  return drizzle(database, { schema });
}

export type AppDb = ReturnType<typeof createDb>;

// 읽기 복제 세션은 공개 카탈로그(places·categories·평가 스냅샷 등 배치/관리자가 갱신하는 데이터) 전용이다.
// 세션·저장·평가·온보딩처럼 사용자 본인이 쓰는 데이터는 read-your-write 보장을 위해 primary(createDb)로 읽어야 한다.
// 세션 내부 일관성은 bookmark가 보장하므로 한 요청 안에서는 세션 하나를 공유한다.
export function createCatalogReadDb(database: D1Database, input: { replicationEnabled?: string }): AppDb {
  if (input.replicationEnabled !== "true") return createDb(database);
  // D1DatabaseSession은 prepare/batch만 노출해 D1Database 타입과 맞지 않지만 drizzle가 쓰는 표면은 동일하다.
  return drizzle(database.withSession() as unknown as D1Database, { schema });
}
