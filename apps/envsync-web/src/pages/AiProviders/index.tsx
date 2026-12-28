import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { ApiRequestError, apiRequest } from "@/api/base";
import {
  connectGateway,
  connectGatewayBody,
  connectProbeWarning,
  createPolicy,
  deleteGateway,
  deletePolicy,
  gatewayIdFromCreate,
  getAgentContext,
  getAiUsage,
  listAiUsageRecords,
  listConversations,
  listGatewayProviders,
  listOrgGateways,
  listPolicies,
  probeByokAgent,
  updateGateway,
  updatePolicy,
  type AiPolicyWriteBody,
  type OrgAiGateway,
} from "@/api/byok-agent.api";
import { ConnectorLogo } from "@/components/ConnectorLogo";
import { PageShell } from "@/components/PageShell";
import { copyTextToClipboard } from "@/hooks/useClipboard";
import { cn } from "@/lib/utils";
import { applyProviderDefaults, needsCompletedBaseUrl, providerLabel, providerLogoUrl } from "@/pages/AiProviders/ai-providers-catalog";
import {
  accessLogStatusLabel,
  accessLogTone,
} from "@/pages/AiProviders/ai-providers-policy";
import {
  emptyLiveCounts,
  type RoutingConnector,
  type RoutingLiveCounts,
} from "@/pages/AiProviders/ai-providers-routing";
import { ConnectProviderForm } from "@/pages/AiProviders/ConnectProviderForm";
import { PolicySection } from "@/pages/AiProviders/PolicySection";
import { SecretField } from "@/pages/AiProviders/SecretField";
import { TrafficRoutingPlane } from "@/pages/AiProviders/TrafficRoutingPlane";
import {
  applyLoadIfCurrent,
  clearProviderKey,
  connectRequiresRealRates,
  editFormFor,
  failedProviderMutation,
  FALLBACK_AI_PROVIDERS,
  gatewayPatchFromEdit,
  initialAiProvidersModel,
  MODEL_PROXY_AUTH_METHODS,
  MODEL_PROXY_HEADER,
  MODEL_PROXY_METHOD,
  MODEL_PROXY_PATH,
  modelProxySnippet,
  modelsLabel,
  parsePriceRates,
  ratesAreZero,
  runGatewayDelete,
  runGatewayUpdate,
  spendCapLabel,
  type AiProviderEditForm,
  type AiProviderForm,
  type AiProvidersModel,
} from "@/pages/AiProviders/ai-providers-model";

type AiProvidersViewProps = {
  model: AiProvidersModel;
  onForm?: (field: keyof AiProviderForm, value: string) => void;
  onSelectProvider?: (provider: string) => void;
  onEditField?: (field: keyof Omit<AiProviderEditForm, "id">, value: string) => void;
  onCreate?: (event: FormEvent<HTMLFormElement>) => void;
  onStartEdit?: (gateway: OrgAiGateway) => void;
  onCancelEdit?: () => void;
  onSaveEdit?: (event: FormEvent<HTMLFormElement>) => void;
  onSavePolicy?: (input: { id: string | null; body: AiPolicyWriteBody & { gateway_id: string; name: string } }) => boolean | Promise<boolean | string | null> | string | null;
  onTogglePolicy?: (id: string, enabled: boolean) => void;
  onDeletePolicy?: (id: string) => void;
  onDelete?: (id: string) => void;
  onRetry?: () => void;
  selectedNodeId?: string | null;
};

function rolesFromApi(value: unknown): Array<{ id: string; name: string }> {
  const list = Array.isArray(value) ? value : [];
  return list.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.name !== "string") return [];
    return [{ id: row.id, name: row.name }];
  });
}

function agentsFromApi(value: unknown): Array<{ id: string; name: string }> {
  if (!value || typeof value !== "object") return [];
  const items = (value as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string") return [];
    if (typeof row.approval_status === "string" && row.approval_status !== "approved") return [];
    const name = typeof row.client_name === "string" && row.client_name.trim()
      ? row.client_name
      : row.id;
    return [{ id: row.id, name }];
  });
}

function listLength(value: unknown): number | null {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === "object") {
    const row = value as Record<string, unknown>;
    for (const key of ["roles", "items", "data", "conversations"]) {
      if (Array.isArray(row[key])) return (row[key] as unknown[]).length;
    }
  }
  return null;
}

