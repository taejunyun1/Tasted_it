import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CONTENT_SECURITY_POLICY } from "../../app/features/http/security-headers";

const FONT_DIR = "app/styles/fonts";
const fontsCss = readFileSync("app/styles/fonts.css", "utf8");
const root = readFileSync("app/root.tsx", "utf8");
const manifest = JSON.parse(readFileSync(join(FONT_DIR, "manifest.json"), "utf8")) as Record<
  string,
  { family: string; licenseFile: string; files: Record<string, string> }
>;
const pinned = Object.assign({}, ...Object.values(manifest).map((font) => font.files)) as Record<string, string>;
const FONT_CDN_HOSTS = ["cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"];

function cspDirective(name: string): string {
  return CONTENT_SECURITY_POLICY.split("; ").find((directive) => directive.startsWith(`${name} `)) ?? "";
}

function listSource(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listSource(path);
    return /\.(css|tsx?)$/.test(entry.name) ? [path] : [];
  });
}

describe("self-hosted fonts", () => {
  it("loads no stylesheet or font from a third-party CDN", () => {
    const offenders = listSource("app").filter((file) =>
      FONT_CDN_HOSTS.some((host) => readFileSync(file, "utf8").includes(host)),
    );
    expect(offenders).toEqual([]);
  });

  it("restricts fonts and styles to the app origin in the CSP", () => {
    expect(cspDirective("font-src")).toBe("font-src 'self' data:");
    expect(cspDirective("style-src")).toBe("style-src 'self' 'unsafe-inline'");
    expect(cspDirective("script-src")).not.toContain("jsdelivr");
  });

  it("imports the font faces before the other stylesheets", () => {
    expect(root).toContain('import "./styles/fonts.css"');
    expect(root.indexOf('import "./styles/fonts.css"')).toBeLessThan(root.indexOf('import "./app.css"'));
  });

  it("declares SUIT 400-900 and IBM Plex Mono 500/600", () => {
    const faces = [...fontsCss.matchAll(/font-family:"([^"]+)";(?:font-style:normal;)?font-weight:(\d+)/g)].map(
      ([, family, weight]) => `${family} ${weight}`,
    );
    expect(new Set(faces)).toEqual(
      new Set(["SUIT 400", "SUIT 500", "SUIT 600", "SUIT 700", "SUIT 800", "SUIT 900", "IBM Plex Mono 500", "IBM Plex Mono 600"]),
    );
  });

  it("references only pinned files whose bytes match the manifest", () => {
    const urls = [...fontsCss.matchAll(/url\("\.\/fonts\/([^"]+)"\)/g)].map(([, path]) => path);
    expect(urls.length).toBe(Object.keys(pinned).length);
    for (const path of urls) {
      expect(pinned[path], path).toBeDefined();
      const digest = createHash("sha256").update(readFileSync(join(FONT_DIR, path))).digest("hex");
      expect(digest, path).toBe(pinned[path]);
    }
  });

  it("ships the OFL license next to every font family", () => {
    for (const font of Object.values(manifest)) {
      expect(existsSync(join(FONT_DIR, font.licenseFile)), font.licenseFile).toBe(true);
      expect(readFileSync(join(FONT_DIR, font.licenseFile), "utf8")).toContain("SIL Open Font License, Version 1.1");
    }
  });
});
