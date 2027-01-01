import { afterEach, expect, it, vi } from "vitest";

import { reviewCaughtError } from "../../app/features/operations/admin-place-operation-intents.server";

afterEach(() => vi.restoreAllMocks());

it("logs the database's reason for an unexpected review error, never the bound values", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const error = new Error("Failed query: select * from users where email = ? params: synthetic-private-value", {
    cause: new Error("D1_ERROR: too many SQL variables"),
  });
  expect(reviewCaughtError(error)).toMatchObject({ data: { ok: false, code: "UNKNOWN" }, init: { status: 400 } });
  expect(log.mock.calls).toEqual([["PLACE_REVIEW_UNEXPECTED", { code: "UNEXPECTED", cause: "D1_ERROR: too many SQL variables" }]]);
});

it("does not log an error that the review screen explains", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  reviewCaughtError(new Error("SOURCE_NOT_READY"));
  expect(log).not.toHaveBeenCalled();
});
