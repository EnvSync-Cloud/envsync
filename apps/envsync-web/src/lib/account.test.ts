import { describe, expect, test } from "bun:test";

import { isEmail, passwordProblem } from "./account";

test("isEmail wants a name, an @ and a domain", () => {
  expect(isEmail(" ada@example.com ")).toBe(true);
  for (const text of ["", "ada", "ada@example", "a da@example.com"]) expect(isEmail(text)).toBe(false);
});

describe("passwordProblem", () => {
  test("counts down to eight characters", () => {
    expect(passwordProblem("")).toBe("8 more characters to go.");
    expect(passwordProblem("Abc1!xy")).toBe("1 more character to go.");
  });
  test("names what is missing", () => {
    expect(passwordProblem("abcdefg1!")).toBe("Add a capital letter.");
    expect(passwordProblem("abcdefgh")).toBe(
      "Add a capital letter, a number and a symbol, such as ! or ?.",
    );
  });
  test("refuses a symbol the API doesn't count", () => {
    expect(passwordProblem("Abcdefg1_")).toBe("Add a symbol, such as ! or ?.");
    expect(passwordProblem("Abcdefg1!")).toBeNull();
  });
});
