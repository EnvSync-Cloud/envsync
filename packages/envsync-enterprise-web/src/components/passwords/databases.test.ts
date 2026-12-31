import { expect, test } from "bun:test";

import {
  type Database,
  type DatabaseForm,
  type Lease,
  leaseState,
  lengthOptions,
  limitOptions,
  needsPassword,
} from "./databases";

const now = Date.parse("2026-01-10T12:00:00.000Z");
const lease = (change: Partial<Lease>): Lease => ({
  id: "l",
  databaseId: "d",
  projectId: "p",
  who: "me",
  at: "2026-01-10T11:50:00.000Z",
  until: "2026-01-10T12:20:00.000Z",
  endedAt: null,
  ...change,
});

test("a password is running, ended early or ran out", () => {
  expect(leaseState(lease({}), now)).toBe("20 min left");
  expect(leaseState(lease({ endedAt: "2026-01-10T11:55:00.000Z" }), now)).toBe("Ended early");
  expect(leaseState(lease({ until: "2026-01-10T11:58:00.000Z" }), now)).toBe("Ran out");
  // Cleaned up a moment after its time.
  const cleaned = lease({ until: "2026-01-10T11:58:00.000Z", endedAt: "2026-01-10T11:58:30.000Z" });
  expect(leaseState(cleaned, now)).toBe("Ran out");
});

test("offers no length above the database's limit or an hour", () => {
  const values = (minutes: number) => lengthOptions({ minutes }).map(({ value }) => value);
  expect(values(30)).toEqual(["15", "30"]);
  expect(values(1440)).toEqual(["15", "30", "60"]);
  expect(values(5)).toEqual(["5"]);
});

test("keeps a limit set somewhere else", () => {
  expect(limitOptions(60)).toHaveLength(3);
  expect(limitOptions(1440).at(-1)).toEqual({ value: "1440", label: "24 hours" });
});

test("asks for the password again unless only the name changes", () => {
  const current: Database = {
    id: "d",
    name: "Shop",
    kind: "postgres",
    host: "db.internal",
    port: "5432",
    database: "shop",
    admin: "root",
    minutes: 60,
    ssl: true,
    on: true,
  };
  const form: DatabaseForm = { ...current, minutes: "60", password: "" };
  expect(needsPassword({ ...form, name: "Store" }, current)).toBe(false);
  expect(needsPassword({ ...form, host: " DB.internal " }, current)).toBe(false);
  expect(needsPassword({ ...form, port: "5433" }, current)).toBe(true);
  expect(needsPassword({ ...form, ssl: false }, current)).toBe(true);
});
