import { expect, test } from "bun:test";

import { applyChanges, cookieChanges, cookieHeader, readCookies } from "./cookies.server";

test("a new value beats the removals sent beside it", () => {
  const set = "refresh_token=new; Path=/api; HttpOnly; Max-Age=600";
  const gone = "refresh_token=; Path=/; Max-Age=0";
  for (const lines of [
    [gone, set],
    [set, gone],
  ]) {
    expect(applyChanges({ refresh_token: "old" }, cookieChanges(lines))).toEqual({
      refresh_token: "new",
    });
  }
});

test("a removed cookie goes and the others stay", () => {
  const changes = cookieChanges(["access_token=; Max-Age=0; Path=/api"]);
  expect(applyChanges({ access_token: "a", envsync_csrf: "b" }, changes)).toEqual({
    envsync_csrf: "b",
  });
});

test("values keep their own equals signs", () => {
  const jar = readCookies("a=1; b=x==; bad");
  expect(jar).toEqual({ a: "1", b: "x==" });
  expect(cookieHeader(jar)).toBe("a=1; b=x==");
});
