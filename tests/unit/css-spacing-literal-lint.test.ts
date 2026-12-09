import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Spacing and radius px literals must come from design tokens (app/styles/design-system.css :root).
// Covered: padding/margin/gap families and border-radius. Out of scope for now: scroll-padding/margin,
// positions (top/inset), custom property values, rem/em values and TSX inline styles.
// Existing literals are frozen in the baseline and may only shrink. To record a removal:
//   UPDATE_SPACING_LITERAL_BASELINE=1 pnpm vitest run tests/unit/css-spacing-literal-lint.test.ts
const BASELINE_PATH = "tests/unit/fixtures/spacing-literal-baseline.json";
const TOKEN_SOURCE = "app/styles/design-system.css";

// Token values, mirrored from design-system.css :root and checked against it below.
const SPACE_TOKENS: Record<number, string> = {
  4: "--space-1", 8: "--space-2", 12: "--space-3", 16: "--space-4", 20: "--space-5", 24: "--space-6",
  32: "--space-8", 48: "--space-12", 56: "--space-14", 64: "--space-16", 80: "--space-20", 96: "--space-24",
};
// Only the pill radius maps by value. 12/20/28px also match --radius-control/card/feature, but those
// names carry a role, so a sheet or marker that happens to use 12px is decided case by case.
const RADIUS_TOKENS: Record<number, string> = { 999: "--radius-pill" };

// Screen areas whose value-equal literals have been swapped for tokens. A declaration whose px values
// all sit on the token scale may no longer appear in these areas.
const MIGRATED_AREAS: Array<{ name: string; selector: RegExp }> = [
  { name: "header, home curation, map and sheets", selector: /\.(?:site-|app-toast|home-|map-|place-detail-sheet|skip-)/ },
  {
    name: "place list and place detail",
    selector: /\.(?:discovery-|place-(?:card|grid|copy|image|reason|information|sources|relay-index|public-reviewers)|rating-(?:badge|breakdown)|public-rating-|flavor-print|vote-|reaction-|negative-reason-|review-photo-gallery|detail-|directions|back-link|error-page)/,
  },
  { name: "course recommendation and member pages", selector: /\.(?:course-|member-)/ },
];

const SPACING_PROP = /^(?:padding|margin)(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?$|^(?:row-|column-)?gap$/;
const RADIUS_PROP = /^border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius$/;
const PX_LITERAL = /(?<![\w-])(-?)(\d*\.?\d+)px\b/g;

type Kind = "space" | "radius";
type Declaration = { file: string; selector: string; property: string; value: string; kind: Kind };
type Counts = Record<string, Record<string, number>>;

function listFiles(dir: string, extension: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(path, extension);
    return entry.name.endsWith(extension) ? [path] : [];
  });
}

function declarationsOf(file: string, css: string): Declaration[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const stack: string[] = [];
  const found: Declaration[] = [];
  let buffer = "";
  for (const char of text) {
    if (char === "{") {
      stack.push(buffer.trim());
      buffer = "";
    } else if (char === "}") {
      const selector = stack.pop() ?? "";
      if (!selector.startsWith("@")) found.push(...parseBody(file, selector, buffer));
      buffer = "";
    } else if (char === ";" && buffer.trimStart().startsWith("@")) {
      buffer = ""; // statement at-rule such as @import or @layer a,b; it must not prefix the next selector
    } else {
      buffer += char;
    }
  }
  return found;
}

function parseBody(file: string, selector: string, body: string): Declaration[] {
  return body.split(";").flatMap((raw) => {
    const colon = raw.indexOf(":");
    if (colon < 0) return [];
    const property = raw.slice(0, colon).trim().toLowerCase();
    const value = raw.slice(colon + 1).trim();
    if (SPACING_PROP.test(property)) return [{ file, selector, property, value, kind: "space" as const }];
    if (RADIUS_PROP.test(property)) return [{ file, selector, property, value, kind: "radius" as const }];
    return [];
  });
}

function pxLiterals(value: string): Array<{ px: number; negative: boolean }> {
  return [...value.matchAll(PX_LITERAL)].map((match) => ({ px: Number(match[2]), negative: match[1] === "-" }));
}

function tokenFor(kind: Kind, px: number): string | undefined {
  return (kind === "space" ? SPACE_TOKENS : RADIUS_TOKENS)[px];
}

// True when every px value in the declaration has a token of the same value, so swapping is pixel-free.
function isValueEqualSwap(declaration: Declaration): boolean {
  const literals = pxLiterals(declaration.value);
  return literals.length > 0 && literals.every(({ px, negative }) => !negative && tokenFor(declaration.kind, px) !== undefined);
}

function allDeclarations(): Declaration[] {
  return listFiles("app", ".css")
    .sort()
    .flatMap((file) => declarationsOf(file, readFileSync(file, "utf8")));
}

