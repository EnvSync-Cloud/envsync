import type { AiGatewayPolicy, AiUsageRecord, OrgAiGateway } from "@/api/byok-agent.api";
import { providerLabel } from "@/pages/AiProviders/ai-providers-catalog";
import { compactCapLabel } from "@/pages/AiProviders/ai-providers-routing";

export type PolicySourceOption = { id: string; name: string };

export type RoutePolicy = {
  id: string;
  gatewayId: string;
  name: string;
  description: string;
  enabled: boolean;
  provider: string;
  providerLabel: string;
  sourceScope: AiGatewayPolicy["source_scope"];
  sourceIds: string[];
  sourceLabel: string;
  budgetGroupLabel: string;
  budgetIndividualLabel: string;
  budgetReset: string;
  tokenGroupLabel: string;
  tokenIndividualLabel: string;
  tokenReset: string;
  models: string[];
  piiRedactionEnabled: boolean;
  piiRedactionMode: AiGatewayPolicy["pii_redaction_mode"];
  promptCaptureEnabled: boolean;
  promptCaptureRetentionDays: number;
  records: AiUsageRecord[];
};

export type PolicyDraft = {
  id: string | null;
  gatewayId: string;
  name: string;
  description: string;
  enabled: boolean;
  sourceScope: AiGatewayPolicy["source_scope"];
  sourceIds: string[];
  groupBudget: string;
  individualBudget: string;
  budgetResetDays: number;
  groupTokens: string;
  individualTokens: string;
  tokenResetDays: number;
  models: string;
  piiRedactionEnabled: boolean;
  piiRedactionMode: AiGatewayPolicy["pii_redaction_mode"];
  promptCaptureEnabled: boolean;
  promptCaptureRetentionDays: number;
};

export const RESET_DAY_OPTIONS = [1, 7, 30] as const;

export function resetLabel(days: number): string {
  return `${days}d`;
}

export function compactTokenLabel(value: number | null): string {
  if (value == null) return "—";
  if (value >= 1_000_000) {
    const shown = value / 1_000_000;
    return `${Number.isInteger(shown) ? shown : shown.toFixed(1)}M tokens`;
  }
  if (value >= 1_000) {
    const shown = value / 1_000;
    return `${Number.isInteger(shown) ? shown : shown.toFixed(1)}k tokens`;
  }
  return `${value} tokens`;
}

function moneyLabel(value: string | null): string {
  if (value == null || value.trim() === "") return "—";
  return compactCapLabel(value).replace(/\/d cap$/, "").replace(/ cap$/, "") || "—";
}

