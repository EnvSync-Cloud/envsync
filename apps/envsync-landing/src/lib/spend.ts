export const STEPS = 48;
const LOOP_STARTS = 28;
const LOOP_COST = 7.4;

export type DayKind = "normal" | "loop";

/** Total dollars spent by each half hour. Busy in the afternoon, quiet at night. */
export function spendingFor(day: DayKind): number[] {
  const totals = [0];
  let total = 0;
  for (let step = 0; step < STEPS; step++) {
    const busy = Math.max(0, Math.sin(((step - 12) / 36) * Math.PI));
    total += 0.1 + busy * 1.05;
    if (day === "loop" && step >= LOOP_STARTS) total += LOOP_COST;
    totals.push(Math.round(total * 100) / 100);
  }
  return totals;
}

/** The step at which the limit is reached, between two half hours if need be. */
export function stopStep(totals: number[], limit: number): number | null {
  const at = totals.findIndex((total) => total >= limit);
  if (at < 1) return null;
  return at - 1 + (limit - totals[at - 1]) / (totals[at] - totals[at - 1]);
}

export function timeOf(step: number) {
  const minutes = Math.floor(step * 30);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/** Calls and cost added up by one of the fields, the most expensive first. */
export function sumBy<Field extends string>(
  uses: readonly (Record<Field, string> & { calls: number; cost: number })[],
  field: Field,
) {
  const sums = new Map<string, { name: string; calls: number; cost: number }>();
  for (const use of uses) {
    const name = use[field];
    const sum = sums.get(name) ?? { name, calls: 0, cost: 0 };
    sums.set(name, { name, calls: sum.calls + use.calls, cost: sum.cost + use.cost });
  }
  return [...sums.values()].sort((a, b) => b.cost - a.cost);
}
