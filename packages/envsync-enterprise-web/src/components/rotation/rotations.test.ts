import { describe, expect, test } from "bun:test";

import { isAllowed, type Rule } from "../common/password-rules";
import {
  howOften,
  isLate,
  minutesInWords,
  nextInWords,
  overlapOptions,
  type Rotation,
  scheduleOptions,
  valuesOf,
} from "./rotations";

const now = Date.parse("2026-01-10T12:00:00Z");
const rotation = (change: Partial<Rotation>): Rotation => ({
  id: "r",
  projectId: "p",
  env: "e",
  key: "DATABASE_URL",
  engine: "postgres",
  schedule: "0 3 1 * *",
  overlap: 60,
  on: true,
  lastAt: null,
  nextAt: "2026-01-10T15:00:00Z",
  ...change,
});

describe("schedule", () => {
  test("names the ones we offer and shows any other as it is", () => {
    expect(howOften("0 3 1 */2 *")).toBe("Every 2 months");
    expect(howOften("15 4 * * 2,5")).toBe("15 4 * * 2,5");
  });

  test("keeps a value set elsewhere among the options", () => {
    expect(scheduleOptions("15 4 * * 2").at(-1)?.value).toBe("15 4 * * 2");
    expect(scheduleOptions("0 3 * * *")).toHaveLength(5);
    expect(overlapOptions(120).at(-1)).toEqual({ value: "120", label: "2 hours" });
  });

  test("says a length in whole units", () => {
    expect([1, 90, 180, 2880].map(minutesInWords)).toEqual(["1 minute", "90 minutes", "3 hours", "2 days"]);
  });
});

describe("next run", () => {
  test("in words", () => {
    expect(nextInWords(rotation({}), now)).toBe("in 3 hours");
    expect(nextInWords(rotation({ on: false }), now)).toBe("Paused");
    expect(nextInWords(rotation({ nextAt: "2026-01-10T11:59:00Z" }), now)).toBe("Now");
  });

  test("is late only when it is on and well past", () => {
    const past = "2026-01-10T11:00:00Z";
    expect(isLate(rotation({ nextAt: past }), now)).toBe(true);
    expect(isLate(rotation({ nextAt: past, on: false }), now)).toBe(false);
    expect(isLate(rotation({ nextAt: "2026-01-10T11:58:00Z" }), now)).toBe(false);
  });
});

test("each value stops when the rotation after it says", () => {
  const values = valuesOf(
    [
      { version: 1, created_at: "t1", actor: "scheduler" },
      { version: 3, created_at: "t3", actor: "scheduler" },
      { version: 2, created_at: "t2", actor: "ana" },
    ],
    [
      { rotated_at: "t3", old_credential_expires_at: "later", old_credential_revoked: false },
      { rotated_at: "t2", old_credential_expires_at: "before", old_credential_revoked: true },
    ],
  );
  expect(values).toEqual([
    { id: 3, at: "t3", by: null, until: null, stopped: false },
    { id: 2, at: "t2", by: "ana", until: "later", stopped: false },
    { id: 1, at: "t1", by: null, until: "before", stopped: true },
  ]);
});

test("a refusal wins, and nothing is allowed without a rule", () => {
  const rule = { id: "1", who: "me", action: "rotate", target: "r", allow: true } satisfies Rule;
  expect(isAllowed([], "me", "rotate", "r")).toBe(false);
  expect(isAllowed([rule], "me", "rotate", "r")).toBe(true);
  expect(isAllowed([rule], "me", "use", "r")).toBe(false);
  expect(isAllowed([rule, { ...rule, id: "2", allow: false }], "me", "rotate", "r")).toBe(false);
});
