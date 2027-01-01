import { expect, test } from "bun:test";

import { oncePerRequest, useSessionRequestForTests } from "./session.server";

test("parallel reads in one request share one lookup", async () => {
  const request = new Request("https://app.test/one");
  let loads = 0;
  let release: (value: string) => void = () => {};
  const load = () => {
    loads += 1;
    return new Promise<string>((resolve) => {
      release = resolve;
    });
  };
  const first = oncePerRequest(request, "session", load);
  const second = oncePerRequest(request, "session", load);
  expect(second).toBe(first);
  expect(loads).toBe(1);
  release("row");
  expect(await first).toBe("row");
  expect(await second).toBe("row");
  expect(
    await oncePerRequest(request, "session", async () => {
      loads += 1;
      return "next";
    }),
  ).toBe("next");
  expect(loads).toBe(2);
});

test("a different request does not await the first request's read", async () => {
  const requestA = new Request("https://app.test/a");
  const requestB = new Request("https://app.test/b");
  let release: (value: string) => void = () => {};
  const first = oncePerRequest(
    requestA,
    "session",
    () =>
      new Promise<string>((resolve) => {
        release = resolve;
      }),
  );
  expect(await oncePerRequest(requestB, "session", async () => "b")).toBe("b");
  release("a");
  expect(await first).toBe("a");
});

test("without a request each read runs on its own", async () => {
  useSessionRequestForTests(null);
  try {
    let loads = 0;
    const load = async () => ++loads;
    expect(await oncePerRequest(null, "session", load)).toBe(1);
    expect(await oncePerRequest(null, "session", load)).toBe(2);
  } finally {
    useSessionRequestForTests();
  }
});
