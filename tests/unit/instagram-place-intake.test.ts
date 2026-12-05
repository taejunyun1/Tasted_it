import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  buildBatches,
  convertInstagramRows,
  extractNeighborhood,
  loadPermitIndex,
  normalizeAddress,
} from "../../scripts/build-instagram-place-intake.mjs";
import { parsePlaceIntake } from "../../scripts/place-intake.mjs";

const HEADERS = [
  "개방자치단체코드", "관리번호", "인허가일자", "영업상태명", "폐업일자", "소재지면적", "소재지우편번호", "도로명우편번호",
  "사업장명", "업태구분명", "데이터갱신구분", "건물소유구분명", "공장사무직직원수", "공장생산직직원수", "공장판매직직원수",
  "급수시설구분명", "남성종사자수", "다중이용업소여부", "데이터갱신시점", "도로명주소", "등급구분명", "보증액", "본사직원수",
  "상세영업상태명", "상세영업상태코드", "시설총규모", "여성종사자수", "영업상태코드", "영업장주변구분명", "월세액", "위생업태명",
  "전통업소주된음식", "전통업소지정번호", "전화번호", "좌표정보(X)", "좌표정보(Y)", "지번주소", "홈페이지", "최종수정시점",
];
const CSV = [
  HEADERS.join(","),
  HEADERS.map(header => ({
    "개방자치단체코드": "5805000",
    "관리번호": "5805000-101-2025-00043",
    "인허가일자": "2025-04-10",
    "영업상태명": "영업/정상",
    "사업장명": "동녘",
    "업태구분명": "기타",
    "도로명주소": "전남광주통합특별시 동구 동명로25번길 9-1 1층 (동명동)",
    "상세영업상태명": "영업",
    "상세영업상태코드": "01",
    "영업상태코드": "01",
    "위생업태명": "기타",
    "좌표정보(X)": "145722.189749522",
    "좌표정보(Y)": "145095.384803475",
    "지번주소": "전남광주통합특별시 동구 동명동 200-193",
  })[header] ?? "").join(","),
].join("\n");

function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), "instagram-intake-"));
  writeFileSync(path.join(directory, "general_restaurants_6130000_ALL.csv"), CSV, "utf8");
  return loadPermitIndex(directory);
}

function source(rows: unknown[]) {
  return JSON.stringify({ format: "retaste-instagram-place-source-v1", rows });
}

describe("Instagram place intake conversion", () => {
  it("extracts bracketed and compact lot neighborhoods", () => {
    expect(extractNeighborhood("[용봉동] 전남광주 북구 용봉로 1")).toBe("용봉동");
    expect(extractNeighborhood("전남광주 동구 동명동200-193")).toBe("동명동");
  });

  it("normalizes merged Gwangju address prefixes consistently", () => {
    expect(normalizeAddress("[동명동] 전남광주 동구 동명동200-193", "동녘")).toBe("광주동구동명동200193");
    expect(normalizeAddress("전남광주통합특별시 동구 동명동 200-193", "동녘")).toBe("광주동구동명동200193");
  });

  it("uses a matched permit id and creates a valid dining candidate", () => {
    const converted = convertInstagramRows(source([
      {
        sourceAccount: "example",
        name: "동녘",
        category: "한식·전골",
        address: "전남광주 동구 동명동200-193",
        menu: "문어삼합, 전골",
        status: "인허가상 영업",
        sourceUrl: "https://example.invalid/post",
        permitIds: ["5805000-101-2025-00043"],
      },
    ]), fixture());
    expect(converted).toHaveLength(1);
    expect(converted[0].row.selection).toBe("CANDIDATE");
    expect(converted[0].row.neighborhood).toBe("동명동");
    expect(converted[0].row.latitude).toBeCloseTo(34.8, 0);
    expect(converted[0].row.categorySlug).toBe("stew");
    expect(converted[0].row.kind).toBe("DINING");
  });

  it("dedupes exact source rows and preserves source accounts in the note", () => {
    const row = {
      sourceAccount: "first",
      name: "동녘",
      category: "한식·전골",
      address: "전남광주 동구 동명동200-193",
      menu: "전골",
      status: "인허가상 영업",
      permitIds: ["5805000-101-2025-00043"],
    };
    const converted = convertInstagramRows(source([row, { ...row, sourceAccount: "second" }]), fixture());
    expect(converted).toHaveLength(1);
    expect(converted[0].row.note).toContain("first");
    expect(converted[0].row.note).toContain("second");
    expect(converted[0].row.note).toContain("통합 원본 2행");
  });

  it("keeps bars and unconfirmed business status in review instead of candidacy", () => {
    const converted = convertInstagramRows(source([
      {
        sourceAccount: "example",
        name: "동녘",
        category: "카페·와인바",
        address: "전남광주 동구 동명동200-193",
        menu: "맥주",
        status: "인허가상 영업",
        permitIds: ["5805000-101-2025-00043"],
      },
      {
        sourceAccount: "example",
        name: "동녘",
        category: "한식·전골",
        address: "전남광주 동구 동명동201-1",
        menu: "전골",
        status: "영업 여부 미확인",
      },
    ]), fixture());
    expect(converted[0].row.selection).toBe("REVIEW");
    expect(converted[0].row.reason).toBe("BAR_REVIEW_REQUIRED");
    expect(converted[1].row.selection).toBe("REVIEW");
    expect(converted[1].row.reason).toBe("BUSINESS_STATUS_UNCONFIRMED");
  });


  it("caps each batch at one hundred enrollment candidates", () => {
    const rows = Array.from({ length: 101 }, (_, index) => ({
      sourceAccount: "example",
      name: `동녘${index}`,
      category: "한식·전골",
      address: `전남광주 동구 동명동20${index}-193`,
      menu: "전골",
      status: "인허가상 영업",
      permitIds: ["5805000-101-2025-00043"],
    }));
    const batches = buildBatches(source(rows), fixture(), "test-intake");
    expect(batches[0].payload.rows.filter(row => row.selection === "CANDIDATE")).toHaveLength(100);
    expect(batches[1].payload.rows.filter(row => row.selection === "CANDIDATE")).toHaveLength(1);
  });

  it("splits batches at one thousand rows and each batch parses as intake v1", () => {
    const rows = Array.from({ length: 1001 }, (_, index) => ({
      sourceAccount: "example",
      name: `동녘${index}`,
      category: "한식·전골",
      address: `서울 종로구 종로${index + 1}길 1`,
      menu: "전골",
      status: "인허가상 영업",
    }));
    const batches = buildBatches(source(rows), fixture(), "test-intake");
    expect(batches).toHaveLength(2);
    expect(batches[0].payload.rows).toHaveLength(1000);
    expect(batches[1].payload.rows).toHaveLength(1);
    expect(batches[1].payload.rows[0].position).toBe(1);
    for (const batch of batches) expect(() => parsePlaceIntake(JSON.stringify(batch.payload), "test")).not.toThrow();
  });
});
