#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import proj4 from "proj4";
import { parse as parseCsv } from "csv-parse/sync";
import { z } from "zod";

const INPUT_FORMAT = "retaste-instagram-place-source-v1";
const OUTPUT_FORMAT = "retaste-place-intake-v1";
const MAX_ROWS_PER_BATCH = 1000;
const MAX_CANDIDATES_PER_BATCH = 100;
const EPSG5174 = "+proj=tmerc +lat_0=38 +lon_0=127.0028902777778 +k=1 +x_0=200000 +y_0=500000 +ellps=bessel +towgs84=-146.43,507.89,681.46 +units=m +no_defs";
const GWANGJU_DISTRICTS = new Set(["동구", "서구", "남구", "북구", "광산구"]);

const sourceRowSchema = z.strictObject({
  sourceAccount: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(160),
  branch: z.string().trim().max(120).nullish(),
  category: z.string().trim().max(160).nullish(),
  address: z.string().trim().max(300).nullish(),
  menu: z.string().trim().max(1200).nullish(),
  postDate: z.string().trim().max(40).nullish(),
  status: z.string().trim().max(120).nullish(),
  sourceUrl: z.string().trim().max(300).nullish(),
  permitIds: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
});
const sourceSchema = z.strictObject({
  format: z.literal(INPUT_FORMAT),
  rows: z.array(sourceRowSchema).min(1).max(20000),
});

function compact(value) {
  return (value ?? "").normalize("NFKC").trim();
}

export function normalizeName(value) {
  return compact(value).toLowerCase().replace(/[\s·.,()\-_&+]/gu, "");
}

export function normalizeAddress(value, placeName = "") {
  let address = compact(value).toLowerCase();
  address = address.replace(/^\[[^\]]+\]\s*/u, "");
  address = address.replaceAll("전남광주통합특별시", "광주").replaceAll("전남광주", "광주").replaceAll("광주광역시", "광주");
  address = address.replaceAll("전라남도", "전남").replaceAll("전라북도", "전북").replaceAll("전북특별자치도", "전북");
  address = address.replace(/\([^()]*\)/gu, " ");
  address = address.replace(/[\s·.,()\-_&+]/gu, "");
  const suffix = normalizeName(placeName);
  if (suffix && address.endsWith(suffix)) address = address.slice(0, -suffix.length);
  return address;
}

function withoutUnit(addressKey) {
  return addressKey
    .replace(/지하?\d+층/gu, "")
    .replace(/\d+층/gu, "")
    .replace(/\d+호/gu, "")
    .replace(/상가동/gu, "");
}

function addressKeys(address, placeName) {
  const full = normalizeAddress(address, placeName);
  const simple = withoutUnit(full);
  return [...new Set([full, simple].filter(Boolean))];
}

export function extractNeighborhood(address) {
  const original = compact(address);
  const bracket = original.match(/^\[([^\]]+)\]/u)?.[1]?.trim();
  if (bracket && /(?:동|읍|면|리)$/u.test(bracket)) return bracket;
  const cleaned = original.replace(/^\[[^\]]+\]\s*/u, "");
  const parenthesized = [...cleaned.matchAll(/\(([^)]*)\)/gu)]
    .flatMap(match => match[1].split(/[·,\s]+/u))
    .find(token => /(?:동|읍|면|리|가)$/u.test(token));
  if (parenthesized) return parenthesized;
  const embedded = [...cleaned.matchAll(/([가-힣]{2,}(?:동|읍|면|리))(?=\s*\d|\s|$)/gu)].map(match => match[1]);
  return embedded.find(token => token.endsWith("리")) ?? embedded.at(-1) ?? null;
}

