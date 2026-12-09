import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// root.tsx loads app.css first, then design-system.css; later definitions win.
const appCss = readFileSync("app/app.css", "utf8");
const designSystemCss = readFileSync("app/styles/design-system.css", "utf8");

const LEGACY_COLOR_ALIASES = {
  "--bg": "--surface-page",
  "--text": "--color-ink",
  "--muted": "--color-ink-subtle",
  "--border": "--color-line",
  "--accent": "--color-accent",
  "--signal": "--color-signal",
} as const;

// Effective values shipped before the alias migration. Aliasing must not move a pixel.
const EFFECTIVE_COLORS = {
  "--bg": "#f3f4ed",
  "--text": "#17221c",
  "--muted": "#667068",
  "--border": "#c8cdc2",
  "--accent": "#2d674d",
  "--signal": "#e7ff55",
  "--surface-page": "#f3f4ed",
  "--color-ink": "#17221c",
  "--color-ink-muted": "#526056",
  "--color-accent": "#2d674d",
  "--color-signal": "#e7ff55",
  "--color-line": "#c8cdc2",
} as const;

function topLevelRootBlocks(css: string): string[] {
  const blocks: string[] = [];
  let depth = 0;
  for (let i = 0; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") depth -= 1;
    else if (depth === 0 && css.startsWith(":root{", i)) {
      const end = css.indexOf("}", i);
      blocks.push(css.slice(i + ":root{".length, end));
    }
  }
  return blocks;
}

function customProperties(blocks: string[]): Map<string, string> {
  const defs = new Map<string, string>();
  for (const block of blocks) {
    for (const match of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+)/g)) {
      defs.set(match[1], match[2].trim());
    }
  }
  return defs;
}

function resolve(defs: Map<string, string>, name: string, seen = new Set<string>()): string {
  if (seen.has(name)) throw new Error(`cycle at ${name}`);
  const value = defs.get(name);
  if (value === undefined) throw new Error(`undefined token ${name}`);
  const ref = value.match(/^var\((--[a-z0-9-]+)(?:,\s*([^)]+))?\)$/);
  if (!ref) return value;
  if (!defs.has(ref[1]) && ref[2]) return ref[2].trim();
  return resolve(defs, ref[1], new Set(seen).add(name));
}

const appRoot = customProperties(topLevelRootBlocks(appCss));
const designRoot = customProperties(topLevelRootBlocks(designSystemCss));
const merged = new Map([...appRoot, ...designRoot]);

describe("design token SSOT", () => {
  it("defines every legacy color token in app.css only as an alias of a semantic token", () => {
    for (const [legacy, semantic] of Object.entries(LEGACY_COLOR_ALIASES)) {
      expect(appRoot.get(legacy), legacy).toBe(`var(${semantic})`);
      expect(designRoot.has(semantic), semantic).toBe(true);
    }
  });

  it("does not redefine legacy color tokens twice in app.css", () => {
    for (const legacy of Object.keys(LEGACY_COLOR_ALIASES)) {
      const definitions = appCss.match(new RegExp(`(?<![\\w-])${legacy}:`, "g")) ?? [];
      expect(definitions.length, legacy).toBe(1);
    }
  });

  it("keeps the atlas palette and semantic tokens in design-system.css", () => {
    expect([...appRoot.keys()].filter((name) => name.startsWith("--atlas-"))).toEqual([]);
    expect([...designRoot.keys()].filter((name) => name.startsWith("--atlas-")).length).toBeGreaterThan(0);
    expect(Object.keys(LEGACY_COLOR_ALIASES).filter((legacy) => designRoot.has(legacy))).toEqual([]);
  });

  it("never lets a semantic token depend on a legacy alias", () => {
    for (const [name, value] of designRoot) {
      for (const legacy of Object.keys(LEGACY_COLOR_ALIASES)) {
        expect(value.includes(`var(${legacy})`) || value.includes(`var(${legacy},`), name).toBe(false);
      }
    }
  });

  it("drops the unused --s1..--s12 spacing scale in favour of --space-*", () => {
    expect([...appRoot.keys()].filter((name) => /^--s\d+$/.test(name))).toEqual([]);
  });

  it("preserves every effective color value through the alias chain", () => {
    for (const [name, hex] of Object.entries(EFFECTIVE_COLORS)) {
      expect(resolve(merged, name), name).toBe(hex);
    }
  });

  it("draws map pins from the brand accent instead of a separate green", () => {
    expect(appCss).not.toMatch(/#1f6146/i);
    expect(appCss).not.toMatch(/rgba\(31,\s*97,\s*70/);
    expect(appCss).toMatch(/\.map-pin:hover\{border-color:var\(--color-accent\)\}/);
  });
});
