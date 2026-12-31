import { describe, expect, test } from "bun:test";

import { changedKeys } from "./changed-keys";

const now = new Map([
  ["SAME", "1"],
  ["PORT", "80"],
  ["NEW", "x"],
]);
const then = new Map([
  ["SAME", "1"],
  ["PORT", "8080"],
  ["GONE", ""],
]);

describe("changedKeys", () => {
  test("says what going back does to each key, in order of name", () => {
    expect(changedKeys(now, then, true)).toEqual([
      { key: "GONE", change: "CREATE", before: undefined, after: "" },
      { key: "NEW", change: "DELETE", before: "x", after: undefined },
      { key: "PORT", change: "UPDATE", before: "80", after: "8080" },
    ]);
  });

  test("leaves the values out for secrets", () => {
    expect(JSON.stringify(changedKeys(now, then, false))).not.toContain("8080");
  });

  test("finds nothing between two equal moments", () => {
    expect(changedKeys(now, new Map(now), true)).toEqual([]);
  });
});
