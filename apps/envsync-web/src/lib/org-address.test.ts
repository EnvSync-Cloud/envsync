import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { isReservedSlug } from "../../../../packages/envsync-api/src/utils/reserved-slugs";
import {
  addressRewrite,
  canLead,
  isOpenPath,
  isReserved,
  joinAddress,
  organizationTarget,
  splitAddress,
} from "./org-address";

const firstParts = (folder: string) =>
  readdirSync(join(import.meta.dir, folder)).map((name) => name.replace(/\.tsx?$/, "").split(".")[0]!);

describe("addresses with an organization in front", () => {
  test("splits off the slug and puts it back", () => {
    for (const [pathname, slug, path] of [
      ["/acme", "acme", "/"],
      ["/acme/projects", "acme", "/projects"],
      ["/acme/projects/p1/secrets", "acme", "/projects/p1/secrets"],
      ["/caf%C3%A9/settings", "café", "/settings"],
    ] as const) {
      expect(splitAddress(pathname)).toEqual({ slug, path });
      expect(joinAddress({ slug, path })).toBe(pathname);
    }
  });

  test("leaves addresses without one alone", () => {
    for (const path of ["/", "/projects/p1", "/Settings", "/login", "/auth/callback", "/_serverFn/x", "/acme/login"]) {
      expect(splitAddress(path)).toEqual({ slug: null, path });
    }
    expect(joinAddress({ slug: "acme", path: "/login" })).toBe("/login");
    expect(joinAddress({ slug: null, path: "/projects" })).toBe("/projects");
  });

  test("keeps the short addresses for an organization whose slug is a page", () => {
    expect(canLead("projects")).toBe(false);
    expect(joinAddress({ slug: "projects", path: "/agents" })).toBe("/agents");
  });

  test("sends a dashboard address with no organization to the one the session is in", () => {
    expect(organizationTarget("/projects", "", "acme")).toBe("/acme/projects");
    expect(organizationTarget("/projects/p1/secrets", "?env=dev", "acme")).toBe(
      "/acme/projects/p1/secrets?env=dev",
    );
    expect(organizationTarget("/acme/projects", "", "globex")).toBeNull();
    expect(organizationTarget("/login", "", "acme")).toBeNull();
    expect(organizationTarget("/projects", "", null)).toBeNull();
    expect(organizationTarget("/projects", "", "projects")).toBeNull();
  });

  test("doesn't mix up two visitors' organizations", () => {
    const [one, other] = [addressRewrite(), addressRewrite()];
    const at = (path: string) => ({ url: new URL(path, "http://localhost") });
    expect(one.input(at("/acme/projects?q=a")).href).toBe("http://localhost/projects?q=a");
    other.input(at("/globex/projects"));
    expect(one.output(at("/agents")).pathname).toBe("/acme/agents");
    expect(other.output(at("/agents")).pathname).toBe("/globex/agents");
  });
});

describe("reserved names", () => {
  const open = firstParts("../routes/open");
  const inside = [
    ...firstParts("../routes/app"),
    ...firstParts("../../../../packages/envsync-enterprise-web/src/routes"),
  ].filter((name) => name !== "index");

  test("cover every page, so none is taken for an organization", () => {
    expect(open.filter((name) => !isOpenPath(`/${name}`))).toEqual([]);
    expect(inside.filter((name) => !isReserved(name) || isOpenPath(`/${name}`))).toEqual([]);
  });

  test("are refused by the API too", () => {
    const names = [...open, ...inside, ...readdirSync(join(import.meta.dir, "../../public")).filter((name) => !name.includes(".")), "assets", "healthz", "_serverFn"];
    expect(names.filter((name) => !isReservedSlug(name) || !isReserved(name))).toEqual([]);
  });
});
