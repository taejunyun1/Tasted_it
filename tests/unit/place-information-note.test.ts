import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const component = readFileSync("app/components/places/PlaceInformation.tsx", "utf8");

describe("place information unlisted-weekday note", () => {
  it("warns about unlisted weekdays when observed hours cover fewer than seven days", () => {
    expect(component).toContain("observed && observed.days.length < 7");
    expect(component).toContain("표시되지 않은 요일의 영업시간은 미확인입니다");
  });

  it("keeps the warning for administrator-confirmed partial rows as before", () => {
    expect(component).toContain("hours.length > 0");
  });
});
