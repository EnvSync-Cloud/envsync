import { expect, test } from "bun:test";

import {
  cellInWords,
  compareKeys,
  keyProblem,
  nextSecretNames,
  rowInWords,
  secretNamesSlot,
  toKeyName,
  valueProblem,
} from "./keys";

const [dev, staging, production] = ["Dev", "Staging", "Production"].map((name) => ({ id: name, name }));
const keys = (values: Record<string, string | undefined>) =>
  Object.entries(values).map(([key, value]) => ({ key, value, at: "2026-01-01" }));

test("compareKeys groups equal values and finds what is missing", () => {
  const rows = compareKeys([
    { env: dev!, keys: keys({ B: "1", A: "x" }) },
    { env: staging!, keys: keys({ B: "2" }) },
    { env: production!, keys: keys({ B: "1", A: "x" }) },
  ]);
  expect(rows.map(({ key }) => key)).toEqual(["A", "B"]);
  const [a, b] = rows;
  expect(a!.missing).toEqual([staging!]);
  expect(a!.distinct).toBe(1);
  expect(b!.cells.map(({ group, joins }) => [group, joins])).toEqual([[0, false], [1, false], [0, false]]);
  expect(rowInWords(a!)).toBe("Missing in Staging");
  expect(rowInWords(b!)).toBe("2 values");
  expect(cellInWords(b!, 1)).toBe("Staging: a different value");
  expect(cellInWords(b!, 2)).toBe("Production: same as an earlier environment");
});

test("compareKeys claims nothing about values it wasn't given", () => {
  const [row] = compareKeys([
    { env: dev!, keys: keys({ A: undefined }) },
    { env: staging!, keys: keys({ A: undefined }) },
  ]);
  expect(row).toMatchObject({ distinct: 0, missing: [] });
  expect(row!.cells.every(({ group, joins }) => group === null && !joins)).toBe(true);
  expect(rowInWords(row!)).toBe("Set everywhere");
});

test("a secrets document is named by its project and environment, without values", () => {
  expect(secretNamesSlot("/projects/p1/secrets", "dev")).toBe("p1\ndev");
  expect(secretNamesSlot("/acme/projects/p1/secrets", "dev")).toBe("p1\ndev");
  expect(secretNamesSlot("/projects/p1/variables", "dev")).toBeNull();
  expect(secretNamesSlot("/projects/p1/secrets", null)).toBeNull();
  expect(nextSecretNames(["A"], [{ key: "B", operation: "CREATE" }, { key: "A", operation: "DELETE" }])).toEqual([
    "B",
  ]);
});

test("key names and values are checked", () => {
  expect(toKeyName("my-key name")).toBe("MY_KEY_NAME");
  expect(keyProblem("MY_KEY")).toBeNull();
  expect(keyProblem("1KEY")).toStartWith("Start with a letter");
  expect(keyProblem("K".repeat(256))).toBe("Keys stop at 255 characters.");
  expect(valueProblem(" ")).toBe("Give it a value.");
  expect(valueProblem("x".repeat(10_001))).toBe("Values stop at 10,000 characters.");
});
