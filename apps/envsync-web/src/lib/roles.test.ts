import { describe, expect, test } from "bun:test";

import { accessLevel, adminThroughTeam, alsoCovers, leavesNoAdmin, type Role } from "./roles";

const role = (id: string, abilities: Role["abilities"], builtIn = false): Role => ({ id, name: id, abilities, builtIn });
const owner = role("owner", [], true);
const lead = role("lead", ["admin"]);
const viewer = role("viewer", ["view"]);
const roles = [owner, lead, viewer];
const team = (roleId: string | null, ...members: string[]) => ({ roleId, members });

describe("leavesNoAdmin", () => {
  test("a direct admin is enough", () => {
    expect(leavesNoAdmin({ roles, teams: [], users: [{ id: "a", roleId: "owner" }] })).toBe(false);
    expect(leavesNoAdmin({ roles, teams: [], users: [{ id: "a", roleId: "lead" }] })).toBe(false);
  });
  test("a team can make someone an admin, but only its members", () => {
    const users = [{ id: "a", roleId: "viewer" }];
    expect(leavesNoAdmin({ roles, users, teams: [team("lead", "a")] })).toBe(false);
    expect(leavesNoAdmin({ roles, users, teams: [team("lead", "gone")] })).toBe(true);
    expect(leavesNoAdmin({ roles, users, teams: [team(null, "a")] })).toBe(true);
  });
  test("a role that is gone gives nothing", () => {
    const users = [{ id: "a", roleId: "lead" }];
    expect(leavesNoAdmin({ roles: [viewer], users, teams: [] })).toBe(true);
  });
});

test("adminThroughTeam leaves out people who are admins anyway", () => {
  const users = [
    { id: "a", roleId: "owner" },
    { id: "b", roleId: "viewer" },
  ];
  const staff = { roles, users, teams: [team("lead", "a", "b")] };
  expect(users.map((user) => adminThroughTeam(staff, user))).toEqual([false, true]);
});

test("a role in words", () => {
  expect(roles.map(accessLevel)).toEqual(["Admin", "Admin", "Can view"]);
  expect(accessLevel(role("billing", ["billing"]))).toBe("Limited");
  expect(alsoCovers(lead)).toBe("Everything");
  expect(alsoCovers(viewer)).toBe("Nothing more");
  expect(alsoCovers(role("ops", ["edit", "audit", "webhooks"]))).toBe("Webhooks, Audit logs");
});
