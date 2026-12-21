// 로더 브랜치별 소요를 구조화 로그로 남긴다. D1 왕복 외의 실제 지배 구간(직렬 깊이·무거운 SQL)을
// 운영 tail에서 구분하기 위한 관측 표면 — CRON_TASK와 같은 관례.
export async function timedBranch<T>(timings: Record<string, number>, name: string, promise: Promise<T>): Promise<T> {
  const started = Date.now();
  const result = await promise;
  timings[name] = Date.now() - started;
  return result;
}

export function logLoaderTiming(route: string, timings: Record<string, number>, total: number, extra: Record<string, unknown> = {}) {
  console.info("LOADER_TIMING", { route, ...timings, total, ...extra });
}
