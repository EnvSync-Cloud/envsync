import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { HIDDEN_PATHS, PAGE_PATHS } from "@/content/pages";
import { SEARCH_PAGES, shareImage } from "@/content/search";

const PUBLIC = resolve(import.meta.dir, "../../public");
const pages = Object.entries(SEARCH_PAGES);

test("every page in the sitemap has its search text, and nothing else does", () => {
  expect(Object.keys(SEARCH_PAGES).toSorted()).toEqual(
    PAGE_PATHS.filter((path) => !HIDDEN_PATHS.includes(path)).toSorted(),
  );
});

test("titles and descriptions fit in a search result, and no two are the same", () => {
  for (const [, { title, description }] of pages) {
    expect(title.length).toBeLessThanOrEqual(65);
    expect(description.length).toBeLessThanOrEqual(160);
  }
  expect(new Set(pages.map(([, { title }]) => title)).size).toBe(pages.length);
  expect(new Set(pages.map(([, { description }]) => description)).size).toBe(pages.length);
});

test("every page has a share image. If not, run `bun run images`", () => {
  for (const [path] of pages) expect(existsSync(PUBLIC + shareImage(path))).toBe(true);
});
