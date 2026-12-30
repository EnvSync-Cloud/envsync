import { expect, test } from "bun:test";

import { PAGE_PATHS } from "@/content/pages";
import {
  LEGACY_PATHS,
  LEGACY_SPLATS,
  legacyTarget,
  redirectsFile,
  SHELL_PATHS,
} from "@/lib/legacy-paths";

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

test("the redirects file is a flat list of 301s now that there are no shell paths", () => {
  expect(SHELL_PATHS).toEqual([]);
  const lines = redirectsFile("/shell").trim().split("\n");
  for (const line of lines) {
    expect(line.endsWith(" 301")).toBe(true);
  }
});

test("legacy invite splats preserve the invite code into /auth?invite_code=", () => {
  const orgSplat = LEGACY_SPLATS.find((s) => s.from.includes("accept-org-invite"));
  const userSplat = LEGACY_SPLATS.find((s) => s.from.includes("accept-user-invite"));
  expect(orgSplat).toBeDefined();
  expect(userSplat).toBeDefined();
  expect(legacyTarget("/onboarding/accept-org-invite/abc123")).toBe(
    "/auth?invite_code=abc123",
  );
  expect(legacyTarget("/onboarding/accept-user-invite/xyz-789")).toBe(
    "/auth?invite_code=xyz-789",
  );
});

test("legacy splats target /auth which exists as a PAGE_PATHS entry", () => {
  for (const { to } of LEGACY_SPLATS) {
    const path = to.split("?")[0];
    expect(PAGE_PATHS).toContain(path);
  }
});

test("redirects file includes splat rules preserving :splat", () => {
  const body = redirectsFile("/shell");
  expect(body).toContain(
    "/onboarding/accept-org-invite/* /auth?invite_code=:splat 301",
  );
  expect(body).toContain(
    "/onboarding/accept-user-invite/* /auth?invite_code=:splat 301",
  );
});
