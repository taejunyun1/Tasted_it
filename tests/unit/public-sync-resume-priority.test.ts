import { describe, expect, it } from "vitest";
import { selectPublicSyncResume } from "../../app/features/candidates/scheduled-sync.server";

describe("selectPublicSyncResume", () => {
  it("prefers a pending backlog over older failed runs", () => {
    const runs = [{ id: "failed", status: "FAILED" }, { id: "pending", status: "PENDING" }];
    expect(selectPublicSyncResume(runs, "2026-12-06T00:00:00.000Z", () => ({ canResume: true }))?.id).toBe("pending");
  });

  it("uses failed runs only when no pending or interrupted run can resume", () => {
    const runs = [{ id: "failed", status: "FAILED" }, { id: "pending", status: "PENDING" }];
    expect(selectPublicSyncResume(runs, "2026-12-06T00:00:00.000Z", (run) => ({ canResume: run.status === "FAILED" }))?.id).toBe("failed");
  });
});
