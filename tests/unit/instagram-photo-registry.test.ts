import { describe, expect, it } from "vitest";
import { CURATED_INSTAGRAM_POST_COUNT, curatedInstagramPhoto, INSTAGRAM_PHOTO_FRAME_SOURCES } from "../../app/features/poi-media/instagram-photos";

describe("curated Instagram photo registry", () => {
  it("keeps the reviewed registry unique and embeddable", () => {
    const sources = INSTAGRAM_PHOTO_FRAME_SOURCES.trim().split(/\s+/u);
    expect(CURATED_INSTAGRAM_POST_COUNT).toBe(1134);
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
  it("includes reviewed non-duplicate residual CREATE identities", () => {
    expect(curatedInstagramPhoto({
      id: "place-intake-8fd722695da3877c76eb6a8b",
      name: "화이트셔츠 커피",
      address: "전남광주통합특별시 서구 월드컵4강로182번길 21, 지하1층 (내방동)",
    }, "true")).toEqual({
      postUrl: "https://www.instagram.com/p/DAQjb2JhzDt/",
      embedUrl: "https://www.instagram.com/p/DAQjb2JhzDt/embed/",
    });
    expect(curatedInstagramPhoto({
      id: "place-intake-ac85a3896f18fbff5af483f5",
      name: "요켈",
      address: "전남광주통합특별시 동구 동명로67번길 31, 1층 (산수동)",
    }, "true")).toEqual({
      postUrl: "https://www.instagram.com/p/DLB4SiJyt1F/",
      embedUrl: "https://www.instagram.com/p/DLB4SiJyt1F/embed/",
    });
  });
  it("includes reviewed final activation CREATE and LINK identities", () => {
    expect(curatedInstagramPhoto({
      id: "place-intake-68ad81061e7b74fbc4034f86",
      name: "쿠키즈",
      address: "전남광주통합특별시 동구 장동로 42, 1층 (동명동)",
    }, "true")).toEqual({
      postUrl: "https://www.instagram.com/p/DPX5je1kkjg/",
      embedUrl: "https://www.instagram.com/p/DPX5je1kkjg/embed/",
    });
    expect(curatedInstagramPhoto({
      id: "d12d52fa-a2fb-4849-8e0c-bae5fc975db1",
      name: "스시바다운암점",
      address: "전남광주통합특별시 북구 북문대로 183, 1층 (운암동)",
    }, "true")).toEqual({
      postUrl: "https://www.instagram.com/p/DSW51ffkZ48/",
      embedUrl: "https://www.instagram.com/p/DSW51ffkZ48/embed/",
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
