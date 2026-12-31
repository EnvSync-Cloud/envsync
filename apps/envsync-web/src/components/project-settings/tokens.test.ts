import { describe, expect, test } from "bun:test";

import { foldTokens, type TokenRecord } from "./tokens";

const now = Date.parse("2030-01-10T12:00:00Z");
const record = (id: string, part: Partial<TokenRecord> = {}): TokenRecord => ({
  id,
  name: "CI",
  write: false,
  scopes: [{ env: null, path: "/" }],
  replaces: null,
  graceUntil: null,
  expiresAt: "2030-03-01T00:00:00Z",
  lastUsed: null,
  createdAt: "2030-01-01T00:00:00Z",
  ...part,
});

describe("foldTokens", () => {
  test("a rotated token stays one row, with the old value in its overlap", () => {
    const [token, ...rest] = foldTokens(
      [
        record("new", { replaces: "old", createdAt: "2030-01-10T00:00:00Z" }),
        record("old", { graceUntil: "2030-01-11T00:00:00Z", lastUsed: "2030-01-09T00:00:00Z" }),
      ],
      now,
    );
    expect(rest).toEqual([]);
    expect(token).toMatchObject({
      id: "new",
      state: "rotating",
      overlapUntil: "2030-01-11T00:00:00Z",
      lastUsed: "2030-01-09T00:00:00Z",
      older: ["old"],
    });
  });

  test("is active again once the overlap is over, and keeps every value from before", () => {
    const [token] = foldTokens(
      [
        record("first", { graceUntil: "2030-01-05T00:00:00Z" }),
        record("second", { replaces: "first", graceUntil: "2030-01-09T00:00:00Z" }),
        record("third", { replaces: "second" }),
      ],
      now,
    );
    expect(token).toMatchObject({ id: "third", state: "active", overlapUntil: null, older: ["second", "first"] });
  });

  test("a value whose replacement was deleted ends with its overlap", () => {
    const ending = (graceUntil: string) => foldTokens([record("old", { graceUntil })], now)[0];
    expect(ending("2030-01-11T00:00:00Z")).toMatchObject({ state: "rotating", expiresAt: "2030-01-11T00:00:00Z" });
    expect(ending("2030-01-09T00:00:00Z")).toMatchObject({ state: "expired", overlapUntil: null });
  });

  test("shows the newest first, and says when one has expired", () => {
    const tokens = foldTokens(
      [record("a", { expiresAt: "2030-01-02T00:00:00Z" }), record("b", { createdAt: "2030-01-03T00:00:00Z" })],
      now,
    );
    expect(tokens.map(({ id, state }) => [id, state])).toEqual([
      ["b", "active"],
      ["a", "expired"],
    ]);
  });
});
