import { expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

mock.module("@tanstack/react-start/server-only", () => ({}));
const { checkChain } = await import("./log-chain.server");

function log(length: number) {
  let previous_hash = "0".repeat(64);
  const rows = Array.from({ length }, (_, index) => {
    const created_at = new Date(Date.UTC(2030, 0, 1, 0, index)).toISOString();
    const row = { id: `${index}`, action: "env_updated", org_id: "o", user_id: "u", details: "{}", message: "", created_at };
    const entry_hash = createHash("sha256")
      .update(`${previous_hash}${created_at}${row.action}ou{}`)
      .digest("hex");
    const full = { ...row, previous_hash, entry_hash };
    previous_hash = entry_hash;
    return full;
  });
  return rows.reverse();
}

test("an untouched log is fine", () => {
  expect(checkChain(log(50))).toEqual({ changed: 0, missing: 0 });
});

test("notices a changed line", () => {
  const rows = log(50);
  rows[10]!.details = '{"key":"OTHER"}';
  expect(checkChain(rows)).toEqual({ changed: 1, missing: 0 });
});

test("notices a deleted line", () => {
  const rows = log(50);
  rows.splice(10, 1);
  expect(checkChain(rows)).toEqual({ changed: 0, missing: 1 });
});

test("a log that was cut off at its old end is fine", () => {
  expect(checkChain(log(80).slice(0, 50))).toEqual({ changed: 0, missing: 0 });
});
