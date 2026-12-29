import { describe, expect, test } from "bun:test";

import { checkChain, type Receipt } from "./receipt-chain";
import { sha256 } from "./sha256";

const receipt = (id: string): Receipt => ({
  id,
  at: "2026-01-12T11:38:00.000Z",
  action: "inject",
  org: "kettle",
  who: "Agent",
  details: `line ${id}`,
});

describe("sha256", () => {
  test.each(["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "é→🔑".repeat(40)])(
    "matches Bun's own hash for %p",
    (text) => {
      expect(sha256(text)).toBe(new Bun.CryptoHasher("sha256").update(text).digest("hex"));
    },
  );
});

describe("checkChain", () => {
  const entries = ["a", "b", "c", "d"].map(receipt);

  test("holds when nothing was edited", () => {
    expect(checkChain(entries).map(({ holds }) => holds)).toEqual([true, true, true, true]);
  });

  test("an edit breaks that line and every later one", () => {
    const holds = checkChain(entries, { b: "something else" }).map((entry) => entry.holds);
    expect(holds).toEqual([true, false, false, false]);
  });
});
