import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { publicObservedHours } from "../../app/features/places/public-information";

const migration = readFileSync("drizzle/0067_place_hours_observations.sql", "utf8");
const information = readFileSync("app/components/places/PlaceInformation.tsx", "utf8");

function row(overrides: Partial<Parameters<typeof publicObservedHours>[0][number]> = {}) {
  return {
    weekday: 1, opensAt: "11:30", closesAt: "15:00", isClosed: false, note: null,
    sourcePublisher: "다음 카페 · 너와 나의 아름다운 동행", sourceUrl: "https://cafe.daum.net/365together/CNQe/4172",
    sourcePublishedAt: "2026-09-24", observedAt: "2026-12-08T00:00:00Z", ...overrides,
  };
}

describe("hours observations provenance lane", () => {
  it("shapes weekday rows with source provenance attached", () => {
    const shaped = publicObservedHours([row(), row({ weekday: 6, isClosed: true, opensAt: null, closesAt: null })]);
    expect(shaped?.sourcePublisher).toContain("다음 카페");
    expect(shaped?.publishedOn).toBe("2026-09-24");
    expect(shaped?.days.find((day) => day.weekday === 1)?.summary).toBe("11:30~15:00");
    expect(shaped?.days.find((day) => day.weekday === 6)?.summary).toBe("휴무");
    expect(shaped?.days.every((day) => day.verifiedOn === null)).toBe(true);
  });

  it("rejects malformed rows instead of guessing", () => {
    expect(publicObservedHours([row({ opensAt: "25:99" })])?.days[0].summary).toBe("정보 미확인");
    expect(publicObservedHours([row({ isClosed: true })])?.days[0].summary).toBe("정보 미확인");
    expect(publicObservedHours([])).toBeNull();
  });

  it("keeps the provenance lane separate from administrator-confirmed hours", () => {
    expect(migration).toContain("CREATE TABLE place_hours_observations");
    expect(migration).toContain("source_quote TEXT NOT NULL");
    expect(migration).toContain("UNIQUE(place_id, weekday, source_url)");
    expect(information).toContain("observed.sourcePublisher");
    expect(information).toContain("게시)");
    expect(information).toContain("실제와 다를 수 있습니다");
  });
});
