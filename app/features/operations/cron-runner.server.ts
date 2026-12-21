export type CronTask = { name: string; run: () => Promise<unknown> };
export type CronTaskOutcome = { name: string; ok: boolean; durationMs: number; error?: string };

// 유지보수 cron은 하나의 invocation에서 여러 태스크를 돌린다. Promise.all을 그대로 쓰면
// 첫 rejection이 invocation을 실패로 마킹하면서 나머지 태스크를 분리된(detached) 상태로
// 남겨 성공·실패 어느 쪽도 관측할 수 없게 된다. 태스크마다 격리·계측하고 모두 끝난 뒤
// 집계해서 실패가 있으면 throw한다 — Cron Events가 부분 실패를 성공으로 표시하지 않도록(RSI 관례).
export async function runIsolatedCronTasks(tasks: CronTask[]): Promise<CronTaskOutcome[]> {
  const outcomes = await Promise.all(tasks.map(async ({ name, run }): Promise<CronTaskOutcome> => {
    const startedAt = Date.now();
    try {
      await run();
      const outcome: CronTaskOutcome = { name, ok: true, durationMs: Date.now() - startedAt };
      console.info("CRON_TASK", outcome);
      return outcome;
    } catch (caught) {
      const outcome: CronTaskOutcome = {
        name,
        ok: false,
        durationMs: Date.now() - startedAt,
        error: caught instanceof Error ? caught.message.slice(0, 200) : "UNKNOWN_ERROR",
      };
      console.error("CRON_TASK", outcome);
      return outcome;
    }
  }));
  const failed = outcomes.filter((outcome) => !outcome.ok);
  if (failed.length > 0) {
    throw new Error(`CRON_TASKS_FAILED:${failed.map((outcome) => outcome.name).join(",")}`);
  }
  return outcomes;
}
