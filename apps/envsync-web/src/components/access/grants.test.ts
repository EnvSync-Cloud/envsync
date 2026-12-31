import { describe, expect, test } from "bun:test";

import { foldGrants, type Grant, whoGetsIn } from "./grants";

describe("foldGrants", () => {
  test("shows the highest of several levels in one place, and keeps them all", () => {
    const lines = [
      { subject_type: "user", subject_id: "a", relation: "admin" },
      { subject_type: "user", subject_id: "a", relation: "viewer" },
      { subject_type: "team", subject_id: "a", relation: "editor" },
    ] as const;
    expect(foldGrants(lines, "env-1")).toEqual([
      { type: "user", subject: "a", env: "env-1", level: "admin", stored: ["admin", "viewer"] },
      { type: "team", subject: "a", env: "env-1", level: "editor", stored: ["editor"] },
    ]);
  });
});

describe("whoGetsIn", () => {
  const grant = (part: Partial<Grant>): Grant => ({
    type: "user",
    subject: "ann",
    env: null,
    level: "viewer",
    stored: ["viewer"],
    ...part,
  });
  const teams = [{ id: "t1", name: "Checkout", roleId: null, members: ["ann"] }];
  const members = [
    { id: "ann", roleLevel: null },
    { id: "bob", roleLevel: "admin" as const },
    { id: "cy", roleLevel: null },
  ];

  test("takes the highest level that covers the whole project", () => {
    const grants = [grant({}), grant({ type: "team", subject: "t1", level: "editor" })];
    const [ann, bob, cy] = whoGetsIn(members, grants, teams);
    expect(ann).toEqual({
      id: "ann",
      level: "editor",
      sources: [
        { level: "viewer", from: "A direct grant" },
        { level: "editor", from: "Team Checkout" },
      ],
    });
    expect(bob?.sources).toEqual([{ level: "admin", from: "Their role" }]);
    expect(cy).toEqual({ id: "cy", level: null, sources: [] });
  });

  test("says that a role can also come from a team", () => {
    const withRole = teams.map((team) => ({ ...team, roleId: "role-1" }));
    const [ann] = whoGetsIn([{ id: "ann", roleLevel: "editor" }], [], withRole);
    expect(ann?.sources).toEqual([{ level: "editor", from: "Their role or a team's role" }]);
  });

  test("a grant for one environment doesn't count as access to the project", () => {
    const [ann] = whoGetsIn(members, [grant({ env: "env-1", level: "admin" })], teams);
    expect(ann?.level).toBeNull();
    expect(ann?.sources).toEqual([{ level: "admin", from: "A direct grant", env: "env-1" }]);
  });
});
