import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Cloudflare Workers Static Assets reads public/_headers (copied to build/client) and applies it to
// asset responses only. Long-lived caching is safe only while every /assets/* file has a content hash.
const HEADERS_FILE = "public/_headers";

function rules(text: string): Map<string, string[]> {
  const blocks = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (/^\s/.test(line)) current?.push(line.trim());
    else blocks.set(line.trim(), (current = []));
  }
  return blocks;
}

describe("static asset caching", () => {
  it("caches fingerprinted /assets/* for a year as immutable", () => {
    expect(existsSync(HEADERS_FILE)).toBe(true);
    const blocks = rules(readFileSync(HEADERS_FILE, "utf8"));
    expect(blocks.get("/assets/*")).toEqual(["Cache-Control: public, max-age=31536000, immutable"]);
  });

  it("leaves every other path on Cloudflare's revalidating default", () => {
    expect([...rules(readFileSync(HEADERS_FILE, "utf8")).keys()]).toEqual(["/assets/*"]);
  });

  it("keeps /assets/ reserved for Vite's content-hashed output", () => {
    expect(existsSync("public/assets")).toBe(false);
    const viteConfig = readFileSync("vite.config.ts", "utf8");
    expect(viteConfig).not.toMatch(/assetFileNames|entryFileNames|chunkFileNames|assetsDir/);
  });
});
