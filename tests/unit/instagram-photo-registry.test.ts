import { describe, expect, it } from "vitest";
import { curatedInstagramPhoto, INSTAGRAM_PHOTO_FRAME_SOURCES } from "../../app/features/poi-media/instagram-photos";

describe("curated Instagram photo registry", () => {
  it("keeps the reviewed registry unique and embeddable", () => {
    const sources = INSTAGRAM_PHOTO_FRAME_SOURCES.trim().split(/\s+/u);
    expect(sources).toHaveLength(123);
    expect(sources.every((url) => /^https:\/\/www\.instagram\.com\/(?:p|reel)\/[A-Za-z0-9_-]+\/embed\/$/u.test(url))).toBe(true);
  });

  it("requires the exact reviewed place identity", () => {
    const place = {
      id: "0923c270-1e15-48ff-920c-7a96af63a4b0",
      name: "갈비연",
      address: "전남광주통합특별시 서구 상무누리로 30, 김대중컨벤션센터 2층 (치평동)",
    };
    expect(curatedInstagramPhoto(place, "true")).toEqual({
      postUrl: "https://www.instagram.com/p/DcaDiL8zbxd/",
      embedUrl: "https://www.instagram.com/p/DcaDiL8zbxd/embed/",
    });
    expect(curatedInstagramPhoto({ ...place, address: `${place.address} ` }, "true")).toBeNull();
    expect(curatedInstagramPhoto(place, "false")).toBeNull();
  });
});
