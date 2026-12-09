import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Color literals must come from design tokens (app/styles/design-system.css :root).
// Existing literals are frozen in the baseline and may only shrink. To record a removal:
//   UPDATE_COLOR_LITERAL_BASELINE=1 pnpm vitest run tests/unit/css-color-literal-lint.test.ts
const BASELINE_PATH = "tests/unit/fixtures/color-literal-baseline.json";
const TOKEN_SOURCE = "app/styles/design-system.css";

const CSS_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\([^)]*\)/gi;
// In TSX only values in attribute/class/string position count, so text like "#360" (an issue number) is ignored.
const TSX_LITERAL = /(?<=[[="'])#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\([^)]*\)/gi;

// Allowed everywhere: pure white/black translucency for scrims, glass and shadows.
const NEUTRAL_OVERLAY = /^rgba\((?:255,255,255|0,0,0),[\d.]+\)$/;
// Allowed in these files only: third-party brand marks that must keep their official colors.
const THIRD_PARTY_BRAND_FILES = new Set([
  "app/features/auth/google-auth-ui.tsx",
  "app/features/auth/naver-auth-ui.tsx",
]);

type Counts = Record<string, Record<string, number>>;

function listFiles(dir: string, extension: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(path, extension);
    return entry.name.endsWith(extension) ? [path] : [];
  });
}

function withoutTopLevelRootBlocks(css: string): string {
  let depth = 0;
  let out = "";
  for (let i = 0; i < css.length; i += 1) {
    if (depth === 0 && css.startsWith(":root{", i)) {
      i = css.indexOf("}", i);
      continue;
    }
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") depth -= 1;
    out += css[i];
  }
  return out;
}

function normalize(literal: string): string {
  return literal.toLowerCase().replace(/\s+/g, "");
}

function collectCounts(): Counts {
  const sources = [
    ...listFiles("app", ".css").map((file) => ({ file, pattern: CSS_LITERAL })),
    ...listFiles("app", ".tsx").map((file) => ({ file, pattern: TSX_LITERAL })),
  ];
  const counts: Counts = {};
  for (const { file, pattern } of sources.sort((a, b) => a.file.localeCompare(b.file))) {
    if (THIRD_PARTY_BRAND_FILES.has(file)) continue;
    const raw = readFileSync(file, "utf8");
    const text = file === TOKEN_SOURCE ? withoutTopLevelRootBlocks(raw) : raw;
    for (const match of text.match(pattern) ?? []) {
      const literal = normalize(match);
      if (NEUTRAL_OVERLAY.test(literal)) continue;
      counts[file] ??= {};
      counts[file][literal] = (counts[file][literal] ?? 0) + 1;
    }
  }
  return counts;
}

function sortCounts(counts: Counts): Counts {
  return Object.fromEntries(
    Object.keys(counts).sort().map((file) => [
      file,
      Object.fromEntries(Object.keys(counts[file]).sort().map((literal) => [literal, counts[file][literal]])),
    ]),
  );
}

function compare(actual: Counts, baseline: Counts) {
  const added: string[] = [];
  const removed: string[] = [];
  for (const file of new Set([...Object.keys(actual), ...Object.keys(baseline)])) {
    const now = actual[file] ?? {};
    const before = baseline[file] ?? {};
    for (const literal of new Set([...Object.keys(now), ...Object.keys(before)])) {
      const delta = (now[literal] ?? 0) - (before[literal] ?? 0);
      if (delta > 0) added.push(`${file}: ${literal} +${delta}`);
      if (delta < 0) removed.push(`${file}: ${literal} ${delta}`);
    }
  }
  return { added, removed };
}

const actual = collectCounts();
if (process.env.UPDATE_COLOR_LITERAL_BASELINE === "1") {
  writeFileSync(BASELINE_PATH, `${JSON.stringify(sortCounts(actual), null, 2)}\n`);
}
const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as Counts;
const { added, removed } = compare(actual, baseline);

describe("color literal lint", () => {
  it("adds no color literal outside the design tokens", () => {
    expect(added, "새 색상은 design-system.css 시맨틱 토큰(var(--color-*), var(--surface-*)) 또는 color-mix로 쓴다").toEqual([]);
  });

  it("keeps the baseline tight when literals are removed", () => {
    expect(removed, "줄어든 리터럴을 baseline에 반영한다: UPDATE_COLOR_LITERAL_BASELINE=1 pnpm vitest run tests/unit/css-color-literal-lint.test.ts").toEqual([]);
  });

  it("detects literals the way the lint promises", () => {
    expect("a{color:#1f6146;box-shadow:0 0 1px rgba(31, 97, 70, .3)}".match(CSS_LITERAL)).toEqual(["#1f6146", "rgba(31, 97, 70, .3)"]);
    expect('<span className="bg-[#03c75a]">이슈 #360</span><path fill="#fff"/>'.match(TSX_LITERAL)).toEqual(["#03c75a", "#fff"]);
    expect(withoutTopLevelRootBlocks(":root{--a:#fff}.b{color:#000}")).toBe(".b{color:#000}");
    expect(NEUTRAL_OVERLAY.test(normalize("rgba(255, 255, 255, .94)"))).toBe(true);
    expect(NEUTRAL_OVERLAY.test(normalize("rgba(31,97,70,.3)"))).toBe(false);
  });
});
