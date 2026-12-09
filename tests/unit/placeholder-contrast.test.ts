import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const designSystem = readFileSync("app/styles/design-system.css", "utf8");
const cssFiles = ["app/app.css", ...readdirSync("app/styles").filter((f) => f.endsWith(".css")).map((f) => join("app/styles", f))];

function rootTokens(css: string): Map<string, string> {
  const root = css.slice(css.indexOf(":root{") + ":root{".length, css.indexOf("}", css.indexOf(":root{")));
  return new Map([...root.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+)/g)].map(([, name, value]) => [name, value.trim()]));
}

function resolveHex(tokens: Map<string, string>, name: string): string {
  const value = tokens.get(name) ?? "";
  const ref = value.match(/^var\((--[a-z0-9-]+)\)$/);
  return ref ? resolveHex(tokens, ref[1]) : value;
}

function luminance(hex: string): number {
  const full = hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join("")}` : hex;
  const channels = [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("placeholder contrast", () => {
  it("replaces Tailwind's 50% currentColor placeholder with the subtle ink token", () => {
    expect(designSystem).toMatch(/(^|\n)::placeholder\{color:var\(--color-ink-subtle\)\}/);
  });

  it("does not hardcode a placeholder color anywhere else", () => {
    const offenders = cssFiles.filter((file) => /::placeholder\{[^}]*color:\s*(#|rgb|hsl)/.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("keeps the placeholder token at WCAG AA on the surfaces inputs sit on", () => {
    const tokens = rootTokens(designSystem);
    const placeholder = resolveHex(tokens, "--color-ink-subtle");
    for (const surface of ["--surface-card", "--surface-page"]) {
      expect(contrast(placeholder, resolveHex(tokens, surface)), surface).toBeGreaterThanOrEqual(4.5);
    }
  });
});
