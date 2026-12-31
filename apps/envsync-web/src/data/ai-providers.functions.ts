import { createServerFn } from "@tanstack/react-start";

import { worksInThreads } from "@/lib/ai-providers";
import { AppError, rethrowDpopChallenge } from "@/lib/app-error";
import { apiFetch, apiJson } from "@/server/api.server";
import { readRoles } from "@/server/people.server";

import { loadPeople } from "./projects.functions";

const AI = "/api/ai";
/** The most the API gives at once. */
const CALLS = 500;

const send = <T = void>(method: string, path: string, body: unknown) =>
  apiJson<T>(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const gatewayPath = (id: string) => `${AI}/gateways/${encodeURIComponent(id)}`;
const policyPath = (id: string) => `${AI}/policies/${encodeURIComponent(id)}`;

/** Dollars for a million tokens. */
export type Price = { model: string; into: number; out: number };
export type Provider = {
  id: string;
  name: string;
  maker: string;
  address: string;
  models: string[];
  prices: Price[];
  project: string | null;
  /** The name of the one role that may use it. */
  role: string | null;
  /** The most it may spend in a day. */
  limit: number;
  spent: number;
  stepUp: boolean;
  isDefault: boolean;
  /** The last characters of its key. */
  hint: string | null;
  /** The latest call was turned down because of the key, and nobody has changed the provider since. */
  refused: boolean;
};
export type Scope = "all" | "roles" | "agents";
export type Policy = {
  id: string;
  on: boolean;
  name: string;
  about: string;
  provider: string;
  scope: Scope;
  ids: string[];
  models: string[];
  budget: { each: number | null; together: number | null; days: number };
  tokens: { each: number | null; together: number | null; days: number };
  personal: "off" | "redact" | "block";
  keepsPrompts: boolean;
};
export type Call = {
  id: string;
  who: string;
  model: string;
  provider: string | null;
  project: string | null;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  at: string;
  status: "ok" | "error" | "denied";
  reason: string | null;
};
export type UsageDay = { day: string; calls: number; tokens: number; cost: number };
export type Named = { id: string; name: string };

type RawGateway = {
  id: string;
  app_id: string | null;
  name: string;
  provider: string;
  base_url: string | null;
  auth_group: string | null;
  step_up_required: boolean;
  allowed_models: string[];
  key_hint: string | null;
  daily_spend_cap: string | null;
  is_default: boolean;
  prices: { model: string; input_per_million: string; output_per_million: string }[];
  updated_at: string;
};
type RawPolicy = {
  id: string;
  gateway_id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  source_scope: Scope;
  source_ids: string[];
  allowed_models: string[];
  group_budget_limit: string | null;
  individual_budget_limit: string | null;
  budget_reset_days: number;
  group_token_limit: number | null;
  individual_token_limit: number | null;
  token_reset_days: number;
  pii_redaction_enabled: boolean;
  pii_redaction_mode: "redact" | "block";
  prompt_capture_enabled: boolean;
};
type RawCall = {
  id: string;
  gateway_id: string | null;
  app_id: string | null;
  identity_id: string;
  identity_label: string | null;
  model: string;
  input_tokens: number;
  output_tokens: number;
  status: Call["status"];
  decision_reason: string | null;
  estimated_cost: string;
  created_at: string;
};
type RawDay = { key: string; requests: number; input_tokens: number; output_tokens: number; estimated_cost: string };
type RawAgent = Named & { status: string; credential: string };

function toProvider(raw: RawGateway, calls: RawCall[]): Provider {
  const own = calls.filter((call) => call.gateway_id === raw.id);
  const today = new Date().toISOString().slice(0, 10);
  const [last] = own;
  return {
    id: raw.id,
    name: raw.name,
    maker: raw.provider,
    address: raw.base_url ?? "",
    models: raw.allowed_models,
    prices: raw.prices.map((one) => ({
      model: one.model,
      into: Number(one.input_per_million),
      out: Number(one.output_per_million),
    })),
    project: raw.app_id,
    role: raw.auth_group,
    limit: Number(raw.daily_spend_cap ?? 0),
    spent: own
      .filter((call) => call.created_at.startsWith(today))
      .reduce((sum, call) => sum + Number(call.estimated_cost), 0),
    stepUp: raw.step_up_required,
    isDefault: raw.is_default,
    hint: raw.key_hint,
    refused: last?.decision_reason === "upstream_401" && last.created_at > raw.updated_at,
  };
}

const amount = (value: string | null) => (value === null ? null : Number(value));
const toPolicy = (raw: RawPolicy): Policy => ({
  id: raw.id,
  on: raw.enabled,
  name: raw.name,
  about: raw.description ?? "",
  provider: raw.gateway_id,
  scope: raw.source_scope,
  ids: raw.source_ids,
  models: raw.allowed_models,
  budget: {
    each: amount(raw.individual_budget_limit),
    together: amount(raw.group_budget_limit),
    days: raw.budget_reset_days,
  },
  tokens: { each: raw.individual_token_limit, together: raw.group_token_limit, days: raw.token_reset_days },
  personal: raw.pii_redaction_enabled ? raw.pii_redaction_mode : "off",
  keepsPrompts: raw.prompt_capture_enabled,
});

export const loadProviders = createServerFn({ method: "POST" })
  .validator((may: { manage: boolean; agents: boolean }) => may)
  .handler(async ({ data: may }) => {
    const [{ gateways }, { policies }, { hosts }, { records }, { groups }, roles, people, agents] = await Promise.all([
      apiJson<{ gateways: RawGateway[] }>(`${AI}/gateways`),
      apiJson<{ policies: RawPolicy[] }>(`${AI}/policies`),
      may.manage ? apiJson<{ hosts: string[] }>(`${AI}/gateways/allowlist`) : { hosts: [] as string[] },
      apiJson<{ records: RawCall[] }>(`${AI}/usage/records?limit=${CALLS}`),
      apiJson<{ groups: RawDay[] }>(`${AI}/usage?group_by=day`),
      readRoles(),
      loadPeople(),
      may.agents
        ? apiJson<{ identities: RawAgent[] }>("/api/machine_vault/identities").then((found) => found.identities)
        : [],
    ]);
    const names = new Map([...people, ...agents].map(({ id, name }) => [id, name]));
    return {
      providers: gateways.map((raw) => toProvider(raw, records)),
      policies: policies.map(toPolicy),
      hosts,
      roles: roles.map(({ id, name }): Named => ({ id, name })),
      agents: agents
        .filter((one) => one.status === "active" && one.credential === "token")
        .map(({ id, name }): Named => ({ id, name })),
      people: people.length,
      days: groups.map(
        (raw): UsageDay => ({
          day: raw.key,
          calls: raw.requests,
          tokens: raw.input_tokens + raw.output_tokens,
          cost: Number(raw.estimated_cost),
        }),
      ),
      calls: records.map(
        (raw): Call => ({
          id: raw.id,
          who: names.get(raw.identity_id) ?? raw.identity_label ?? "Someone who left",
          model: raw.model,
          provider: raw.gateway_id,
          project: raw.app_id,
          tokensIn: raw.input_tokens,
          tokensOut: raw.output_tokens,
          cost: Number(raw.estimated_cost),
          at: raw.created_at,
          status: raw.status,
          reason: raw.decision_reason,
        }),
      ),
      /** Older calls exist that the API didn't list. */
      more: records.length === CALLS,
    };
  });
export type ProvidersPage = Awaited<ReturnType<typeof loadProviders>>;

export type ProviderInput = {
  name: string;
  maker: string;
  address: string;
  /** Left out to keep the one it has. */
  key?: string;
  models: string[];
  prices: Price[];
  project: string | null;
  role: string | null;
  limit: number;
  stepUp: boolean;
};

const toGateway = (input: ProviderInput) => ({
  name: input.name,
  provider: input.maker,
  base_url: input.address,
  provider_key: input.key,
  allowed_models: input.models,
  prices: input.prices.map((one) => ({
    model: one.model,
    input_per_million: one.into,
    output_per_million: one.out,
  })),
  app_id: input.project,
  auth_group: input.role,
  daily_spend_cap: input.limit,
  step_up_required: input.stepUp,
});

/** What the provider said about its key. Null when EnvSync couldn't find out. */
async function checkKey(id: string) {
  const answer = await apiFetch(`${AI}/agent/probe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ gateway_id: id }),
  });
  const { code } = (await answer.json().catch(() => ({}))) as { code?: string };
  return code === "ok" || code === "invalid_key" ? code : null;
}

/** Connects a provider, or changes the one with this id. A blocked address is one nobody has allowed yet. */
export const saveProvider = createServerFn({ method: "POST" })
  .validator((data: { id: string | null; input: ProviderInput }) => data)
  .handler(async ({ data: { id, input } }) => {
    try {
      const path = id ? gatewayPath(id) : `${AI}/gateways`;
      const { gateway } = await send<{ gateway: { id: string } }>(id ? "PATCH" : "POST", path, toGateway(input));
      const key = input.key && worksInThreads(input.address) ? await checkKey(gateway.id) : null;
      return { id: gateway.id, key, blocked: false };
    } catch (error) {
      rethrowDpopChallenge(error);
      if (error instanceof AppError && error.code === "ACCESS_URL_BLOCKED") return { id: "", key: null, blocked: true };
      throw error;
    }
  });

export const makeDefault = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await send("PATCH", gatewayPath(id), { is_default: true });
  });

export const deleteProvider = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await apiJson(gatewayPath(id), { method: "DELETE" });
  });

export const allowHost = createServerFn({ method: "POST" })
  .validator((host: string) => host)
  .handler(async ({ data: host }) => {
    await send("POST", `${AI}/gateways/allowlist`, { host });
  });

export const removeHost = createServerFn({ method: "POST" })
  .validator((host: string) => host)
  .handler(async ({ data: host }) => {
    await apiJson(`${AI}/gateways/allowlist?host=${encodeURIComponent(host)}`, { method: "DELETE" });
  });

export type PolicyInput = Omit<Policy, "id" | "on">;

export const savePolicy = createServerFn({ method: "POST" })
  .validator((data: { id: string | null; input: PolicyInput }) => data)
  .handler(async ({ data: { id, input } }) => {
    await send(id ? "PATCH" : "POST", id ? policyPath(id) : `${AI}/policies`, {
      gateway_id: input.provider,
      name: input.name,
      description: input.about || null,
      source_scope: input.scope,
      source_ids: input.ids,
      allowed_models: input.models,
      group_budget_limit: input.budget.together,
      individual_budget_limit: input.budget.each,
      budget_reset_days: input.budget.days,
      group_token_limit: input.tokens.together,
      individual_token_limit: input.tokens.each,
      token_reset_days: input.tokens.days,
      pii_redaction_enabled: input.personal !== "off",
      pii_redaction_mode: input.personal === "off" ? undefined : input.personal,
      prompt_capture_enabled: input.keepsPrompts,
    });
  });

export const switchPolicy = createServerFn({ method: "POST" })
  .validator((data: { id: string; on: boolean }) => data)
  .handler(async ({ data: { id, on } }) => {
    await send("PATCH", policyPath(id), { enabled: on });
  });

export const deletePolicy = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await apiJson(policyPath(id), { method: "DELETE" });
  });