function regionFromAddress(address) {
  const [prefix, district] = compact(address).replace(/^\[[^\]]+\]\s*/u, "").split(/\s+/u);
  if (!prefix) return "UNKNOWN";
  if (["전남광주", "전남광주통합특별시"].includes(prefix)) {
    if (GWANGJU_DISTRICTS.has(district)) return "GWANGJU";
    return /^[가-힣]+(?:시|군)$/u.test(district ?? "") ? "JEONNAM" : "UNKNOWN";
  }
  if (prefix === "광주광역시" || prefix === "광주" && GWANGJU_DISTRICTS.has(district)) return "GWANGJU";
  if (["전라남도", "전남"].includes(prefix)) return "JEONNAM";
  if (["전북특별자치도", "전라북도", "전북"].includes(prefix)) return "JEONBUK";
  return /^(?:서울|경기|부산|대구|인천|대전|울산|세종|충(?:청)?[남북]|경(?:상)?[남북]|강원|제주)/u.test(prefix) ? "OUTSIDE" : "UNKNOWN";
}

const CATEGORY_RULES = [
  [/해장국|순대국|돼지국밥|국밥|설렁탕|곰탕/u, "gukbap-detail", "DINING"],
  [/육개장|찌개|전골|감자탕|곱창/u, "stew", "DINING"],
  [/삼겹|갈비|떡갈비|불고기|고기|구이|정육|식육/u, "grill", "DINING"],
  [/족발|보쌈/u, "jokbal-bossam", "DINING"],
  [/한정식/u, "hanjeongsik", "DINING"],
  [/연어|장어|크랩|대게|전복|굴|꼬막|조개|가리비|낙지|쭈꾸미|주꾸미|문어|오징어|생선|회|해산물|수산|사시미/u, "seafood-dish", "DINING"],
  [/스시|초밥/u, "sushi-sashimi", "DINING"],
  [/라멘|멘야/u, "ramen-detail", "DINING"],
  [/우동|소바/u, "udon-soba", "DINING"],
  [/돈가스|돈까스/u, "donkatsu-detail", "DINING"],
  [/이자카야/u, "izakaya", "BAR"],
  [/짜장|짬뽕/u, "jjajang-jjamppong", "DINING"],
  [/마라|훠궈/u, "mala-hotpot", "DINING"],
  [/양꼬치/u, "lamb-skewer", "DINING"],
  [/중식|중국요리|중화요리/u, "chinese-dish", "DINING"],
  [/파스타/u, "pasta", "DINING"],
  [/스테이크/u, "steak", "DINING"],
  [/피자/u, "pizza", "DINING"],
  [/햄버거|버거/u, "burger", "DINING"],
  [/브런치/u, "brunch", "DINING"],
  [/양식/u, "western-general", "DINING"],
  [/일식/u, "japanese-general", "DINING"],
  [/떡볶이|튀김|순대/u, "tteokbokki", "DINING"],
  [/김밥/u, "gimbap", "DINING"],
  [/만두/u, "dumpling", "DINING"],
  [/치킨|통닭|닭강정/u, "chicken", "DINING"],
  [/쌀국수|베트남|사이공/u, "vietnamese", "DINING"],
  [/태국|타이음식/u, "thai", "DINING"],
  [/인도|인디아|커리/u, "indian", "DINING"],
  [/멕시칸|타코/u, "mexican", "DINING"],
  [/베이커리|제과|제빵|빵집|케이크|도넛|도너츠|쿠키|과자/u, "bakery-detail", "CAFE"],
  [/아이스크림|빙수|젤라또/u, "ice-dessert", "CAFE"],
  [/디저트/u, "dessert", "CAFE"],
  [/카페|커피|다방/u, "cafe", "CAFE"],
  [/와인/u, "wine-bar", "BAR"],
  [/칵테일/u, "cocktail-bar", "BAR"],
  [/포차|포장마차|소주방/u, "pocha", "BAR"],
  [/호프|펍|맥주|주점|술집/u, "pub", "BAR"],
  [/샐러드/u, "salad", "DINING"],
  [/비건|채식/u, "vegan", "DINING"],
  [/한식|백반|가정식|식당|음식점|밥집|국수|칼국수|면요리|분식/u, "korean-general", "DINING"],
];

