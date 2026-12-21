#!/usr/bin/env node
/**
 * 업체 카드 이미지 음식 주체 중앙정렬 데이터 생성기 (오프라인 큐레이션 도구)
 *
 * 흐름:
 *   1. app/features/poi-media/photo-original-sources.ts에서 큐레이션된 imageUrl 전수 추출
 *   2. 각 이미지를 내려받아(.cache) macOS Vision 분석기(swift)로 음식 주체 초점 분석
 *   3. 음식 사진 + 자신 있는 객체 상자 조합일 때 object-position 값을 계산
 *   4. app/features/poi-media/visual-image-focal-points.ts 데이터 모듈로 기록
 *
 * 실행: node scripts/visual-focal-points/generate.mjs
 * 요구: macOS + swiftc. CI·런타임에서 실행되지 않는다(생성물만 커밋).
 */
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const scriptDir = fileURLToPath(new URL(".", import.meta.url));
const repository = fileURLToPath(new URL("../../", import.meta.url));
const registryPath = `${repository}app/features/poi-media/photo-original-sources.ts`;
const outputPath = `${repository}app/features/poi-media/visual-image-focal-points.ts`;
const cacheDir = `${scriptDir}.cache`;
const analyzerBinary = `${cacheDir}/analyze-image`;

// 카드 기준 함체(reference container) — 디스커버리 레일의 대표 종횡비 1.8:1.
// 함체 종횡비는 레일·뷰포트마다 조금씩 다르므로 방향성 중심의 근사값이다.
const REFERENCE_CONTAINER = { width: 360, height: 200 };

// 음식 판별 규칙 — 보수적으로: 음식 라벨이 강하거나, 약한 음식 + 강한 식기 조합.
const FOOD_LABEL_THRESHOLD = 0.3;
const COMBO_FOOD_THRESHOLD = 0.15;
const COMBO_TABLEWARE_THRESHOLD = 0.4;
// 객체 신뢰·퇴화 상자(이미지 전체) 배제 기준 — 검증 몽타주에서 확정한 값.
const OBJECT_CONFIDENCE_THRESHOLD = 0.5;
const DEGENERATE_BOX_THRESHOLD = 0.9;
// 이보다 작은 이동은 시각적으로 무의미하므로 기록하지 않는다.
const MEANINGFUL_SHIFT_PERCENT = 4;

function extractImageUrls() {
  // 카드는 대표 imageUrl만 소비한다. extraImageUrls(상세 페이지)는 채택 시점에 재생성해 포함한다.
  const source = readFileSync(registryPath, "utf8");
  const urls = new Set();
  for (const match of source.matchAll(/imageUrl:\s*"([^"]+)"/g)) urls.add(match[1]);
  return [...urls];
}

function cacheKey(url) {
  return createHash("sha256").update(url).digest("hex").slice(0, 24);
}

async function downloadImage(url, targetPath) {
  if (existsSync(targetPath)) return true;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.byteLength < 1000) continue;
      writeFileSync(targetPath, bytes);
      return true;
    } catch {
      // 다음 시도로
    }
  }
  return false;
}

function objectPosition(focalX, focalY, imageWidth, imageHeight) {
  const { width: cw, height: ch } = REFERENCE_CONTAINER;
  const scale = Math.max(cw / imageWidth, ch / imageHeight);
  const scaledW = imageWidth * scale;
  const scaledH = imageHeight * scale;
  const axis = (f, scaled, container) => {
    if (scaled <= container + 1e-9) return 50;
    return Math.max(0, Math.min(100, ((f * scaled - container / 2) / (scaled - container)) * 100));
  };
  return { opx: axis(focalX, scaledW, cw), opy: axis(focalY, scaledH, ch) };
}

function isFoodEvidence(analysis) {
  const food = analysis.foodConf ?? 0;
  const tableware = analysis.tablewareConf ?? 0;
  return food >= FOOD_LABEL_THRESHOLD || (food >= COMBO_FOOD_THRESHOLD && tableware >= COMBO_TABLEWARE_THRESHOLD);
}

function pickFocal(analysis) {
  const c = analysis.c;
  if (!c) return null;
  if (c.conf < OBJECT_CONFIDENCE_THRESHOLD) return null;
  if (c.boxW > DEGENERATE_BOX_THRESHOLD && c.boxH > DEGENERATE_BOX_THRESHOLD) return null;
  return { x: c.x, y: c.y };
}

async function mapPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function lane() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, lane));
  return results;
}

async function main() {
  mkdirSync(cacheDir, { recursive: true });
  if (!existsSync(analyzerBinary)) {
    console.log("compiling analyze-image.swift ...");
    execFileSync("swiftc", ["-O", `${scriptDir}analyze-image.swift`, "-o", analyzerBinary], { stdio: "inherit" });
  }

  const urls = extractImageUrls();
  console.log(`registry image urls: ${urls.length}`);

  const outcomes = await mapPool(urls, 6, async (url) => {
    const imagePath = `${cacheDir}/${cacheKey(url)}.img`;
    if (!(await downloadImage(url, imagePath))) return { url, status: "download-failed" };
    try {
      const { stdout } = await execFileAsync(analyzerBinary, [imagePath], { timeout: 20_000 });
      return { url, status: "analyzed", analysis: JSON.parse(stdout.trim()) };
    } catch {
      return { url, status: "analyze-failed" };
    }
  });

  const entries = {};
  const tally = { analyzed: 0, food: 0, emitted: 0, downloadFailed: 0, analyzeFailed: 0, nonFoodOrDegenerate: 0 };
  for (const outcome of outcomes) {
    if (outcome.status === "download-failed") { tally.downloadFailed += 1; continue; }
    if (outcome.status === "analyze-failed") { tally.analyzeFailed += 1; continue; }
    tally.analyzed += 1;
    const analysis = outcome.analysis;
    if (!isFoodEvidence(analysis)) { tally.nonFoodOrDegenerate += 1; continue; }
    tally.food += 1;
    const focal = pickFocal(analysis);
    if (!focal) { tally.nonFoodOrDegenerate += 1; continue; }
    const { opx, opy } = objectPosition(focal.x, focal.y, analysis.iw, analysis.ih);
    if (Math.abs(opx - 50) < MEANINGFUL_SHIFT_PERCENT && Math.abs(opy - 50) < MEANINGFUL_SHIFT_PERCENT) continue;
    entries[outcome.url] = `${Math.round(opx)}% ${Math.round(opy)}%`;
    tally.emitted += 1;
  }

  const lines = [
    "// GENERATED FILE — scripts/visual-focal-points/generate.mjs 산출물. 직접 편집하지 않는다.",
    "// 업체 카드 이미지의 음식 주체 중앙정렬 object-position 맵 (키: 이미지 URL, 값: object-position).",
    "// macOS Vision 음식 분류 + 객체성 살리언시로 산출. 재생성: node scripts/visual-focal-points/generate.mjs",
    `// 생성 시각: ${new Date().toISOString()} · 입력 ${urls.length} URL · 분석 ${tally.analyzed} · 음식 ${tally.food} · 기록 ${tally.emitted}`,
    "export const VISUAL_IMAGE_OBJECT_POSITIONS: Readonly<Record<string, string>> = {",
  ];
  for (const url of Object.keys(entries).sort()) {
    lines.push(`  ${JSON.stringify(url)}: ${JSON.stringify(entries[url])},`);
  }
  lines.push("};", "");
  writeFileSync(outputPath, lines.join("\n"));

  console.log(JSON.stringify(tally));
  console.log(`wrote ${outputPath} with ${tally.emitted} entries`);
}

await main();
