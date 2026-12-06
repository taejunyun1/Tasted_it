import { describe, expect, it } from "vitest";
import { CURATED_INSTAGRAM_POST_COUNT, curatedInstagramPhoto, INSTAGRAM_PHOTO_FRAME_SOURCES } from "../../app/features/poi-media/instagram-photos";

describe("curated Instagram photo registry", () => {
  it("keeps the reviewed registry unique and embeddable", () => {
    const sources = INSTAGRAM_PHOTO_FRAME_SOURCES.trim().split(/\s+/u);
    expect(CURATED_INSTAGRAM_POST_COUNT).toBe(1087);
    expect(sources).toEqual(["https://www.instagram.com/p/", "https://www.instagram.com/reel/"]);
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
  it("includes a reviewed residual CREATE intake place identity", () => {
    expect(curatedInstagramPhoto({
      id: "place-intake-cd016e47335f56bd9c985827",
      name: "월하리",
      address: "전남광주통합특별시 북구 설죽로471번길 8, 1층 (삼각동)",
    }, "true")).toEqual({
      postUrl: "https://www.instagram.com/p/DbsiPrrICVI/",
      embedUrl: "https://www.instagram.com/p/DbsiPrrICVI/embed/",
    });
  });
  it("includes a reviewed CREATE intake place identity", () => {
    expect(curatedInstagramPhoto({
      id: "place-intake-1c0da662a0dd398d4f837e34",
      name: "보광옥",
      address: "전남광주통합특별시 동구 충장로46번길 16 (충장로5가,69-2)",
    }, "true")).toEqual({
      postUrl: "https://www.instagram.com/p/DaEdFWbSFCM/",
      embedUrl: "https://www.instagram.com/p/DaEdFWbSFCM/embed/",
    });
  });
});
