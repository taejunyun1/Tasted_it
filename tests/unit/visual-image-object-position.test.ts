import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { PlaceCard } from "../../app/components/places/PlaceCard";
import { MapPlaceDetail } from "../../app/components/map/MapPlaceDetail";
import { VISUAL_IMAGE_OBJECT_POSITIONS } from "../../app/features/poi-media/visual-image-focal-points";
import type { DiscoveryPlace } from "../../app/features/places/place-discovery";

const server = readFileSync("app/features/places/place.server.ts", "utf8");

function cardPlace(overrides: Partial<DiscoveryPlace>): DiscoveryPlace {
  return {
    id: "place-1",
    slug: "place-1",
    name: "테스트식당",
    address: "광주 동구 테스트로 1",
    neighborhood: "동명동",
    latitude: 35.1,
    longitude: 126.9,
    heroImageUrl: null,
    visualImageUrl: null,
    positive: 0,
    negative: 0,
    primaryCategory: { slug: "korean", name: "한식", emoji: "🍚" },
    ...overrides,
  } as DiscoveryPlace;
}

function renderCard(place: DiscoveryPlace) {
  return renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(PlaceCard, { place })),
  );
}

describe("visual image object-position data module", () => {
  it("stores only valid object-position percentages", () => {
    const entries = Object.entries(VISUAL_IMAGE_OBJECT_POSITIONS);
    expect(entries.length).toBeGreaterThan(100);
    for (const [url, position] of entries) {
      expect(url.startsWith("https://")).toBe(true);
      const match = /^(\d{1,3})% (\d{1,3})%$/.exec(position);
      expect(match, `invalid object-position for ${url}`).not.toBeNull();
      expect(Number(match![1])).toBeLessThanOrEqual(100);
      expect(Number(match![2])).toBeLessThanOrEqual(100);
    }
  });

  it("is a generated artifact with regeneration instructions", () => {
    const generated = readFileSync("app/features/poi-media/visual-image-focal-points.ts", "utf8");
    expect(generated).toContain("GENERATED FILE");
    expect(generated).toMatch(/scripts\/visual-focal-points\/generate(-wai)?\.mjs/);
  });
});

describe("place card food-subject centering", () => {
  it("applies object-position inline style when the place carries one", () => {
    const markup = renderCard(cardPlace({
      visualImageUrl: "https://example.com/food.jpg",
      imageObjectPosition: "50% 24%",
    }));
    expect(markup).toContain("object-position:50% 24%");
  });

  it("omits the style attribute when no focal data exists", () => {
    const markup = renderCard(cardPlace({
      visualImageUrl: "https://example.com/food.jpg",
      imageObjectPosition: null,
    }));
    expect(markup).not.toContain("object-position");
  });

  it("resolves the position from the final displayed image after temp-catalog overrides", () => {
    expect(server).toContain("VISUAL_IMAGE_OBJECT_POSITIONS");
    expect(server).toContain("const cardImageUrl = row.heroImageUrl ?? row.visualImageUrl ?? null;");
  });
});

describe("detail surface food-subject centering", () => {
  const detailSources = {
    route: readFileSync("app/routes/place-detail.tsx", "utf8"),
    sheet: readFileSync("app/components/places/PlaceDetailSheet.tsx", "utf8"),
    css: readFileSync("app/app.css", "utf8"),
  };

  it("wires imageObjectPosition into the detail hero image", () => {
    expect(detailSources.route).toContain("objectPosition: place.imageObjectPosition");
  });

  it("wires imageObjectPosition into the mobile sheet hero image", () => {
    expect(detailSources.sheet).toContain("objectPosition: data.place.imageObjectPosition");
  });

  it("positions hero images absolutely so object-fit crops within the container", () => {
    expect(detailSources.css).toContain(".detail-hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}");
    expect(detailSources.css).toContain(".place-detail-sheet__hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}");
  });

  it("applies object-position in the map quick-detail thumbnail", () => {
    const markup = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(MapPlaceDetail, {
        place: {
          ...cardPlace({ visualImageUrl: "https://example.com/food.jpg" }),
          heroImageUrl: "https://example.com/food.jpg",
          imageObjectPosition: "50% 24%",
          positive: 3,
          negative: 0,
        } as never,
        onBack: () => {},
        onOpenDetail: () => {},
      })),
    );
    expect(markup).toContain("object-position:50% 24%");
  });
});
