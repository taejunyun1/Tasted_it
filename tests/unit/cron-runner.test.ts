import { describe, expect, it, vi } from "vitest";
import { runIsolatedCronTasks } from "../../app/features/operations/cron-runner.server";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe("runIsolatedCronTasks", () => {
  it("모든 태스크가 성공하면 결과를 반환하고 throw하지 않는다", async () => {
    const outcomes = await runIsolatedCronTasks([
      { name: "alpha", run: async () => undefined },
      { name: "beta", run: async () => undefined },
    ]);
    expect(outcomes.map((outcome) => [outcome.name, outcome.ok])).toEqual([["alpha", true], ["beta", true]]);
  });

  it("한 태스크가 조기에 reject해도 나머지는 끝까지 실행한다", async () => {
    const slow = deferred<undefined>();
    let slowFinished = false;
    const failing = deferred<undefined>();
    const pending = runIsolatedCronTasks([
      { name: "fast-failure", run: () => failing.promise },
      { name: "slow-success", run: async () => { await slow.promise; slowFinished = true; } },
    ]);
    failing.reject(new Error("BOOM"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(slowFinished).toBe(false);
    slow.resolve(undefined);
    await expect(pending).rejects.toThrow("CRON_TASKS_FAILED");
    expect(slowFinished).toBe(true);
  });

  it("동기적으로 throw하는 태스크도 격리된다", async () => {
    let survivorRan = false;
    const pending = runIsolatedCronTasks([
      { name: "sync-thrower", run: () => { throw new Error("SYNC_BOOM"); } },
      { name: "survivor", run: async () => { survivorRan = true; } },
    ]);
    await expect(pending).rejects.toThrow("CRON_TASKS_FAILED");
    expect(survivorRan).toBe(true);
  });

  it("실패한 태스크 이름이 집계 오류에 포함된다", async () => {
    const pending = runIsolatedCronTasks([
      { name: "good-one", run: async () => undefined },
      { name: "bad-one", run: async () => { throw new Error("x"); } },
    ]);
    const failure = await pending.catch((caught: unknown) => caught);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("bad-one");
    expect((failure as Error).message).not.toContain("good-one");
  });

  it("태스크별 CRON_TASK 구조화 로그를 남긴다", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(runIsolatedCronTasks([
        { name: "ok-task", run: async () => undefined },
        { name: "fail-task", run: async () => { throw new Error("detail"); } },
      ])).rejects.toThrow("CRON_TASKS_FAILED");
      const infoEvents = info.mock.calls.filter((call) => call[0] === "CRON_TASK");
      const errorEvents = error.mock.calls.filter((call) => call[0] === "CRON_TASK");
      expect(infoEvents).toHaveLength(1);
      expect(infoEvents[0]?.[1]).toMatchObject({ name: "ok-task", ok: true });
      expect(errorEvents).toHaveLength(1);
      expect(errorEvents[0]?.[1]).toMatchObject({ name: "fail-task", ok: false, error: "detail" });
    } finally {
      info.mockRestore();
      error.mockRestore();
    }
  });
});
