import { expect, test } from "bun:test";

import { MODEL_USE } from "@/content/dashboard";

import { spendingFor, stopStep, sumBy, timeOf } from "./spend";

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

test("every split of the bill adds up to the same total", () => {
  const total = (field: "model" | "caller" | "project") =>
    sumBy(MODEL_USE, field).reduce((sum, { cost }) => sum + cost, 0);
  expect(total("caller")).toBeCloseTo(total("model"));
  expect(total("project")).toBeCloseTo(total("model"));
});

test("a split joins what belongs together and puts the most expensive first", () => {
  const sums = sumBy(MODEL_USE, "project");
  expect(sums.map(({ name }) => name)).toEqual(["storefront", "billing-api"]);
  expect(sums[0].calls).toBe(1850);
});