function approvedAgentCount(value: unknown): number | null {
  if (!value || typeof value !== "object") return Array.isArray(value) ? value.length : null;
  const items = (value as { items?: unknown }).items;
  if (!Array.isArray(items)) return Array.isArray(value) ? value.length : null;
  const rows = items.filter((item) => item && typeof item === "object") as Array<Record<string, unknown>>;
  const withStatus = rows.filter((row) => typeof row.approval_status === "string");
  if (withStatus.length === 0) return rows.length;
  return withStatus.filter((row) => row.approval_status === "approved").length;
}

function connectorsFromGroups(value: unknown): RoutingConnector[] {
  if (!value || typeof value !== "object") return [];
  const groups = (value as { access_groups?: unknown }).access_groups;
  if (!Array.isArray(groups)) return [];
  const out: RoutingConnector[] = [];
  for (const group of groups) {
    if (!group || typeof group !== "object") continue;
    const integrations = (group as { integrations?: unknown }).integrations;
    if (!Array.isArray(integrations)) continue;
    for (const row of integrations) {
      if (!row || typeof row !== "object") continue;
      const item = row as Record<string, unknown>;
      if (typeof item.id !== "string" || typeof item.name !== "string") continue;
      if (item.kind !== "mcp") continue;
      out.push({
        id: item.id,
        name: item.name,
        logoUrl: typeof item.logo_url === "string" ? item.logo_url : null,
      });
    }
  }
  return out;
}

async function loadLiveCounts(): Promise<RoutingLiveCounts> {
  const live = emptyLiveCounts();
  const [roles, agents, threads, groups] = await Promise.allSettled([
    apiRequest<unknown>("/api/role"),
    apiRequest<unknown>("/api/mcp/agent-access"),
    listConversations(),
    apiRequest<unknown>("/api/machine_vault/access-groups"),
  ]);
  if (roles.status === "fulfilled") {
    live.roles = rolesFromApi(roles.value);
    live.roleCount = live.roles.length > 0 ? live.roles.length : listLength(roles.value);
  }
  if (agents.status === "fulfilled") {
    live.agents = agentsFromApi(agents.value);
    live.agentCount = live.agents.length > 0 ? live.agents.length : approvedAgentCount(agents.value);
  }
  if (threads.status === "fulfilled") live.threadCount = threads.value.length;
  if (groups.status === "fulfilled") live.connectors = connectorsFromGroups(groups.value);
  return live;
}

