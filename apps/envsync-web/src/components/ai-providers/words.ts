import type { Named, Policy, Provider } from "@/data/ai-providers.functions";
import { formatNumber } from "@/lib/format";

export const dollars = (value: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value && value < 0.1 ? 3 : 2,
  }).format(value);
export const round = (value: number) => dollars(value).replace(".00", "");

export const RESETS = [
  { value: "1", label: "Every day" },
  { value: "7", label: "Every 7 days" },
  { value: "30", label: "Every 30 days" },
];
const PERIODS: Record<number, string> = { 1: "a day", 7: "a week", 30: "a month" };
const period = (days: number) => PERIODS[days] ?? `every ${days} days`;

export const isFull = ({ spent, limit }: Provider) => spent >= limit;

export function limitsOf({ budget, tokens }: Policy) {
  return [
    budget.together !== null && `${round(budget.together)} together ${period(budget.days)}`,
    budget.each !== null && `${round(budget.each)} each ${period(budget.days)}`,
    tokens.together !== null && `${formatNumber(tokens.together)} tokens together ${period(tokens.days)}`,
    tokens.each !== null && `${formatNumber(tokens.each)} tokens each ${period(tokens.days)}`,
  ]
    .filter(Boolean)
    .join(", ");
}

export function audienceOf({ scope, ids }: Policy, roles: Named[], agents: Named[]) {
  if (scope === "all") return "Everyone";
  const known = scope === "roles" ? roles : agents;
  return known.filter(({ id }) => ids.includes(id)).map(({ name }) => name).join(", ") || "Nobody";
}

/** Why a call got no answer. */
const REASONS: Record<string, string> = {
  auth_group_denied: "Another role is needed",
  step_up_required: "Not confirmed with a code",
  spend_cap_exceeded: "Over the daily limit",
  price_missing: "The model has no price",
  model_not_allowed: "The model isn't allowed",
  permission_denied: "Not allowed to use models",
  pii_detected: "Private details in it",
  upstream_401: "The key was refused",
  upstream_429: "Too many calls",
  stream_incomplete: "It broke off",
};
export const reasonOf = (reason: string | null) => REASONS[reason ?? ""] ?? "It didn't work";
