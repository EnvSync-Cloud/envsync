import type { AiUsageRecord, OrgAiGateway } from "@/api/byok-agent.api";
import { providerLabel } from "@/pages/AiProviders/ai-providers-catalog";
import { compactCapLabel } from "@/pages/AiProviders/ai-providers-routing";

export type DerivedPolicy = {
  id: string;
  name: string;
  provider: string;
  providerLabel: string;
  sourceLabel: string;
  budgetLabel: string;
  budgetReset: string;
  models: string[];
  records: AiUsageRecord[];
};

export function policiesFromGateways(
  gateways: OrgAiGateway[],
  records: AiUsageRecord[],
): DerivedPolicy[] {
  return gateways.map((gateway) => ({
    id: gateway.id,
    name: gateway.name,
    provider: gateway.provider,
    providerLabel: providerLabel(gateway.provider),
    sourceLabel: "Organization",
    budgetLabel: compactCapLabel(gateway.daily_spend_cap),
    budgetReset: "1d",
    models: gateway.allowed_models,
    records: records.filter((row) => row.gateway_id === gateway.id),
  }));
}

export function filterPolicies(policies: DerivedPolicy[], query: string): DerivedPolicy[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return policies;
  return policies.filter((policy) => {
    const haystack = [
      policy.name,
      policy.provider,
      policy.providerLabel,
      policy.sourceLabel,
      ...policy.models,
    ].join(" ").toLowerCase();
    return haystack.includes(needle);
  });
}

const REASON_LABELS: Record<string, string> = {
  spend_cap_exceeded: "Daily spend cap exceeded",
  daily_spend_cap_exceeded: "Daily spend cap exceeded",
  spend_cap_missing: "Daily spend cap required",
  daily_spend_cap_required: "Daily spend cap required",
  model_price_missing: "Model price missing",
  price_missing: "Model price missing",
  permission_denied: "Permission denied",
  model_not_allowed: "Model not allowed",
  gateway_not_found: "Gateway not found",
};

export function accessLogStatusLabel(record: Pick<AiUsageRecord, "status" | "decision_reason">): string {
  const reason = record.decision_reason?.trim() ?? "";
  if (reason && REASON_LABELS[reason]) return REASON_LABELS[reason];
  if (reason) return reason.replace(/_/g, " ");
  if (record.status === "ok") return "Allowed";
  if (record.status === "denied") return "Denied";
  return record.status || "Unknown";
}

export function accessLogTone(record: Pick<AiUsageRecord, "status" | "decision_reason">): "ok" | "denied" | "warning" {
  const reason = record.decision_reason ?? "";
  if (
    record.status === "denied"
    || reason === "spend_cap_exceeded"
    || reason === "daily_spend_cap_exceeded"
  ) {
    return "denied";
  }
  if (record.status === "error" || reason) return "warning";
  return "ok";
}

export function accessLogTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toISOString().replace("T", " ").slice(0, 19);
}

export function tokenTotal(record: Pick<AiUsageRecord, "input_tokens" | "output_tokens">): number {
  return record.input_tokens + record.output_tokens;
}

export const POLICY_PERSISTENCE_NOTE =
  "Policies are derived from connected providers. Name, models, and daily spend cap save to the gateway. Token limits, prompt capture, and PII redaction are not stored yet.";
