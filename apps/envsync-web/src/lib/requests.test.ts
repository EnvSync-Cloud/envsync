import { expect, test } from "bun:test";

import { promotionOf, viewItems } from "./requests";

const variable = (key: string, operation: "CREATE" | "UPDATE", before: string | null, after: string) =>
  ({ kind: "variables", key, operation, before, after }) as const;
const secret = (key: string, operation: "CREATE" | "UPDATE") =>
  ({ kind: "secrets", key, operation, before: null, after: null }) as const;

test("a promotion shows what it would really do", () => {
  const items = [
    variable("NEW", "UPDATE", null, "1"),
    variable("SAME", "UPDATE", null, "1"),
    variable("OLD", "UPDATE", null, "2"),
    secret("TOKEN", "UPDATE"),
  ];
  const live = { variables: { SAME: "1", OLD: "1" }, secrets: [] };
  const seen = viewItems(items, true, live);
  expect(seen.map(({ operation, before, same }) => [operation, before, same])).toEqual([
    ["CREATE", null, false],
    ["UPDATE", "1", true],
    ["UPDATE", "1", false],
    ["CREATE", null, false],
  ]);
});

test("a written request says when the environment has moved on", () => {
  const items = [
    variable("A", "UPDATE", "1", "2"),
    variable("B", "UPDATE", "1", "2"),
    secret("NEW", "CREATE"),
    secret("GONE", "UPDATE"),
  ];
  const seen = viewItems(items, false, { variables: { A: "1", B: "9" }, secrets: ["NEW"] });
  expect(seen.map(({ drifted }) => drifted)).toEqual([false, true, true, true]);
  expect(seen[1]!.before).toBe("9");
  expect(viewItems(items, false, null).some(({ drifted }) => drifted)).toBe(false);
});

test("promotionOf skips equal variables and marks keys of the other kind", () => {
  const from = {
    variables: [{ key: "SAME", value: "1" }, { key: "NEW", value: "1" }, { key: "OLD", value: "2" }],
    secrets: [{ key: "TOKEN" }, { key: "MIXED" }],
  };
  const to = {
    variables: [{ key: "SAME", value: "1" }, { key: "OLD", value: "1" }, { key: "MIXED", value: "1" }],
    secrets: [{ key: "TOKEN" }],
  };
  expect(promotionOf(from, to)).toEqual([
    { kind: "secrets", key: "TOKEN", operation: "UPDATE", clash: false },
    { kind: "secrets", key: "MIXED", operation: "CREATE", clash: true },
    { kind: "variables", key: "NEW", operation: "CREATE", clash: false },
    { kind: "variables", key: "OLD", operation: "UPDATE", clash: false },
  ]);
});
