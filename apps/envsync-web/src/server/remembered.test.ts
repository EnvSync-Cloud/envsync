import { expect, test } from "bun:test";

import { forgetAfter, remembered } from "./remembered.server";

const counter = () => {
  let asked = 0;
  return async () => ++asked;
};

test("asks once per session, and again after a while", async () => {
  const ask = counter();
  expect(await remembered("a", "x", ask, 0)).toBe(1);
  expect(await remembered("a", "x", ask, 1_000)).toBe(1);
  expect(await remembered("b", "x", ask, 1_000)).toBe(2);
  expect(await remembered("a", "x", ask, 3_600_000)).toBe(3);
});

test("forgets after a change, not after a read", async () => {
  const ask = counter();
  await remembered("c", "x", ask);
  forgetAfter("c", "POST", "/api/env");
  expect(await remembered("c", "x", ask)).toBe(1);
  forgetAfter("c", "PUT", "/api/env/single");
  expect(await remembered("c", "x", ask)).toBe(2);
  forgetAfter("c", "POST", "/api/env/rollback/pit");
  expect(await remembered("c", "x", ask)).toBe(3);
});

test("doesn't keep a failure", async () => {
  await remembered("d", "x", () => Promise.reject(new Error("no"))).catch(() => {});
  expect(await remembered("d", "x", async () => "yes")).toBe("yes");
});
