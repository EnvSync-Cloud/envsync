import { useEffect, useState } from "react";

import { apiRequest } from "@/api";
import {
  ProviderConnectForm,
  UsageLogTable,
  UsageSummary,
  type ProviderDraft,
  type UsageLogRow,
} from "@/components/ai/usage-log";

type Provider = { id: string; name: string; credential_hint: string | null };
type UsageResponse = {
  totals: { requests: number; tokens_in: number; tokens_out: number; cost_usd: string };
};
type RequestRow = {
  id: string;
  created_at: string;
  actor_label: string;
  auth_group: string;
  provider_name: string;
  model: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: string;
  reason: string;
};
type SessionRow = {
  id: string;
  started_at: string;
  ended_at: string;
  actor_label: string;
  auth_group: string;
  provider_name: string;
  model_count: number;
  requests: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: string;
  reason: string;
};

function when(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function AiUsagePage() {
  const [view, setView] = useState<"requests" | "sessions">("sessions");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [totals, setTotals] = useState({ requests: 0, tokensIn: 0, tokensOut: 0, cost: "0.0000" });
  const [rows, setRows] = useState<UsageLogRow[]>([]);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [pending, setPending] = useState(false);
  const [formKey, setFormKey] = useState(0);

  async function load(nextView = view) {
    const [providerBody, usageBody, logBody] = await Promise.all([
      apiRequest<{ providers: Provider[] }>("/api/ai/providers"),
      apiRequest<UsageResponse>("/api/ai/usage"),
      apiRequest<{ requests?: RequestRow[]; sessions?: SessionRow[] }>(
        `/api/ai/access-logs?view=${nextView}`,
      ),
    ]);
    setProviders(providerBody.providers ?? []);
    setTotals({
      requests: usageBody.totals.requests,
      tokensIn: usageBody.totals.tokens_in,
      tokensOut: usageBody.totals.tokens_out,
      cost: usageBody.totals.cost_usd,
    });
    if (nextView === "sessions") {
      setRows((logBody.sessions ?? []).map((session) => ({
        id: session.id,
        activity: `${when(session.started_at)} → ${when(session.ended_at)}`,
        actor: session.actor_label || "Agent",
        authGroup: session.auth_group || "—",
        provider: session.provider_name || "—",
        detail: `${session.model_count} model${session.model_count === 1 ? "" : "s"}`,
        requests: session.requests,
        tokensIn: session.tokens_in,
        tokensOut: session.tokens_out,
        cost: session.cost_usd,
        reason: session.reason,
      })));
      return;
    }
    setRows((logBody.requests ?? []).map((request) => ({
      id: request.id,
      activity: when(request.created_at),
      actor: request.actor_label || "Agent",
      authGroup: request.auth_group || "—",
      provider: request.provider_name || "—",
      detail: request.model || "—",
      requests: 1,
      tokensIn: request.tokens_in,
      tokensOut: request.tokens_out,
      cost: request.cost_usd,
      reason: request.reason,
    })));
  }

  useEffect(() => {
    let cancelled = false;
    void load(view).catch((err: unknown) => {
      if (!cancelled) setError(err instanceof Error ? err.message : "Usage could not be loaded");
    });
    return () => {
      cancelled = true;
    };
  }, [view]);

  async function connect(draft: ProviderDraft) {
    setPending(true);
    setFormError("");
    try {
      await apiRequest("/api/ai/providers", {
        method: "POST",
        body: JSON.stringify({
          name: draft.name,
          base_url: draft.baseUrl,
          auth_type: "bearer",
          credential: draft.credential,
          allowed_models: draft.models.split(",").map((item) => item.trim()).filter(Boolean),
          auth_group: draft.authGroup,
          step_up_required: draft.stepUp,
        }),
      });
      await load(view);
      setFormKey((key) => key + 1);
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Provider was not connected");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-6" data-testid="ai-usage-page">
      <div>
        <h1 className="text-lg font-medium text-foreground">Usage & Logs</h1>
        <p className="text-sm text-muted-foreground">
          Per-request audit with caller identity, cost, and step-up. Provider keys stay on EnvSync.
        </p>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <UsageSummary
        requests={totals.requests}
        tokensIn={totals.tokensIn}
        tokensOut={totals.tokensOut}
        cost={totals.cost}
      />
      <ProviderConnectForm key={formKey} pending={pending} error={formError} onSubmit={(draft) => void connect(draft)} />
      {providers.length > 0 ? (
        <ul className="text-sm text-muted-foreground" data-testid="ai-provider-list">
          {providers.map((provider) => (
            <li key={provider.id}>
              {provider.name}
              {provider.credential_hint ? ` · key ····${provider.credential_hint}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      <UsageLogTable view={view} onView={setView} rows={rows} />
    </div>
  );
}
