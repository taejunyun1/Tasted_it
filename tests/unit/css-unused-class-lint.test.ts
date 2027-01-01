import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// Every class a stylesheet selects must be written somewhere in app code.
// A class that code assembles at run time (`influence-${level}`) cannot be found this way, so it is listed here.
const ASSEMBLED_AT_RUN_TIME = [
  "admin-control__status--partial", "admin-control__status--read_only",
  "app-toast--error", "app-toast--info", "app-toast--success",
  "influence-high", "influence-medium",
];
// Left over from removed screens. This list may only shrink.
const LEFT_OVER = [
  "admin-head", "candidate-row", "course-result", "hero", "is-detail", "map-detail-copy",
  "review-page", "review-top", "reviewer-rating-shell", "section-heading", "sync-result",
];

function read(dir: string, extension: RegExp): string {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => extension.test(file)).map((file) => readFileSync(join(dir, file), "utf8")).join("\n");
}

function selectedClasses(css: string): Set<string> {
  const selectors = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{};]+(?=\{)/g) ?? [];
  return new Set(selectors.flatMap((selector) => [...selector.matchAll(/\.(-?[a-z_][\w-]*)/gi)].map((match) => match[1])));
}

const selected = selectedClasses(read("app", /\.css$/));
const listed = [...ASSEMBLED_AT_RUN_TIME, ...LEFT_OVER];

it("selects only classes that app code writes", () => {
  const written = new Set(read("app", /\.tsx?$/).match(/[\w-]+/g));
  const unused = [...selected].filter((name) => !written.has(name) && !listed.includes(name));
  expect(unused, "화면에서 지운 클래스의 CSS 규칙도 함께 지운다. 이름을 실행 중에 조합하면 ASSEMBLED_AT_RUN_TIME에 적는다").toEqual([]);
});

it("lists no class whose rules are gone", () => {
  expect(listed.filter((name) => !selected.has(name)), "CSS에서 사라진 이름을 목록에서도 지운다").toEqual([]);
});

it("reads class names out of nested, grouped and commented rules", () => {
  expect([...selectedClasses("/* .old{} */@media(max-width:9px){.a>.b-c:is(.d,.e__f--g){margin:.5px}}")]).toEqual(["a", "b-c", "d", "e__f--g"]);
});
