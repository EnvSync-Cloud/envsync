import { expect, test } from "bun:test";

import type { Call } from "@/data/ai-providers.functions";

import { daysUpTo, groupCalls } from "./usage-groups";

const call = (at: string, model: string, cost: number): Call => ({
  id: at,
  who: "Ada",
  model,
  provider: "g1",
  project: null,
  tokensIn: 10,
  tokensOut: 5,
  cost,
  at,
  status: "ok",
  reason: null,
});

test("daysUpTo fills the days without a call", () => {
  const busy = { day: "2026-12-29", calls: 2, tokens: 30, cost: 1 };
  expect(daysUpTo(Date.parse("2026-12-30T01:00:00Z"), 3, [busy]).map((one) => [one.day, one.calls])).toEqual([
    ["2026-12-28", 0],
    ["2026-12-29", 2],
    ["2026-12-30", 0],
  ]);
});

test("groupCalls leaves out older calls and puts the dearest first", () => {
  const calls = [
    call("2026-12-30T10:00:00Z", "small", 1),
    call("2026-12-29T10:00:00Z", "big", 5),
    call("2026-12-28T10:00:00Z", "small", 2),
    call("2026-12-01T10:00:00Z", "small", 90),
  ];
  expect(groupCalls(calls, "model", "2026-12-28")).toEqual([
    { id: "big", calls: 1, tokens: 15, cost: 5 },
    { id: "small", calls: 2, tokens: 30, cost: 3 },
  ]);
});