export function sourceLabelFor(
  policy: Pick<AiGatewayPolicy, "source_scope" | "source_ids">,
  roles: PolicySourceOption[],
  agents: PolicySourceOption[],
): string {
  if (policy.source_scope === "all") return "All sources";
  const pool = policy.source_scope === "roles" ? roles : agents;
  const names = policy.source_ids
    .map((id) => pool.find((row) => row.id === id)?.name ?? id)
    .filter(Boolean);
  if (names.length === 0) return policy.source_scope === "roles" ? "Roles" : "Agents";
  if (names.length <= 2) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

export function routePoliciesFromApi(input: {
  policies: AiGatewayPolicy[];
  gateways: OrgAiGateway[];
  records: AiUsageRecord[];
  roles?: PolicySourceOption[];
  agents?: PolicySourceOption[];
}): RoutePolicy[] {
  const roles = input.roles ?? [];
  const agents = input.agents ?? [];
  return input.policies.map((policy) => {
    const gateway = input.gateways.find((row) => row.id === policy.gateway_id);
    return {
      id: policy.id,
      gatewayId: policy.gateway_id,
      name: policy.name,
      description: policy.description ?? "",
      enabled: policy.enabled,
      provider: gateway?.provider ?? "",
      providerLabel: providerLabel(gateway?.provider ?? policy.name),
      sourceScope: policy.source_scope,
      sourceIds: policy.source_ids,
      sourceLabel: sourceLabelFor(policy, roles, agents),
      budgetGroupLabel: moneyLabel(policy.group_budget_limit),
      budgetIndividualLabel: moneyLabel(policy.individual_budget_limit),
      budgetReset: resetLabel(policy.budget_reset_days),
      tokenGroupLabel: compactTokenLabel(policy.group_token_limit),
      tokenIndividualLabel: compactTokenLabel(policy.individual_token_limit),
      tokenReset: resetLabel(policy.token_reset_days),
      models: policy.allowed_models,
      piiRedactionEnabled: policy.pii_redaction_enabled,
      piiRedactionMode: policy.pii_redaction_mode,
      promptCaptureEnabled: policy.prompt_capture_enabled,
      promptCaptureRetentionDays: policy.prompt_capture_retention_days,
      records: input.records.filter((row) => row.gateway_id === policy.gateway_id),
    };
  });
}

export function filterPolicies(policies: RoutePolicy[], query: string): RoutePolicy[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return policies;
  return policies.filter((policy) => {
    const haystack = [
      policy.name,
      policy.description,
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
  budget_limit_exceeded: "Budget limit exceeded",
  token_limit_exceeded: "Token limit exceeded",
  pii_detected: "PII blocked",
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
    || reason === "budget_limit_exceeded"
    || reason === "token_limit_exceeded"
    || reason === "pii_detected"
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

export function emptyPolicyDraft(gateway?: OrgAiGateway | null): PolicyDraft {
  return {
    id: null,
    gatewayId: gateway?.id ?? "",
    name: "",
    description: "",
    enabled: true,
    sourceScope: "all",
    sourceIds: [],
    groupBudget: "",
    individualBudget: "",
    budgetResetDays: 30,
    groupTokens: "",
    individualTokens: "",
    tokenResetDays: 1,
    models: gateway?.allowed_models.join(", ") ?? "",
    piiRedactionEnabled: false,
    piiRedactionMode: "redact",
    promptCaptureEnabled: false,
    promptCaptureRetentionDays: 30,
  };
}

export function draftFromPolicy(policy: AiGatewayPolicy, gateway?: OrgAiGateway | null): PolicyDraft {
  return {
    id: policy.id,
    gatewayId: policy.gateway_id,
    name: policy.name,
    description: policy.description ?? "",
    enabled: policy.enabled,
    sourceScope: policy.source_scope,
    sourceIds: policy.source_ids,
    groupBudget: policy.group_budget_limit ?? "",
    individualBudget: policy.individual_budget_limit ?? "",
    budgetResetDays: policy.budget_reset_days,
    groupTokens: policy.group_token_limit == null ? "" : String(policy.group_token_limit),
    individualTokens: policy.individual_token_limit == null ? "" : String(policy.individual_token_limit),
    tokenResetDays: policy.token_reset_days,
    models: policy.allowed_models.join(", ") || gateway?.allowed_models.join(", ") || "",
    piiRedactionEnabled: policy.pii_redaction_enabled,
    piiRedactionMode: policy.pii_redaction_mode,
    promptCaptureEnabled: policy.prompt_capture_enabled,
    promptCaptureRetentionDays: policy.prompt_capture_retention_days,
  };
}

function parseOptionalNumber(value: string): number | null {
  const text = value.trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : Number.NaN;
}

function parseOptionalInt(value: string): number | null {
  const n = parseOptionalNumber(value);
  if (n == null) return null;
  if (!Number.isInteger(n)) return Number.NaN;
  return n;
}

export type PolicyWriteResult =
  | {
    ok: true;
    body: {
      gateway_id: string;
      name: string;
      description: string | null;
      enabled: boolean;
      source_scope: AiGatewayPolicy["source_scope"];
      source_ids: string[];
      allowed_models: string[];
      group_budget_limit: number | null;
      individual_budget_limit: number | null;
      budget_reset_days: number;
      group_token_limit: number | null;
      individual_token_limit: number | null;
      token_reset_days: number;
      pii_redaction_enabled: boolean;
      pii_redaction_mode: AiGatewayPolicy["pii_redaction_mode"];
      prompt_capture_enabled: boolean;
      prompt_capture_retention_days: number;
    };
  }
  | { ok: false; error: string };

export function policyWriteFromDraft(draft: PolicyDraft): PolicyWriteResult {
  if (!draft.gatewayId.trim()) return { ok: false, error: "Select a connected provider." };
  if (!draft.name.trim()) return { ok: false, error: "Enter a policy name." };
  if (draft.sourceScope !== "all" && draft.sourceIds.length === 0) {
    return { ok: false, error: "Select at least one role or agent for this source." };
  }
  const groupBudget = parseOptionalNumber(draft.groupBudget);
  const individualBudget = parseOptionalNumber(draft.individualBudget);
  const groupTokens = parseOptionalInt(draft.groupTokens);
  const individualTokens = parseOptionalInt(draft.individualTokens);
  if ([groupBudget, individualBudget].some((value) => Number.isNaN(value))) {
    return { ok: false, error: "Budget limits must be non-negative numbers." };
  }
  if ([groupTokens, individualTokens].some((value) => Number.isNaN(value))) {
    return { ok: false, error: "Token limits must be non-negative integers." };
  }
  if (groupBudget != null && groupBudget < 0) return { ok: false, error: "Budget limits must be non-negative numbers." };
  if (individualBudget != null && individualBudget < 0) {
    return { ok: false, error: "Budget limits must be non-negative numbers." };
  }
  const models = draft.models.split(",").map((item) => item.trim()).filter(Boolean);
  return {
    ok: true,
    body: {
      gateway_id: draft.gatewayId.trim(),
      name: draft.name.trim(),
      description: draft.description.trim() || null,
      enabled: draft.enabled,
      source_scope: draft.sourceScope,
      source_ids: draft.sourceScope === "all" ? [] : draft.sourceIds,
      allowed_models: models,
      group_budget_limit: groupBudget,
      individual_budget_limit: individualBudget,
      budget_reset_days: draft.budgetResetDays,
      group_token_limit: groupTokens,
      individual_token_limit: individualTokens,
      token_reset_days: draft.tokenResetDays,
      pii_redaction_enabled: draft.piiRedactionEnabled,
      pii_redaction_mode: draft.piiRedactionMode,
      prompt_capture_enabled: draft.promptCaptureEnabled,
      prompt_capture_retention_days: draft.promptCaptureRetentionDays,
    },
  };
}

/** @deprecated Use routePoliciesFromApi. Kept as a name some tests imported. */
export function policiesFromGateways(
  gateways: OrgAiGateway[],
  records: AiUsageRecord[],
): RoutePolicy[] {
  return routePoliciesFromApi({ policies: [], gateways, records });
}
