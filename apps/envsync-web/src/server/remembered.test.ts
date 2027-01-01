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

test("does not share an answer that is still in flight", async () => {
  let release: (value: string) => void = () => {};
  let calls = 0;
  const first = remembered("flight", "approved", () => {
    calls += 1;
    return new Promise<string>((resolve) => {
      release = resolve;
    });
  });
  const second = remembered("flight", "approved", async () => {
    calls += 1;
    return "fresh";
  });
  expect(await second).toBe("fresh");
  expect(calls).toBe(2);
  release("stale");
  expect(await first).toBe("stale");
  expect(await remembered("flight", "approved", async () => "later")).toBe("stale");
  expect(calls).toBe(2);
});

test("a dead in-flight ask is not the next request's answer", async () => {
  let rejectFirst: (error: Error) => void = () => {};
  const first = remembered(
    "dead",
    "approved",
    () =>
      new Promise<string>((_, reject) => {
        rejectFirst = reject;
      }),
  );
  expect(await remembered("dead", "approved", async () => "ok")).toBe("ok");
  rejectFirst(
    new Error("This promise was created by a request that has since ended, so it can never settle."),
  );
  await expect(first).rejects.toThrow(/never settle/);
  let calls = 0;
  expect(
    await remembered("dead", "approved", async () => {
      calls += 1;
      return "again";
    }),
  ).toBe("ok");
  expect(calls).toBe(0);
});

test("a change during the read does not keep that answer", async () => {
  let release: (value: number) => void = () => {};
  const first = remembered(
    "mid",
    "x",
    () =>
      new Promise<number>((resolve) => {
        release = resolve;
      }),
  );
  forgetAfter("mid", "PUT", "/api/env/single");
  release(1);
  expect(await first).toBe(1);
  expect(await remembered("mid", "x", async () => 2)).toBe(2);
});
