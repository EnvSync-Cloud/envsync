import { sha256 } from "./sha256";

export interface Receipt {
  id: string;
  /** An ISO time. Pages show it in UTC, so the built page and the browser agree. */
  at: string;
  action: string;
  org: string;
  who: string;
  details: string;
}

const NOTHING_BEFORE = "0".repeat(64);

const seal = (previous: string, entry: Receipt) =>
  sha256(previous + entry.at + entry.action + entry.org + entry.who + entry.details);

/** Each receipt's hash covers the one before it, so an edit breaks every line that follows. */
export function checkChain(entries: Receipt[], edits: Record<string, string> = {}) {
  let sealed = NOTHING_BEFORE;
  let now = NOTHING_BEFORE;
  return entries.map((entry) => {
    const details = edits[entry.id] ?? entry.details;
    sealed = seal(sealed, entry);
    now = seal(now, { ...entry, details });
    return { ...entry, details, sealed, now, holds: sealed === now };
  });
}

export const clock = (at: string) =>
  new Date(at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
