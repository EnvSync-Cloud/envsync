import type { FormEvent } from "react";

export type UsageLogRow = {
  id: string;
  activity: string;
  actor: string;
  authGroup: string;
  provider: string;
  detail: string;
  requests: number;
  tokensIn: number;
  tokensOut: number;
  cost: string;
  reason: string;
};

export function UsageSummary(props: {
  requests: number;
  tokensIn: number;
  tokensOut: number;
  cost: string;
}) {
  const items = [
    ["Requests", String(props.requests)],
    ["Tokens in", props.tokensIn.toLocaleString()],
    ["Tokens out", props.tokensOut.toLocaleString()],
    ["Cost", `$${props.cost}`],
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-4" data-testid="ai-usage-summary">
      {items.map(([label, value]) => (
        <div key={label} className="rounded-lg border border-border px-3 py-2">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="text-sm font-medium text-foreground">{value}</p>
        </div>
      ))}
    </div>
  );
}

export function UsageLogTable(props: {
  view: "requests" | "sessions";
  onView: (view: "requests" | "sessions") => void;
  rows: UsageLogRow[];
}) {
  return (
    <section className="space-y-3" data-testid="ai-usage-logs">
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="ai-view-requests"
          aria-pressed={props.view === "requests"}
          className="rounded-md border border-border px-3 py-1 text-sm"
          onClick={() => props.onView("requests")}
        >
          Requests
        </button>
        <button
          type="button"
          data-testid="ai-view-sessions"
          aria-pressed={props.view === "sessions"}
          className="rounded-md border border-border px-3 py-1 text-sm"
          onClick={() => props.onView("sessions")}
        >
          Sessions
        </button>
      </div>
      {props.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="ai-usage-empty">
          No gateway calls in this view yet.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Activity</th>
                <th className="px-3 py-2 font-medium">User / Agent</th>
                <th className="px-3 py-2 font-medium">Auth group</th>
                <th className="px-3 py-2 font-medium">Provider</th>
                <th className="px-3 py-2 font-medium">Requests</th>
                <th className="px-3 py-2 font-medium">Tokens</th>
                <th className="px-3 py-2 font-medium">Cost</th>
                <th className="px-3 py-2 font-medium">Reason</th>
              </tr>
            </thead>
            <tbody>
              {props.rows.map((row) => (
                <tr key={row.id} data-testid={`ai-usage-row-${row.id}`} className="border-t border-border">
                  <td className="px-3 py-2 text-foreground">{row.activity}</td>
                  <td className="px-3 py-2">{row.actor}</td>
                  <td className="px-3 py-2">{row.authGroup}</td>
                  <td className="px-3 py-2">
                    <div>{row.provider}</div>
                    <div className="text-xs text-muted-foreground">{row.detail}</div>
                  </td>
                  <td className="px-3 py-2">{row.requests}</td>
                  <td className="px-3 py-2">
                    <div>↑ {row.tokensIn.toLocaleString()}</div>
                    <div>↓ {row.tokensOut.toLocaleString()}</div>
                  </td>
                  <td className="px-3 py-2">${row.cost}</td>
                  <td className="px-3 py-2">{row.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export type ProviderDraft = {
  name: string;
  baseUrl: string;
  credential: string;
  models: string;
  authGroup: string;
  stepUp: boolean;
};

export function ProviderConnectForm(props: {
  pending: boolean;
  error: string;
  onSubmit: (draft: ProviderDraft) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    props.onSubmit({
      name: String(data.get("name") ?? ""),
      baseUrl: String(data.get("base_url") ?? ""),
      credential: String(data.get("credential") ?? ""),
      models: String(data.get("models") ?? ""),
      authGroup: String(data.get("auth_group") ?? ""),
      stepUp: data.get("step_up") === "on",
    });
  }

  return (
    <form className="space-y-3 rounded-lg border border-border p-4" data-testid="ai-provider-form" onSubmit={submit}>
      <h2 className="text-sm font-medium text-foreground">Connect a provider</h2>
      <p className="text-sm text-muted-foreground">
        The key stays on EnvSync. Agents call the gateway with a session token.
      </p>
      <label className="block text-sm">
        Name
        <input name="name" required className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1" data-testid="ai-provider-name" />
      </label>
      <label className="block text-sm">
        Base URL
        <input name="base_url" required placeholder="https://api.openai.com/v1" className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1" data-testid="ai-provider-base-url" />
      </label>
      <label className="block text-sm">
        API key
        <input name="credential" required type="password" autoComplete="off" className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1" data-testid="ai-provider-credential" />
      </label>
      <label className="block text-sm">
        Allowed models
        <input name="models" placeholder="gpt-4.1, claude" className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1" data-testid="ai-provider-models" />
      </label>
      <label className="block text-sm">
        Auth group
        <input name="auth_group" placeholder="Engineering" className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1" data-testid="ai-provider-auth-group" />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input name="step_up" type="checkbox" data-testid="ai-provider-step-up" />
        Require step-up before each call
      </label>
      {props.error ? <p className="text-sm text-destructive" data-testid="ai-provider-error">{props.error}</p> : null}
      <button type="submit" disabled={props.pending} className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground" data-testid="ai-provider-submit">
        {props.pending ? "Connecting…" : "Connect provider"}
      </button>
    </form>
  );
}
