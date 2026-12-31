import { expect, test } from "bun:test";

import { environmentNameProblem, projectNameProblem } from "./names";

test("a project name follows the same rules as the CLI", () => {
  expect(projectNameProblem("  Core Platform ", [])).toBeNull();
  expect(projectNameProblem("-core", [])).toStartWith("Use letters");
  expect(projectNameProblem("a", [])).toStartWith("Use at least");
});

test("a name can be taken in any case, but not by itself", () => {
  const named = [{ id: "1", name: "Staging" }];
  expect(environmentNameProblem("staging", named)).toContain("already");
  expect(environmentNameProblem("staging", named, "1")).toBeNull();
  expect(projectNameProblem("STAGING", named)).toContain("already");
});
