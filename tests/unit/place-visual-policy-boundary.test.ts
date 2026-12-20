import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const policyPath = "app/features/poi-media/place-visual-policy.ts";
const component = readFileSync("app/components/places/PlacePhotoOriginalLink.tsx", "utf8");

describe("place visual policy client boundary", () => {
  it("keeps the embed toggle independent of the reviewed source registry", () => {
    expect(existsSync(policyPath)).toBe(true);
    expect(component).toContain("../../features/poi-media/place-visual-policy");
    expect(component).not.toContain("photo-original-sources");
  });

  it("contains only the small shared frame policy and types, not reviewed source data", () => {
    expect(existsSync(policyPath)).toBe(true);
    const source = readFileSync(policyPath, "utf8");
    expect(source).toContain("export function allowsPlaceVisualFrames");
    expect(source).not.toContain("REVIEWED_SOURCES");
    expect(source).not.toContain("youtube-nocookie.com/embed/");
    expect(source.length).toBeLessThan(2000);
  });
});