export function AiProvidersView({
  model,
  onForm,
  onSelectProvider,
  onEditField,
  onCreate,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onSavePolicy,
  onTogglePolicy,
  onDeletePolicy,
  onDelete,
  onRetry,
  selectedNodeId,
}: AiProvidersViewProps) {
  const write = model.canManage && model.state !== "permission";

  return (
    <div data-testid="ai-providers-page" data-state={model.state} className="space-y-4">
      {model.state === "error" ? (
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-sm text-muted-foreground">
            {model.errorDetail ?? "AI providers could not be loaded."}
          </p>
          <button
            type="button"
            data-testid="ai-providers-retry"
            className="mt-2 rounded-md border border-border px-3 py-1.5 text-sm text-foreground"
            onClick={onRetry}
          >
            Retry
          </button>
        </div>
      ) : null}

      {model.state === "permission" ? (
        <p className="text-sm text-muted-foreground">You do not have permission to view AI providers.</p>
      ) : null}

      <TrafficRoutingPlane
        gateways={model.gateways}
        live={model.live}
        policies={model.policies}
        selectedNodeId={selectedNodeId}
      />

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-4">
          <section data-testid="ai-providers-list" className="space-y-3 rounded-xl border border-border bg-card p-4">
            <h2 className="text-sm font-medium text-foreground">Connected providers</h2>
            {model.gateways.length === 0 && model.state !== "loading" ? (
              <p className="text-sm text-muted-foreground">No AI providers are connected.</p>
            ) : null}
            <ul className="space-y-2">
              {model.gateways.map((gateway) => {
                const editing = model.edit?.id === gateway.id;
                return (
                  <li
                    key={gateway.id}
                    data-testid={`ai-providers-row-${gateway.id}`}
                    className="rounded-md border border-border px-3 py-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-2">
                        <ConnectorLogo
                          name={providerLabel(gateway.provider)}
                          logoUrl={providerLogoUrl(gateway.provider)}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="text-sm text-foreground">{gateway.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {gateway.provider}
                            {" · "}
                            {modelsLabel(gateway)}
                            {" · cap "}
                            {spendCapLabel(gateway)}
                            {" · hint "}
                            {gateway.key_hint ?? "none"}
                          </p>
                        </div>
                      </div>
                      {write ? (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            data-testid={`ai-providers-edit-${gateway.id}`}
                            className="rounded-md border border-border px-2 py-1 text-xs text-foreground"
                            onClick={() => onStartEdit?.(gateway)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            data-testid={`ai-providers-delete-${gateway.id}`}
                            className="rounded-md border border-border px-2 py-1 text-xs text-foreground"
                            onClick={() => onDelete?.(gateway.id)}
                          >
                            Delete
                          </button>
                        </div>
                      ) : null}
                    </div>
                    {write && editing && model.edit ? (
                      <form
                        data-testid={`ai-providers-edit-form-${gateway.id}`}
                        className="mt-3 space-y-2 border-t border-border pt-3"
                        onSubmit={(event) => {
                          event.preventDefault();
                          onSaveEdit?.(event);
                        }}
                      >
                        {model.formError ? (
                          <p data-testid="ai-providers-form-error" className="text-sm text-muted-foreground">
                            {model.formError}
                          </p>
                        ) : null}
                        <div className="grid gap-3 sm:grid-cols-2">
                          <label className="block text-xs text-muted-foreground">
                            Model
                            <input
                              name="model"
                              value={model.edit.model}
                              onChange={(event) => onEditField?.("model", event.currentTarget.value)}
                              className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                            />
                          </label>
                          <label className="block text-xs text-muted-foreground">
                            Daily spend cap
                            <input
                              name="daily_spend_cap"
                              value={model.edit.daily_spend_cap}
                              onChange={(event) => onEditField?.("daily_spend_cap", event.currentTarget.value)}
                              className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                            />
                          </label>
                          <label className="block text-xs text-muted-foreground">
                            Input price per million tokens
                            <input
                              data-testid={`ai-providers-edit-input-price-${gateway.id}`}
                              name="input_per_million"
                              value={model.edit.input_per_million}
                              onChange={(event) => onEditField?.("input_per_million", event.currentTarget.value)}
                              className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                            />
                          </label>
                          <label className="block text-xs text-muted-foreground">
                            Output price per million tokens
                            <input
                              data-testid={`ai-providers-edit-output-price-${gateway.id}`}
                              name="output_per_million"
                              value={model.edit.output_per_million}
                              onChange={(event) => onEditField?.("output_per_million", event.currentTarget.value)}
                              className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                            />
                          </label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Required when adding a model that does not already have a price.
                        </p>
                        <SecretField
                          label="Rotate provider key"
                          name="provider_key"
                          value={model.edit.provider_key}
                          testId={`ai-providers-rotate-key-${gateway.id}`}
                          onChange={(value) => onEditField?.("provider_key", value)}
                        />
                        <div className="flex gap-2">
                          <button
                            type="submit"
                            data-testid={`ai-providers-save-${gateway.id}`}
                            className="rounded-md bg-foreground px-3 py-1.5 text-sm text-background"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground"
                            onClick={onCancelEdit}
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>

          {write ? (
            <ConnectProviderForm
              model={model}
              onForm={onForm}
              onSelectProvider={onSelectProvider}
              onCreate={onCreate}
            />
          ) : null}
        </div>

        <PolicySection
          model={model}
          write={write}
          onSavePolicy={onSavePolicy}
          onTogglePolicy={onTogglePolicy}
          onDeletePolicy={onDeletePolicy}
        />
      </div>

      <section data-testid="ai-providers-proxy-panel" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-medium text-foreground">Model Proxy Provider</h2>
        <p className="text-sm text-muted-foreground">
          Call organization models through EnvSync. The sealed provider key never leaves the server.
        </p>
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Proxy endpoint</dt>
            <dd data-testid="ai-providers-proxy-endpoint" className="font-mono text-foreground">
              {MODEL_PROXY_METHOD} {MODEL_PROXY_PATH}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Required header</dt>
            <dd data-testid="ai-providers-proxy-header" className="font-mono text-foreground">
              {MODEL_PROXY_HEADER}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Accepted auth</dt>
            <dd>
              <ul data-testid="ai-providers-proxy-auth" className="list-disc pl-5 text-foreground">
                {MODEL_PROXY_AUTH_METHODS.map((method) => (
                  <li key={method}>{method}</li>
                ))}
              </ul>
            </dd>
          </div>
        </dl>
        <div>
          <p className="text-xs text-muted-foreground">Example request. Replace $ENVSYNC_TOKEN with your own credential.</p>
          <pre
            data-testid="ai-providers-proxy-snippet"
            className="mt-2 overflow-x-auto rounded-md border border-border bg-background p-3 text-xs text-foreground"
          >
            {modelProxySnippet({
              gateway: model.gateways[0]?.id ?? model.gateways[0]?.name ?? "<gateway-id-or-name>",
              model: model.gateways[0]?.allowed_models[0] ?? "gpt-4o-mini",
            })}
          </pre>
          <button
            type="button"
            data-testid="ai-providers-proxy-copy"
            className="mt-2 rounded-md border border-border px-3 py-1.5 text-sm text-foreground"
            onClick={() => {
              void copyTextToClipboard(
                modelProxySnippet({
                  gateway: model.gateways[0]?.id ?? model.gateways[0]?.name ?? "<gateway-id-or-name>",
                  model: model.gateways[0]?.allowed_models[0] ?? "gpt-4o-mini",
                }),
              );
            }}
          >
            Copy snippet
          </button>
        </div>
      </section>

      <section data-testid="ai-providers-usage" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-medium text-foreground">Organization AI usage</h2>
        {model.usage ? (
          <dl data-testid="ai-providers-usage-totals" className="grid gap-2 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">Requests</dt>
              <dd className="text-foreground">{model.usage.totals.requests}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Input tokens</dt>
              <dd className="text-foreground">{model.usage.totals.input_tokens}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Output tokens</dt>
              <dd className="text-foreground">{model.usage.totals.output_tokens}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Estimated cost</dt>
              <dd className="text-foreground">{model.usage.totals.estimated_cost}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Allowed</dt>
              <dd className="text-foreground">{model.usage.totals.allowed}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Denied</dt>
              <dd className="text-foreground">{model.usage.totals.denied}</dd>
            </div>
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">Usage summary is not available.</p>
        )}
        {model.records.length === 0 ? (
          <p data-testid="ai-providers-usage-empty" className="text-sm text-muted-foreground">No usage recorded yet.</p>
        ) : (
          <ul data-testid="ai-providers-usage-records" className="space-y-2">
            {model.records.map((record) => {
              const tone = accessLogTone(record);
              return (
                <li
                  key={record.id}
                  data-testid={`ai-providers-usage-row-${record.id}`}
                  data-tone={tone}
                  className={cn(
                    "rounded-md border px-3 py-2 text-xs",
                    tone === "denied"
                      ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
                      : "border-border text-muted-foreground",
                  )}
                >
                  <span className="text-foreground">{record.model || "unknown model"}</span>
                  {" · "}
                  {accessLogStatusLabel(record)}
                  {" · "}
                  {record.input_tokens}/{record.output_tokens} tokens
                  {" · "}
                  {record.estimated_cost}
                  {record.identity_label ? ` · ${record.identity_label}` : ""}
                  {record.created_at ? ` · ${record.created_at}` : ""}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

async function loadProviders(): Promise<AiProvidersModel> {
  try {
    const [context, gateways, providers, usage, records, policies, live] = await Promise.all([
      getAgentContext().catch((error: unknown) => {
        if (error instanceof ApiRequestError && error.status === 403) {
          return { can_manage: false };
        }
        throw error;
      }),
      listOrgGateways(),
      listGatewayProviders().catch(() => FALLBACK_AI_PROVIDERS),
      getAiUsage().catch(() => null),
      listAiUsageRecords().catch(() => []),
      listPolicies().catch(() => []),
      loadLiveCounts().catch(() => emptyLiveCounts()),
    ]);
    return clearProviderKey({
      ...initialAiProvidersModel(),
      state: "ready",
      canManage: context.can_manage === true,
      gateways,
      policies,
      providers: providers.length > 0 ? providers : FALLBACK_AI_PROVIDERS,
      usage,
      records,
      live,
    });
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 403) {
      return { ...initialAiProvidersModel(), state: "permission", canManage: false };
    }
    return {
      ...initialAiProvidersModel(),
      state: "error",
      errorDetail: error instanceof Error ? error.message : "AI providers could not be loaded.",
    };
  }
}

export function AiProvidersPage() {
  const [model, setModel] = useState(initialAiProvidersModel);
  const loadGen = useRef(0);

  const refresh = useCallback(() => {
    const gen = ++loadGen.current;
    setModel((prev) => ({ ...prev, state: "loading", formError: null }));
    void loadProviders().then((next) => {
      applyLoadIfCurrent(gen, loadGen.current, next, setModel);
    });
  }, []);

  useEffect(() => {
    const gen = ++loadGen.current;
    void loadProviders().then((next) => {
      applyLoadIfCurrent(gen, loadGen.current, next, setModel);
    });
  }, []);

  const onCreate = (event: FormEvent<HTMLFormElement>) => {
    const form = new FormData(event.currentTarget);
    const inputPrice = String(form.get("input_per_million") ?? model.form.input_per_million);
    const outputPrice = String(form.get("output_per_million") ?? model.form.output_per_million);
    const provider = String(form.get("provider") ?? model.form.provider);
    const baseUrl = String(form.get("base_url") ?? model.form.base_url);
    if (needsCompletedBaseUrl(provider, baseUrl)) {
      setModel((prev) => ({
        ...prev,
        formError: "Enter an https upstream URL for this provider. Private hosts must be allowlisted.",
      }));
      return;
    }
    if (connectRequiresRealRates(model.gateways.length)) {
      const rates = parsePriceRates(inputPrice, outputPrice);
      if (!rates || ratesAreZero(rates)) {
        setModel((prev) => ({
          ...prev,
          formError: "Configure a real rate before adding another provider. Zero-rate models do not count toward the spend cap.",
        }));
        return;
      }
    }
    const request = connectGatewayBody({
      name: String(form.get("name") ?? model.form.name),
      provider,
      model: String(form.get("model") ?? model.form.model),
      daily_spend_cap: String(form.get("daily_spend_cap") ?? model.form.daily_spend_cap),
      provider_key: String(form.get("provider_key") ?? ""),
      input_per_million: inputPrice,
      output_per_million: outputPrice,
      base_url: baseUrl,
    });
    const gen = ++loadGen.current;
    setModel((prev) => clearProviderKey({ ...prev, formError: null }));
    void connectGateway(request)
      .then(async (created) => {
        const next = await loadProviders();
        const gatewayId = gatewayIdFromCreate(created);
        const probed = gatewayId ? await probeByokAgent(gatewayId) : null;
        return { next, probeWarning: probed ? connectProbeWarning(probed) : null };
      })
      .then(({ next, probeWarning }) => {
        if (!applyLoadIfCurrent(gen, loadGen.current, next, setModel)) return;
        if (probeWarning) {
          setModel((prev) => ({ ...prev, formError: probeWarning }));
        }
      })
      .catch((error: unknown) => {
        setModel((prev) =>
          failedProviderMutation(
            prev,
            error instanceof Error ? error.message : "The provider could not be connected.",
          ),
        );
      });
  };

  const onSaveEdit = (event: FormEvent<HTMLFormElement>) => {
    const edit = model.edit;
    if (!edit) return;
    const gateway = model.gateways.find((row) => row.id === edit.id);
    if (!gateway) return;
    const form = new FormData(event.currentTarget);
    const result = gatewayPatchFromEdit({
      gateway,
      model: String(form.get("model") ?? edit.model),
      daily_spend_cap: String(form.get("daily_spend_cap") ?? edit.daily_spend_cap),
      provider_key: String(form.get("provider_key") ?? ""),
      input_per_million: String(form.get("input_per_million") ?? edit.input_per_million),
      output_per_million: String(form.get("output_per_million") ?? edit.output_per_million),
    });
    if (result.ok === false) {
      setModel((prev) => ({ ...prev, formError: result.error }));
      return;
    }
    if (Object.keys(result.patch).length === 0) {
      setModel((prev) => clearProviderKey({ ...prev, edit: null, formError: null }));
      return;
    }
    const gen = ++loadGen.current;
    setModel((prev) => clearProviderKey({ ...prev, formError: null }));
    void runGatewayUpdate({ id: edit.id, patch: result.patch, update: updateGateway })
      .then((outcome) => {
        if (outcome.ok === false) {
          setModel((prev) => failedProviderMutation(prev, outcome.message));
          return;
        }
        return loadProviders().then((next) => {
          applyLoadIfCurrent(gen, loadGen.current, next, setModel);
        });
      });
  };

  const reloadAfterPolicy = async (gen: number) => {
    try {
      const next = await loadProviders();
      applyLoadIfCurrent(gen, loadGen.current, next, setModel);
    } catch (error: unknown) {
      setModel((prev) =>
        failedProviderMutation(
          prev,
          error instanceof Error ? error.message : "The policy could not be saved.",
        ),
      );
      throw error;
    }
  };

  const onSavePolicy = async (input: { id: string | null; body: AiPolicyWriteBody & { gateway_id: string; name: string } }) => {
    try {
      const gen = ++loadGen.current;
      if (input.id) await updatePolicy(input.id, input.body);
      else await createPolicy(input.body);
      await reloadAfterPolicy(gen);
      return null;
    } catch (error: unknown) {
      return error instanceof Error ? error.message : "The policy could not be saved.";
    }
  };

  const onTogglePolicy = (id: string, enabled: boolean) => {
    const gen = ++loadGen.current;
    void updatePolicy(id, { enabled })
      .then(() => reloadAfterPolicy(gen))
      .catch((error: unknown) => {
        setModel((prev) =>
          failedProviderMutation(
            prev,
            error instanceof Error ? error.message : "The policy could not be updated.",
          ),
        );
      });
  };

  const onDeletePolicy = (id: string) => {
    const gen = ++loadGen.current;
    void deletePolicy(id)
      .then(() => reloadAfterPolicy(gen))
      .catch((error: unknown) => {
        setModel((prev) =>
          failedProviderMutation(
            prev,
            error instanceof Error ? error.message : "The policy could not be deleted.",
          ),
        );
      });
  };

  return (
    <PageShell
      title="AI Providers"
      description="Connect organization AI providers and watch how traffic routes through the model proxy. Keys are stored sealed and only a hint is shown."
    >
      <AiProvidersView
        model={model}
        onForm={(field, value) => {
          setModel((prev) => ({ ...prev, form: { ...prev.form, [field]: value } }));
        }}
        onSelectProvider={(provider) => {
          setModel((prev) => ({ ...prev, form: applyProviderDefaults(prev.form, provider) }));
        }}
        onEditField={(field, value) => {
          setModel((prev) => (prev.edit ? { ...prev, edit: { ...prev.edit, [field]: value } } : prev));
        }}
        onCreate={onCreate}
        onStartEdit={(gateway) => {
          setModel((prev) => clearProviderKey({ ...prev, edit: editFormFor(gateway), formError: null }));
        }}
        onCancelEdit={() => {
          setModel((prev) => clearProviderKey({ ...prev, edit: null, formError: null }));
        }}
        onSaveEdit={onSaveEdit}
        onSavePolicy={onSavePolicy}
        onTogglePolicy={onTogglePolicy}
        onDeletePolicy={onDeletePolicy}
        onDelete={(id) => {
          const gen = ++loadGen.current;
          void runGatewayDelete({ id, remove: deleteGateway }).then((outcome) => {
            if (outcome.ok === false) {
              setModel((prev) => failedProviderMutation(prev, outcome.message));
              return;
            }
            return loadProviders().then((next) => {
              applyLoadIfCurrent(gen, loadGen.current, next, setModel);
            });
          });
        }}
        onRetry={refresh}
      />
    </PageShell>
  );
}

export default AiProvidersPage;