function classify(row) {
  const text = `${row.category ?? ""} ${row.name} ${row.branch ?? ""} ${row.menu ?? ""}`.normalize("NFKC");
  const barRule = CATEGORY_RULES.find(([pattern, , kind]) => kind === "BAR" && pattern.test(text));
  if (barRule) return { categorySlug: barRule[1], kind: "BAR" };
  for (const [pattern, slug, kind] of CATEGORY_RULES) {
    if (kind !== "BAR" && pattern.test(text)) return { categorySlug: slug, kind };
  }
  return { categorySlug: null, kind: "UNKNOWN" };
}

function decodeCsv(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("euc-kr").decode(buffer);
  }
}

function numberOrNull(value) {
  const number = Number(String(value ?? "").trim());
  return Number.isFinite(number) ? number : null;
}

function sourceCoordinatesToWgs84(x, y) {
  if (x == null || y == null) return { latitude: null, longitude: null };
  const [longitude, latitude] = proj4(EPSG5174, "EPSG:4326", [x, y]);
  if (latitude < 33 || latitude > 39 || longitude < 124 || longitude > 132) return { latitude: null, longitude: null };
  return { latitude, longitude };
}

function permitRecord(sourceFile, row) {
  const x = numberOrNull(row["좌표정보(X)"]);
  const y = numberOrNull(row["좌표정보(Y)"]);
  const { latitude, longitude } = sourceCoordinatesToWgs84(x, y);
  return {
    id: compact(row["관리번호"]),
    sourceFile,
    name: compact(row["사업장명"]),
    subtype: compact(row["업태구분명"] || row["위생업태명"]),
    status: compact(row["영업상태명"]),
    detailStatus: compact(row["상세영업상태명"]),
    roadAddress: compact(row["도로명주소"]),
    lotAddress: compact(row["지번주소"]),
    latitude,
    longitude,
  };
}

export function loadPermitIndex(directory) {
  const byId = new Map();
  const byNameAddress = new Map();
  const files = readdirSync(directory).filter(name => name.endsWith(".csv")).sort();
  for (const file of files) {
    const text = decodeCsv(readFileSync(path.join(directory, file)));
    const rows = parseCsv(text, { columns: true, skip_empty_lines: true, relax_column_count: true, trim: true });
    for (const raw of rows) {
      const permit = permitRecord(file, raw);
      if (!permit.id || !permit.name) continue;
      byId.set(permit.id, permit);
      for (const address of [permit.roadAddress, permit.lotAddress]) {
        for (const key of addressKeys(address, permit.name)) {
          const indexKey = `${normalizeName(permit.name)}|${key}`;
          if (!byNameAddress.has(indexKey)) byNameAddress.set(indexKey, []);
          const list = byNameAddress.get(indexKey);
          if (!list.some(item => item.id === permit.id)) list.push(permit);
        }
      }
    }
  }
  return { byId, byNameAddress, files, count: byId.size };
}

function uniquePermits(permits) {
  return [...new Map(permits.filter(Boolean).map(permit => [permit.id, permit])).values()];
}

function findPermit(row, index) {
  const direct = uniquePermits((row.permitIds ?? []).map(id => index.byId.get(id)));
  if (direct.length) {
    const exact = direct.find(permit => normalizeName(permit.name) === normalizeName(row.name));
    const open = direct.find(permit => /영업|정상/u.test(`${permit.status} ${permit.detailStatus}`));
    const permit = exact ?? open ?? direct[0];
    const coordinateKeys = new Set(direct.filter(item => item.latitude != null).map(item => `${item.latitude.toFixed(5)},${item.longitude.toFixed(5)}`));
    return { permit, matchType: "permit-id", conflict: coordinateKeys.size > 1 && !exact };
  }
  const matches = [];
  for (const key of addressKeys(row.address, row.name)) {
    matches.push(...(index.byNameAddress.get(`${normalizeName(row.name)}|${key}`) ?? []));
  }
  const unique = uniquePermits(matches);
  if (!unique.length) return { permit: null, matchType: "none", conflict: false };
  const open = unique.find(permit => /영업|정상/u.test(`${permit.status} ${permit.detailStatus}`));
  return { permit: open ?? unique[0], matchType: "name-address", conflict: unique.length > 1 };
}

