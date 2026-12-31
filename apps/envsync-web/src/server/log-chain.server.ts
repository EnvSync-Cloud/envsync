import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";

export type LogRow = {
  id: string;
  action: string;
  org_id: string;
  user_id: string;
  details: string;
  message: string;
  created_at: string;
  previous_hash?: string | null;
  entry_hash?: string | null;
};

const FIRST = "0".repeat(64);
/** Lines written at the same moment can build on the same one, so the last few may come out of order. */
const EDGE = 20;

const hashOf = ({ previous_hash, created_at, action, org_id, user_id, details }: LogRow) =>
  createHash("sha256")
    .update([previous_hash, new Date(created_at).toISOString(), action, org_id, user_id, details].join(""))
    .digest("hex");

/**
 * Counts the lines that were changed, and the ones whose line before is gone. `rows` go from new to old.
 * When the log doesn't reach back to its first line, the oldest rows build on lines that aren't here.
 */
export function checkChain(rows: readonly LogRow[]) {
  const signed = rows.filter((row) => row.entry_hash);
  const hashes = new Set([FIRST, ...signed.map((row) => row.entry_hash)]);
  const whole = signed.some((row) => row.previous_hash === FIRST);
  const known = whole ? signed : signed.slice(0, -EDGE);
  return {
    changed: signed.filter((row) => hashOf(row) !== row.entry_hash).length,
    missing: known.filter((row) => !hashes.has(row.previous_hash!)).length,
  };
}