function collectCounts(declarations: Declaration[]): Counts {
  const counts: Counts = {};
  for (const declaration of declarations) {
    for (const { px, negative } of pxLiterals(declaration.value)) {
      const key = `${declaration.kind}:${negative ? "-" : ""}${px}px`;
      counts[declaration.file] ??= {};
      counts[declaration.file][key] = (counts[declaration.file][key] ?? 0) + 1;
    }
  }
  return counts;
}

function sortCounts(counts: Counts): Counts {
  return Object.fromEntries(
    Object.keys(counts).sort().map((file) => [
      file,
      Object.fromEntries(Object.keys(counts[file]).sort().map((key) => [key, counts[file][key]])),
    ]),
  );
}

function compare(actual: Counts, baseline: Counts) {
  const added: string[] = [];
  const removed: string[] = [];
  for (const file of new Set([...Object.keys(actual), ...Object.keys(baseline)])) {
    const now = actual[file] ?? {};
    const before = baseline[file] ?? {};
    for (const key of new Set([...Object.keys(now), ...Object.keys(before)])) {
      const delta = (now[key] ?? 0) - (before[key] ?? 0);
      if (delta > 0) added.push(`${file}: ${key} +${delta}`);
      if (delta < 0) removed.push(`${file}: ${key} ${delta}`);
    }
  }
  return { added, removed };
}

function tokenDefinitions(): Array<{ file: string; selector: string; name: string; value: string }> {
  return listFiles("app", ".css").flatMap((file) => {
    const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    return [...text.matchAll(/([^{}]*)\{([^{}]*)\}/g)].flatMap(([, selector, body]) =>
      [...body.matchAll(/(--(?:space|radius)-[\w-]+)\s*:\s*([^;]+)/g)].map(([, name, value]) => ({
        file,
        selector: selector.trim(),
        name,
        value: value.trim(),
      })),
    );
  });
}

const declarations = allDeclarations();
const actual = collectCounts(declarations);
if (process.env.UPDATE_SPACING_LITERAL_BASELINE === "1") {
  writeFileSync(BASELINE_PATH, `${JSON.stringify(sortCounts(actual), null, 2)}\n`);
}
const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as Counts;
const { added, removed } = compare(actual, baseline);

describe("spacing and radius literal lint", () => {
  it("adds no spacing or radius px literal outside the design tokens", () => {
    expect(added, "새 간격은 var(--space-*), 둥근 모서리는 var(--radius-*)로 쓴다").toEqual([]);
  });

  it("keeps the baseline tight when literals are removed", () => {
    expect(removed, "줄어든 리터럴을 baseline에 반영한다: UPDATE_SPACING_LITERAL_BASELINE=1 pnpm vitest run tests/unit/css-spacing-literal-lint.test.ts").toEqual([]);
  });

  it.each(MIGRATED_AREAS)("leaves no value-equal literal in the migrated area: $name", ({ selector }) => {
    const leftovers = declarations
      .filter((declaration) => selector.test(declaration.selector) && isValueEqualSwap(declaration))
      .map((declaration) => `${declaration.file}: ${declaration.selector} { ${declaration.property}: ${declaration.value} }`);
    expect(leftovers, "값이 같은 토큰이 있으면 토큰으로 쓴다").toEqual([]);
  });

  it("defines spacing and radius tokens once, in the :root of design-system.css", () => {
    const definitions = tokenDefinitions();
    expect(definitions.filter((d) => d.file !== TOKEN_SOURCE || d.selector !== ":root"), "토큰을 다른 범위에서 덮어쓰면 치환이 무변화라는 전제가 깨진다").toEqual([]);
    expect(new Set(definitions.map((d) => d.name)).size, "같은 토큰을 두 번 정의하지 않는다").toBe(definitions.length);
    const defined = Object.fromEntries(definitions.map((d) => [d.name, d.value]));
    for (const [px, name] of [...Object.entries(SPACE_TOKENS), ...Object.entries(RADIUS_TOKENS)]) {
      expect(defined[name], name).toBe(`${px}px`);
    }
  });

  it("parses declarations the way the lint promises", () => {
    const sample = declarationsOf("x.css", "/* gap:4px */.a{padding:12px 20px calc(12px + env(safe-area-inset-bottom));color:red}@media(max-width:760px){.b{margin:8px -16px;border-top-left-radius:999px}}");
    expect(sample.map((d) => [d.selector, d.property, d.kind])).toEqual([
      [".a", "padding", "space"],
      [".b", "margin", "space"],
      [".b", "border-top-left-radius", "radius"],
    ]);
    expect(declarationsOf("x.css", '@import "tailwindcss";.home-a{padding:8px}').map((d) => d.selector)).toEqual([".home-a"]);
    expect(pxLiterals("calc(100% - 32px) max(20px,calc((100vw - 1280px)/2)) var(--gap-12px)")).toEqual([
      { px: 32, negative: false },
      { px: 20, negative: false },
      { px: 1280, negative: false },
    ]);
    expect(isValueEqualSwap(sample[0])).toBe(true);
    expect(isValueEqualSwap(sample[1])).toBe(false);
    expect(isValueEqualSwap({ ...sample[2], value: "12px" })).toBe(false);
  });
});
