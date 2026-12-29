import { useEffect, useState, type FormEvent } from "react";

import { ApiRequestError } from "@/api/base";
import { addGatewayAllowlistHost, removeGatewayAllowlistHost } from "@/api/byok-agent.api";
import { orgAiProvidersPath } from "@/lib/app-routes";
import { StepUpNotice } from "@/pages/AgentVault/StepUpNotice";
import { consumeStepUpCompleted, stepUpUrlFromError } from "@/pages/AgentVault/step-up";

const PENDING_HOST_KEY = "envsync_ai_gateway_allowlist_pending_host";

function rememberPendingHost(host: string) {
  sessionStorage.setItem(PENDING_HOST_KEY, host);
}

function consumePendingHost(): string | null {
  const value = sessionStorage.getItem(PENDING_HOST_KEY);
  sessionStorage.removeItem(PENDING_HOST_KEY);
  return value && value.trim() ? value.trim() : null;
}

type GatewayAllowlistProps = {
  hosts: string[];
  write: boolean;
  onChanged: () => void;
};

export function GatewayAllowlist({ hosts, write, onChanged }: GatewayAllowlistProps) {
  const [host, setHost] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [stepUpUrl, setStepUpUrl] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) {
      setError("Host is required.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      await addGatewayAllowlistHost(trimmed);
      setHost("");
      setStepUpUrl(null);
      onChanged();
    } catch (err) {
      const authorizeUrl = stepUpUrlFromError(err);
      if (authorizeUrl) {
        rememberPendingHost(trimmed);
        setStepUpUrl(authorizeUrl);
        return;
      }
      setError(err instanceof ApiRequestError ? err.message : "The host could not be allowlisted.");
    } finally {
      setPending(false);
    }
  };

  useEffect(() => {
    if (!write) return;
    if (!consumeStepUpCompleted()) return;
    const pendingHost = consumePendingHost();
    if (!pendingHost) return;
    setHost(pendingHost);
    void submit(pendingHost);
  }, [write]);

  return (
    <section data-testid="ai-providers-allowlist" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 className="text-sm font-medium text-foreground">Private host allowlist</h2>
      <p className="text-xs text-muted-foreground">
        Self-hosted base URLs on private networks need an allowlisted host. Adding a host requires step-up verification.
      </p>
      {stepUpUrl ? <StepUpNotice authorizeUrl={stepUpUrl} returnPath={orgAiProvidersPath()} /> : null}
      {error ? (
        <p data-testid="ai-providers-allowlist-error" className="text-sm text-muted-foreground">{error}</p>
      ) : null}
      {write ? (
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            void submit(host);
          }}
        >
          <label className="block min-w-0 flex-1 text-xs text-muted-foreground">
            Host
            <input
              data-testid="ai-providers-allowlist-host"
              value={host}
              onChange={(event) => setHost(event.currentTarget.value)}
              placeholder="ollama.internal"
              autoComplete="off"
              className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
            />
          </label>
          <button
            type="submit"
            data-testid="ai-providers-allowlist-add"
            disabled={pending}
            className="rounded-md bg-foreground px-3 py-1.5 text-sm text-background disabled:opacity-50"
          >
            Add host
          </button>
        </form>
      ) : null}
      {hosts.length === 0 ? (
        <p data-testid="ai-providers-allowlist-empty" className="text-sm text-muted-foreground">
          No private hosts are allowlisted.
        </p>
      ) : (
        <ul className="space-y-1">
          {hosts.map((item) => (
            <li
              key={item}
              data-testid={`ai-providers-allowlist-row-${item}`}
              className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5 text-sm text-foreground"
            >
              <span>{item}</span>
              {write ? (
                <button
                  type="button"
                  data-testid={`ai-providers-allowlist-remove-${item}`}
                  className="rounded-md border border-border px-2 py-1 text-xs text-foreground"
                  onClick={() => {
                    void removeGatewayAllowlistHost(item)
                      .then(onChanged)
                      .catch((err: unknown) => {
                        setError(err instanceof Error ? err.message : "The host could not be removed.");
                      });
                  }}
                >
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
