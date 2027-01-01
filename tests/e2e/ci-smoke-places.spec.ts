import { expect, test, type Page } from "@playwright/test";

test("home five-slot and a published place load", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "지금 갈 만한 5곳" })).toBeVisible();
  await page.goto("/places/sample-dongmyeong-ramen");
  await expect(page.getByRole("heading", { name: "Re:Taste 샘플 라멘 동명" })).toBeVisible();
});

const countedView = (page: Page) => page.waitForResponse((response) =>
  new URL(response.url()).pathname === "/resources/place-views/sample-place-1" && response.request().method() === "POST", { timeout: 10_000 });

test("an opened detail page is counted", async ({ page }) => {
  const counted = countedView(page);
  await page.goto("/places/sample-dongmyeong-ramen");
  expect((await counted).status()).toBe(204);
});

test("an opened detail sheet is counted", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/places?${new URLSearchParams({ q: "Re:Taste 샘플 라멘 동명" })}`);
  const counted = countedView(page);
  await page.locator(".discovery-grid").getByRole("link", { name: "Re:Taste 샘플 라멘 동명 상세 보기", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Re:Taste 샘플 라멘 동명", exact: true })).toBeVisible();
  expect((await counted).status()).toBe(204);
});
