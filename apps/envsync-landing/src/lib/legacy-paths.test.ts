import { expect, test } from "bun:test";

import { PAGE_PATHS } from "@/content/pages";
import { LEGACY_PATHS, legacyTarget, redirectsFile, SHELL_PATHS } from "@/lib/legacy-paths";

test("every old address leads to a page that exists", () => {
  for (const [from, to] of Object.entries(LEGACY_PATHS)) {
    expect(PAGE_PATHS).toContain(to.split("#")[0]);
    expect(PAGE_PATHS).not.toContain(from);
  }
});

test("a trailing slash still finds the new page", () => {
  expect(legacyTarget("/oss/minikms/")).toBe("/products/minikms");
  expect(legacyTarget("/pricing")).toBeUndefined();
});

test("invite links are served by the shell, after the redirects", () => {
  const lines = redirectsFile("/shell").trim().split("\n");
  expect(lines.slice(-SHELL_PATHS.length)).toEqual(SHELL_PATHS.map((path) => `${path} /shell 200`));
});
