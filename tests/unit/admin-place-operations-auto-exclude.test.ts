import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const intents = "app/features/operations/admin-place-operation-intents.server.ts";

function handlerBody(source: string, name: string) {
  const start = source.indexOf(`export async function ${name}`);
  expect(start).toBeGreaterThan(-1);
  const rest = source.slice(start);
  const end = rest.indexOf("\nexport async function", 10);
  return end === -1 ? rest : rest.slice(0, end);
}

describe("place review confident advance button action", () => {
  it("wires the evidence-only advance service and never publishes or calls NAVER on that path", () => {
    const route = readFileSync("app/routes/admin-place-operations.tsx", "utf8");
    const module = readFileSync(intents, "utf8");

    expect(route).toContain('if (intent === "advance-confident-review-items") return await handleAdvanceConfidentReviewItems(reviewCtx);');
    expect(route).toContain('intent === "publish-review-items"');
    expect(route).toContain('intent === "verify-review-items-with-naver"');

    const body = handlerBody(module, "handleAdvanceConfidentReviewItems");
    expect(body).toContain("advanceConfidentReviewWorkItems");
    expect(body).not.toContain("publishReviewedPlaces");
    expect(body).not.toContain("verifyReviewItemsWithNaver");
    expect(body).not.toContain("createNaverLocalSearchAdapter");
  });
});

describe("place review automatic non-food exclusion action", () => {
  it("uses the automatic exclusion service only for source review", () => {
    const route = readFileSync("app/routes/admin-place-operations.tsx", "utf8");
    const module = readFileSync(intents, "utf8");

    expect(route).toContain('intent === "auto-exclude-non-food-review-items"');
    expect(module).toContain("autoExcludeNonFoodReviewItems");
    expect(route).toContain("checkReviewRequest");
    expect(route).toMatch(/form\s*\.getAll\("autoWorkItem"\)/);
  });

  it("returns automatic-exclusion failures as an actionable response instead of escaping the route", () => {
    const module = readFileSync(intents, "utf8");

    expect(module).toContain("reviewErrorMessage");
    expect(module).toContain("reviewCaughtError");
    expect(module).toContain("autoExcludeNonFoodReviewItems");
    expect(module).toContain("status: 400");

    const body = handlerBody(module, "handleAutoExcludeNonFoodReviewItems");
    expect(body).toContain("try {");
    expect(body).toContain("reviewCaughtError(error)");
  });
});
