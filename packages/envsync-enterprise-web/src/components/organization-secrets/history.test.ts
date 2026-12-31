import { expect, test } from "bun:test";

import { type Edit, nameAt, undoTo, whatChanged } from "./history";

const edit = (revision: number, changes: Edit["field_changes"], value = false): Edit => ({
  id: `e${revision}`,
  revision,
  actor: "me",
  time: "",
  field_changes: changes,
  restores_value: value,
});
const name = (before: string, after: string) => ({ field: "name", before, after });
const note = (before: string, after: string) => ({ field: "description", before, after });

test("says what a change touched", () => {
  expect(whatChanged(edit(2, [name("A", "B"), note("", "x")], true))).toBe("Name, Note, Value changed");
  expect(whatChanged(edit(2, []))).toBe("Nothing changed");
  expect(whatChanged(edit(2, [{ ...name("B", "A"), rollback: true }]))).toBe("Went back");
});

test("undoes only the oldest change to each part, and that one last", () => {
  const edits = [edit(5, [name("C", "D")]), edit(4, [note("", "x")], true), edit(3, [name("B", "C")]), edit(2, [name("A", "B")])];
  expect(undoTo(edits, 4)).toEqual(["e5"]);
  expect(undoTo(edits, 2)).toEqual(["e4", "e3"]);
  expect(undoTo(edits, 1)).toEqual(["e4", "e2"]);
  expect(undoTo(edits, 5)).toEqual([]);
});

test("undoing in that order gives back the version asked for", () => {
  // Version 1: A, "", v1. A change that touches a part again must not win over the older one.
  const edits = [edit(3, [name("B", "C"), note("", "x")]), edit(2, [name("A", "B")], true)];
  const state: Record<string, string | null> = { name: "C", description: "x", value: "v2" };
  for (const id of undoTo(edits, 1)) {
    const undone = edits.find((one) => one.id === id)!;
    for (const { field, before } of undone.field_changes) state[field!] = before ?? null;
    if (undone.restores_value) state.value = "v1";
  }
  expect(state).toEqual({ name: "A", description: "", value: "v1" });
});

test("finds the name a version had", () => {
  const edits = [edit(4, [name("B", "C")]), edit(3, [note("", "x")]), edit(2, [name("A", "B")])];
  expect([1, 2, 3, 4].map((version) => nameAt(edits, version, "C"))).toEqual(["A", "B", "B", "C"]);
});
