import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import { extraPages } from "../src/modules";

const pkgRoot = path.join(import.meta.dir, "..");
const srcRoot = path.join(pkgRoot, "src");
const files = (fs.readdirSync(srcRoot, { recursive: true }) as string[]).filter((file) => /\.tsx?$/.test(file));
const filesWith = (text: RegExp) => files.filter((file) => text.test(fs.readFileSync(path.join(srcRoot, file), "utf8")));

describe("envsync-enterprise-web package boundary", () => {
  test("every page in the sidebar has a route, and the other way around", () => {
    const listed = extraPages.map(({ place, to }) => (place === "project" ? `projects/$projectId/${to}` : to.slice(1)));
    const routes = files.filter((file) => file.startsWith("routes/")).map((file) => file.slice(7, -4));
    expect(routes.sort()).toEqual(listed.sort());
  });

  test("never offers the platform's break-glass call", () => {
    expect(filesWith(/breakGlassDetachOrgKms|break-glass-detach|X-EnvSync-Platform-Token/)).toEqual([]);
  });

  test("reaches the dashboard through @shell, not by its folder", () => {
    expect(filesWith(/from\s+["'][^"']*apps\/envsync-web/)).toEqual([]);
  });

  test("has proprietary LICENSE", () => {
    expect(fs.readFileSync(path.join(pkgRoot, "LICENSE"), "utf8")).toMatch(/proprietary|Enterprise License/i);
  });
});
