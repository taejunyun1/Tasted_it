#!/usr/bin/env node
/**
 * Workers AI 업체 이미지 음식 주체 중앙정렬 데이터 생성기 (오프라인 큐레이션 도구)
 *
 * 파이프라인 (이미지당):
 *   1. llama-3.2-11b-vision-instruct 게이트 — FOOD/NOT_FOOD 이진 판별
 *      (점포·간판·메뉴판 사진에서 탐지기가 내는 허위 상자를 원천 차단)
 *   2. detr-resnet-50 객체 탐지 — COCO 라벨+점수+픽셀 상자
 *   3. 음식 계열 상자들의 점수×면적 가중 중심을 초점으로 산출
 *   4. generate.mjs와 동일한 cover 크롭 수학으로 object-position 계산
 *
 * 실행:
 *   1) 프록시 기동: cd scripts/visual-focal-points/wai-proxy && npx wrangler dev --config wrangler.toml --port 8801 --ip 127.0.0.1
 *   2) 생성: node scripts/visual-focal-points/generate.mjs --engine=wai
 *      직접 실행: node scripts/visual-focal-points/generate-wai.mjs [--sample=N] [--urls=a,b] [--report=path]
 *
 * 거버넌스(docs/decisions/2026-08-10-tech-stack-governance.md §5.2 조건부):
 *   - 코어 경로 의존 없음: 생성물은 정적 TS 맵. 런타임은 AI를 호출하지 않는다
 *   - 프록시는 로컬 dev 전용 스크래치 워커. 프로덕션 wrangler.jsonc에 ai 바인딩을 추가하지 않는다
 *   - 비용 상한: --max-cost-usd 초과 시 중단. 킬 스위치: 생성물 되돌리기로 즉시 롤백
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const scriptDir = fileURLToPath(new URL(".", import.meta.url));
const repository = fileURLToPath(new URL("../../", import.meta.url));
const registryPath = `${repository}app/features/poi-media/photo-original-sources.ts`;
const outputPath = `${repository}app/features/poi-media/visual-image-focal-points.ts`;
const cacheDir = `${scriptDir}.cache`;

const PROXY_URL = process.env.WAI_PROXY_URL ?? "http://127.0.0.1:8801/";
const GATE_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";
const DETECT_MODEL = "@cf/facebook/detr-resnet-50";

// 카드 기준 함체 — generate.mjs와 동일 기준.
const REFERENCE_CONTAINER = { width: 360, height: 200 };

// DETR 점수 하한 — 이 미만 상자는 초점 산출에서 배제.
const DETR_SCORE_THRESHOLD = 0.85;
// 퇴화 상자(이미지 대부분) 배제 — generate.mjs와 동일 값.
const DEGENERATE_BOX_THRESHOLD = 0.9;
// 이보다 작은 이동은 기록하지 않는다.
const MEANINGFUL_SHIFT_PERCENT = 4;
// llama 게이트 입력 토큰 단가(USD) — workers-ai 정가. 상한 감시용 근사치.
const LLAMA_VISION_INPUT_PER_TOKEN = 0.0000001902;
const LLAMA_VISION_OUTPUT_PER_TOKEN = 0.0000001902;

// COCO 라벨 중 음식 주체를 가리키는 계열. dining table은 음식 차림의 근사라 가중 절반.
// 식기(포크·나이프·스푼·컵)는 음식 "옆"에 놓이므로 초점을 어긋나게 한다 — 회귀 몽타주 판정으로 가중 절연.
const FOOD_LABEL_WEIGHT = {
  bowl: 1, cup: 0.15, "wine glass": 0.15, fork: 0.1, knife: 0.1, spoon: 0.1,
  sandwich: 1, pizza: 1, donut: 1, cake: 1, "hot dog": 1,
  broccoli: 0.9, carrot: 0.9, banana: 0.9, apple: 0.9, orange: 0.9,
  "dining table": 0.25,
};

function parseArgs() {
  const args = { sample: 0, urls: null, report: null, maxCostUsd: 3.0, includeExtras: true, concurrency: 4 };
  for (const arg of process.argv.slice(2)) {
    const eqIndex = arg.indexOf("=");
    const key = arg.replace(/^--/, "").slice(0, eqIndex < 0 ? undefined : eqIndex - 2);
    const value = eqIndex < 0 ? undefined : arg.slice(eqIndex + 1);
    if (key === "sample") args.sample = Number(value);
    else if (key === "urls") args.urls = value.split(",");
    else if (key === "report") args.report = value;
    else if (key === "max-cost-usd") args.maxCostUsd = Number(value);
    else if (key === "no-extras") args.includeExtras = false;
    else if (key === "concurrency") args.concurrency = Number(value);
  }
  return args;
}

function extractImageUrls(includeExtras) {
  const source = readFileSync(registryPath, "utf8");
  const urls = new Set();
  for (const match of source.matchAll(/imageUrl:\s*"([^"]+)"/g)) urls.add(match[1]);
  if (includeExtras) {
    for (const match of source.matchAll(/extraImageUrls:\s*\[([^\]]*)\]/g)) {
      for (const inner of match[1].matchAll(/"([^"]+)"/g)) urls.add(inner[1]);
    }
  }
  return [...urls];
}

function loadExistingEntries() {
  if (!existsSync(outputPath)) return {};
  const source = readFileSync(outputPath, "utf8");
  const entries = {};
  for (const match of source.matchAll(/"(https[^"]+)":\s*"([^"]+)"/g)) entries[match[1]] = match[2];
  return entries;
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

// 최소 이미지 크기 파서 — PNG·JPEG·GIF·WEBP.
function imageSize(bytes) {
  if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length > 10 && bytes[0] === 0x47 && bytes[1] === 0x49) {
    return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  }
  if (bytes.length > 30 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) {
    const format = bytes.toString("ascii", 12, 16);
    if (format === "VP8 ") {
      return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    }
    if (format === "VP8L") {
      const b = bytes.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
    if (format === "VP8X") {
      return { width: (bytes.readUIntLE(24, 3) & 0xffffff) + 1, height: (bytes.readUIntLE(27, 3) & 0xffffff) + 1 };
    }
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) { offset += 1; continue; }
      const marker = bytes[offset + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
      }
      offset += 2 + bytes.readUInt16BE(offset + 2);
    }
  }
  return null;
}

async function callProxy(model, payload) {
  const response = await fetch(PROXY_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, payload }),
    signal: AbortSignal.timeout(120_000),
  });
  const data = await response.json();
  if (!data.ok) throw new Error(data.error ?? "proxy error");
  return data.result;
}

const GATE_PROMPT = "You are a strict image gate. Answer with exactly one word: FOOD if the image primarily shows prepared food or drink dishes as the main subject. NOT_FOOD otherwise (storefront, signboard, building, interior, street, people, menu board, text collage, logo).";

async function gateFood(bytes) {
  const b64uri = `data:image/jpeg;base64,${bytes.toString("base64")}`;
  const result = await callProxy(GATE_MODEL, {
    messages: [{ role: "user", content: [
      { type: "text", text: GATE_PROMPT },
      { type: "image_url", image_url: { url: b64uri } },
    ] }],
    stream: false, max_tokens: 12, temperature: 0,
  });
  const answer = result?.choices?.[0]?.message?.content?.trim() ?? "";
  return {
    food: /^food\b/i.test(answer),
    answer,
    usage: result?.usage ?? null,
  };
}

async function detect(bytes) {
  const result = await callProxy(DETECT_MODEL, { image: [...bytes] });
  return Array.isArray(result) ? result : [];
}

// 조리된 음식 자체를 가리키는 라벨 — 이 라벨 없이 식기·테이블만 탐지되면 초점을 산출하지 않는다.
// (회귀 판정: fork-only 케이스에서 식기 위치가 초점이 돼 음식 덩어리를 벗어남)
const HARD_FOOD_LABELS = new Set([
  "bowl", "sandwich", "pizza", "donut", "cake", "hot dog",
  "broccoli", "carrot", "banana", "apple", "orange",
]);

function pickFoodFocal(boxes, width, height) {
  const candidates = [];
  let hasHardFood = false;
  for (const det of boxes) {
    const weight = FOOD_LABEL_WEIGHT[det.label];
    if (!weight || det.score < DETR_SCORE_THRESHOLD) continue;
    if (HARD_FOOD_LABELS.has(det.label)) hasHardFood = true;
    const boxW = (det.box.xmax - det.box.xmin) / width;
    const boxH = (det.box.ymax - det.box.ymin) / height;
    if (boxW > DEGENERATE_BOX_THRESHOLD && boxH > DEGENERATE_BOX_THRESHOLD) continue;
    candidates.push({
      cx: ((det.box.xmin + det.box.xmax) / 2) / width,
      cy: ((det.box.ymin + det.box.ymax) / 2) / height,
      weight: weight * det.score * Math.max(0.05, boxW * boxH),
      label: det.label,
    });
  }
  if (!candidates.length || !hasHardFood) return null;
  let totalWeight = 0;
  let fx = 0;
  let fy = 0;
  for (const c of candidates.slice(0, 12)) {
    totalWeight += c.weight;
    fx += c.cx * c.weight;
    fy += c.cy * c.weight;
  }
  return {
    x: fx / totalWeight,
    y: fy / totalWeight,
    labels: [...new Set(candidates.map((c) => c.label))].slice(0, 6),
  };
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
  const args = parseArgs();
  mkdirSync(cacheDir, { recursive: true });

  let urls = args.urls ?? extractImageUrls(args.includeExtras);
  if (args.sample && args.sample < urls.length) urls = urls.slice(0, args.sample);

  // 증분 설계: 기존 맵(macOS Vision 검증분)은 비용을 들여 재분석하지 않고 그대로 보존한다.
  // --full 재생성 시에만 전수 분석한다.
  const existingEntries = loadExistingEntries();
  const skipExisting = !args.urls && !process.argv.includes("--full");
  const analysisUrls = skipExisting ? urls.filter((url) => !existingEntries[url]) : urls;
  console.log(`urls in scope: ${urls.length} · analysis needed: ${analysisUrls.length} · preserved: ${urls.length - analysisUrls.length}`);

  const cost = { inputTokens: 0, outputTokens: 0, usd: 0 };
  const tally = { analyzed: 0, food: 0, emitted: 0, downloadFailed: 0, gateFailed: 0, nonFood: 0, noFocal: 0, costCapAbort: 0 };
  const report = [];

  let aborted = false;
  const outcomes = await mapPool(analysisUrls, args.concurrency, async (url) => {
    if (aborted) return { url, status: "cost-cap-abort" };
    const imagePath = `${cacheDir}/${cacheKey(url)}.img`;
    if (!(await downloadImage(url, imagePath))) return { url, status: "download-failed" };
    const bytes = readFileSync(imagePath);
    const size = imageSize(bytes);
    if (!size) return { url, status: "unreadable-image" };
    try {
      const gate = await gateFood(bytes);
      if (gate.usage) {
        cost.inputTokens += gate.usage.prompt_tokens ?? 0;
        cost.outputTokens += gate.usage.completion_tokens ?? 0;
        cost.usd = cost.inputTokens * LLAMA_VISION_INPUT_PER_TOKEN + cost.outputTokens * LLAMA_VISION_OUTPUT_PER_TOKEN;
        if (cost.usd > args.maxCostUsd) {
          aborted = true;
          return { url, status: "cost-cap-abort" };
        }
      }
      if (!gate.food) return { url, status: "not-food", gate: gate.answer, size };
      const boxes = await detect(bytes);
      const focal = pickFoodFocal(boxes, size.width, size.height);
      if (!focal) return { url, status: "no-focal", size };
      const { opx, opy } = objectPosition(focal.x, focal.y, size.width, size.height);
      return {
        url, status: "analyzed", size, focal, opx, opy, boxes: boxes.length,
        labels: focal.labels,
      };
    } catch (error) {
      return { url, status: "gate-failed", error: String(error?.message ?? error).slice(0, 120) };
    }
  });

  const entries = {};
  for (const outcome of outcomes) {
    report.push(outcome);
    if (outcome.status === "download-failed" || outcome.status === "unreadable-image") { tally.downloadFailed += 1; continue; }
    if (outcome.status === "gate-failed") { tally.gateFailed += 1; continue; }
    if (outcome.status === "cost-cap-abort") { tally.costCapAbort += 1; continue; }
    if (outcome.status === "not-food") { tally.nonFood += 1; continue; }
    if (outcome.status === "no-focal") { tally.noFocal += 1; continue; }
    tally.analyzed += 1;
    tally.food += 1;
    if (Math.abs(outcome.opx - 50) < MEANINGFUL_SHIFT_PERCENT && Math.abs(outcome.opy - 50) < MEANINGFUL_SHIFT_PERCENT) continue;
    entries[outcome.url] = `${Math.round(outcome.opx)}% ${Math.round(outcome.opy)}%`;
    tally.emitted += 1;
  }

  if (args.report) writeFileSync(args.report, JSON.stringify({ tally, cost, outcomes: report }, null, 1));

  if (!args.sample && !args.urls) {
    const merged = { ...(skipExisting ? existingEntries : {}), ...entries };
    const lines = [
      "// GENERATED FILE — scripts/visual-focal-points/generate-wai.mjs 산출물. 직접 편집하지 않는다.",
      "// 업체 이미지의 음식 주체 중앙정렬 object-position 맵 (키: 이미지 URL, 값: object-position).",
      "// Workers AI llama-vision 게이트 + detr-resnet-50 탐지로 산출. 재생성: node scripts/visual-focal-points/generate-wai.mjs",
      `// 생성 시각: ${new Date().toISOString()} · 입력 ${urls.length} URL · 신규 분석 ${analysisUrls.length} · 음식 ${tally.food} · 신규 기록 ${tally.emitted} · 보존 ${Object.keys(existingEntries).length} · 총 ${Object.keys(merged).length} · 비용 $${cost.usd.toFixed(3)}`,
      "export const VISUAL_IMAGE_OBJECT_POSITIONS: Readonly<Record<string, string>> = {",
    ];
    for (const url of Object.keys(merged).sort()) {
      lines.push(`  ${JSON.stringify(url)}: ${JSON.stringify(merged[url])},`);
    }
    lines.push("};", "");
    writeFileSync(outputPath, lines.join("\n"));
    console.log(`wrote ${outputPath} with ${tally.emitted} entries`);
  }

  console.log(JSON.stringify({ ...tally, costUsd: Number(cost.usd.toFixed(4)), inputTokens: cost.inputTokens, outputTokens: cost.outputTokens }));
}

await main();