function isOpenStatus(status) {
  return compact(status) === "인허가상 영업";
}

function dedupeSourceRows(rows) {
  const groups = new Map();
  rows.forEach((row, index) => {
    const key = `${normalizeName(row.name)}|${normalizeName(row.branch ?? "")}|${normalizeAddress(row.address, row.name) || `row-${index}`}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  return [...groups.values()].map(group => {
    const best = [...group].sort((left, right) => {
      const open = Number(isOpenStatus(right.status)) - Number(isOpenStatus(left.status));
      if (open) return open;
      const permit = Number((right.permitIds ?? []).length > 0) - Number((left.permitIds ?? []).length > 0);
      if (permit) return permit;
      const date = compact(right.postDate).localeCompare(compact(left.postDate));
      if (date) return date;
      return compact(right.menu).length - compact(left.menu).length;
    })[0];
    return {
      ...best,
      sourceAccounts: [...new Set(group.map(row => row.sourceAccount))].sort(),
      sourceRowCount: group.length,
      permitIds: [...new Set(group.flatMap(row => row.permitIds ?? []))],
    };
  });
}

export function convertInstagramRows(inputText, permitIndex) {
  const input = sourceSchema.parse(JSON.parse(inputText));
  const rows = dedupeSourceRows(input.rows).map((row, index) => {
    const category = classify(row);
    const found = findPermit(row, permitIndex);
    const canonicalAddress = found.permit?.roadAddress || found.permit?.lotAddress || row.address;
    const region = regionFromAddress(canonicalAddress);
    const neighborhood = extractNeighborhood(row.address)
      ?? extractNeighborhood(found.permit?.lotAddress)
      ?? extractNeighborhood(found.permit?.roadAddress);
    const open = isOpenStatus(row.status);
    let selection = "CANDIDATE";
    let reason = null;
    if (region === "OUTSIDE") {
      selection = "HIDDEN";
      reason = "OUTSIDE_JEOLLA";
    } else if (category.kind === "UNKNOWN") {
      selection = "HIDDEN";
      reason = "NON_DINING";
    } else if (category.kind === "BAR" || region === "UNKNOWN") {
      selection = "REVIEW";
      reason = category.kind === "BAR" ? "BAR_REVIEW_REQUIRED" : "REGION_REVIEW_REQUIRED";
    } else if (!open) {
      selection = "REVIEW";
      reason = "BUSINESS_STATUS_UNCONFIRMED";
    } else if (!found.permit || found.conflict || found.permit.latitude == null || !neighborhood || !category.categorySlug) {
      selection = "REVIEW";
      reason = "LOCATION_OR_CATEGORY_UNCONFIRMED";
    }
    const noteParts = [
      `Instagram 출처: ${row.sourceAccounts.join(",")}`,
      row.sourceRowCount > 1 ? `통합 원본 ${row.sourceRowCount}행` : null,
      found.permit ? `인허가 ${found.permit.id}` : null,
      row.sourceUrl ? `원문 ${row.sourceUrl}` : null,
    ].filter(Boolean);
    return {
      sourcePosition: index + 1,
      row: {
        position: 0,
        name: row.name,
        address: canonicalAddress || null,
        neighborhood,
        latitude: found.permit?.latitude ?? null,
        longitude: found.permit?.longitude ?? null,
        categoryLabel: row.category || null,
        categorySlug: category.categorySlug,
        kind: category.kind,
        source: "USER_SUPPLIED",
        selection,
        reason,
        note: noteParts.join(" / ").slice(0, 500) || null,
        photo: "NOT_SUPPLIED",
      },
      matchType: found.matchType,
      permitId: found.permit?.id ?? null,
      sourceAccounts: row.sourceAccounts,
      sourceRowCount: row.sourceRowCount,
    };
  });
  return rows;
}

export function buildBatches(inputText, permitIndex, labelPrefix) {
  const converted = convertInstagramRows(inputText, permitIndex);
  const batches = [];
  let pending = [];
  const finish = () => {
    if (!pending.length) return;
    const label = `${labelPrefix}-part-${String(batches.length + 1).padStart(2, "0")}`;
    const payload = {
      format: OUTPUT_FORMAT,
      label,
      rows: pending.map((entry, index) => ({ ...entry.row, position: index + 1 })),
    };
    batches.push({ label, payload, entries: pending });
    pending = [];
  };
  const serializedLength = entries => Buffer.byteLength(JSON.stringify({
    format: OUTPUT_FORMAT,
    label: `${labelPrefix}-part-00`,
    rows: entries.map((entry, index) => ({ ...entry.row, position: index + 1 })),
  }));
  for (const entry of converted) {
    const candidate = [...pending, entry];
    const candidateCount = candidate.filter(item => item.row.selection === "CANDIDATE").length;
    if (pending.length === MAX_ROWS_PER_BATCH || candidateCount > MAX_CANDIDATES_PER_BATCH || serializedLength(candidate) > 1_450_000) {
      finish();
      pending = [entry];
    } else {
      pending = candidate;
    }
  }
  finish();
  return batches;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function writeBatches(batches, outputDirectory) {
  mkdirSync(outputDirectory, { recursive: true });
  const labelPrefix = batches[0]?.label.replace(/-part-\d+$/u, "");
  if (labelPrefix) {
    for (const stale of readdirSync(outputDirectory).filter(name => name.startsWith(`${labelPrefix}-part-`) && name.endsWith(".json"))) {
      unlinkSync(path.join(outputDirectory, stale));
    }
  }
  const files = [];
  for (const batch of batches) {
    const text = `${JSON.stringify(batch.payload)}\n`;
    const file = path.join(outputDirectory, `${batch.label}.json`);
    writeFileSync(file, text);
    files.push({
      label: batch.label,
      file,
      sha256: sha256(text),
      rows: batch.payload.rows.length,
      bytes: Buffer.byteLength(text),
    });
  }
  const manifest = {
    format: "retaste-instagram-place-intake-build-v1",
    generatedAt: new Date().toISOString(),
    batches: files,
    counts: {
      batches: batches.length,
      rows: batches.reduce((total, batch) => total + batch.payload.rows.length, 0),
      candidate: batches.reduce((total, batch) => total + batch.payload.rows.filter(row => row.selection === "CANDIDATE").length, 0),
      review: batches.reduce((total, batch) => total + batch.payload.rows.filter(row => row.selection === "REVIEW").length, 0),
      hidden: batches.reduce((total, batch) => total + batch.payload.rows.filter(row => row.selection === "HIDDEN").length, 0),
    },
  };
  const manifestFile = path.join(outputDirectory, "manifest.json");
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  return { manifest, manifestFile };
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    args[argv[index].replace(/^--/u, "")] = argv[index + 1];
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  for (const key of ["input", "permit-dir", "output-dir", "label-prefix"]) {
    if (!args[key]) throw Error(`missing --${key}`);
  }
  const permitIndex = loadPermitIndex(args["permit-dir"]);
  const inputText = readFileSync(args.input, "utf8");
  const batches = buildBatches(inputText, permitIndex, args["label-prefix"]);
  const result = writeBatches(batches, args["output-dir"]);
  console.log(JSON.stringify({ ...result.manifest, permitRows: permitIndex.count, permitFiles: permitIndex.files }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
