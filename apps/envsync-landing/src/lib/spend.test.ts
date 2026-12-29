import { expect, test } from "bun:test";

import { spendingFor, stopStep, timeOf } from "./spend";

test("a normal day stays under the default limit", () => {
  expect(stopStep(spendingFor("normal"), 40)).toBeNull();
});

test("a loop reaches the limit after it starts, at the exact cost", () => {
  const totals = spendingFor("loop");
  const stop = stopStep(totals, 40)!;
  expect(stop).toBeGreaterThan(28);
  const before = Math.floor(stop);
  const cost = totals[before] + (totals[before + 1] - totals[before]) * (stop - before);
  expect(cost).toBeCloseTo(40);
});

test("times read as a clock", () => {
  expect([0, 28.5, 48].map(timeOf)).toEqual(["00:00", "14:15", "24:00"]);
});
