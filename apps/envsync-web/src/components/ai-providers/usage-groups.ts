import type { Call, UsageDay } from "@/data/ai-providers.functions";
import { DAY } from "@/lib/format";

export type GroupBy = "model" | "day" | "who" | "project";
export type UsageRow = { id: string; calls: number; tokens: number; cost: number };

/** Every UTC day up to `now`, oldest first, also those without a call. */
export function daysUpTo(now: number, length: number, days: UsageDay[]): UsageDay[] {
  return Array.from({ length }, (_, index) => {
    const day = new Date(now - (length - 1 - index) * DAY).toISOString().slice(0, 10);
    return days.find((one) => one.day === day) ?? { day, calls: 0, tokens: 0, cost: 0 };
  });
}

/** Calls since a day, counted by what they have in common. The most expensive comes first. */
export function groupCalls(calls: Call[], by: Exclude<GroupBy, "day">, since: string): UsageRow[] {
  const rows = new Map<string, UsageRow>();
  for (const call of calls) {
    if (call.at < since) continue;
    const id = call[by] ?? "";
    const row = rows.get(id) ?? { id, calls: 0, tokens: 0, cost: 0 };
    row.calls += 1;
    row.tokens += call.tokensIn + call.tokensOut;
    row.cost += call.cost;
    rows.set(id, row);
  }
  return [...rows.values()].sort((a, b) => b.cost - a.cost);
}
