import { useState } from "react";
import { Link } from "react-router-dom";

import {
  TOKEN_VAULT_STUB,
  type TokenVaultRequestItem,
  type TokenVaultSettings,
} from "@/lib/token-vault-client";
import { Button } from "@/components/ui/button";
import { PageError } from "@/components/ui/page-error";
import { PageLoader } from "@/components/ui/page-loader";
import { orgPreferencesPath } from "@/lib/app-routes";
import { requestBannerState } from "@/lib/token-vault-policy";

export type AgentWorkspaceStatus = "loading" | "error" | "ready";

function display(value: string) {
  return value.trim() ? value : "—";
}

function protectedLabel(value: boolean | null) {
  if (value === true) return "true";
  if (value === false) return "false";
  return "unknown";
}

export function PendingRequestBanners({
  requests,
  settings,
  providingId,
  onProvide,
}: {
  requests: TokenVaultRequestItem[];
  settings: TokenVaultSettings | null;
  providingId?: string | null;
  onProvide?: (reference: string, value?: string) => void;
}) {
  if (requests.length === 0) {
    return (
      <p
        data-testid="token-vault-requests-empty"
        className="text-sm text-muted-foreground"
      >
        No agent requests yet.
      </p>
    );
  }

  return (
    <div data-testid="token-vault-banners" className="space-y-3">
      {requests.map((request) => {
        const state = requestBannerState(request, settings);
        const protectedText = protectedLabel(request.protected);
        return (
          <div
            key={request.reference}
            data-testid={`token-vault-banner-${request.reference}`}
            data-protected={protectedText}
            data-banner-state={state.label}
            className={
              state.tone === "ok"
                ? "flex items-center gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3"
                : "flex items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3"
            }
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm text-foreground">
                <span className="font-medium">
                  {request.agent_label || "Agent"}
                </span>
                {" requested "}
                <span className="font-mono">{request.secret_name}</span>{" "}
                <span className="text-xs text-muted-foreground">
                  {state.label}
                </span>
              </p>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>
                  <span className="mr-1">App / project</span>
                  {display(request.app_name)}
                </span>
                <span>
                  <span className="mr-1">Environment type</span>
                  {display(request.environment_type)}
                </span>
                <span>
                  <span className="mr-1">Protected</span>
                  <span
                    className={
                      request.protected === true
                        ? "rounded border border-red-500/40 px-1.5 font-mono text-red-400"
                        : request.protected === false
                          ? "rounded border border-emerald-500/40 px-1.5 font-mono text-emerald-400"
                          : "rounded border border-border px-1.5 font-mono"
                    }
                  >
                    {protectedText}
                  </span>
                </span>
                <span>
                  <span className="mr-1">Secret</span>
                  <span className="font-mono">{request.secret_name}</span>
                </span>
                <span>
                  <span className="mr-1">Session</span>
                  {display(request.session_id)}
                </span>
              </div>
            </div>
            {state.showProvide ? (
              <ProvideControls
                reference={request.reference}
                providing={providingId === request.reference}
                onProvide={onProvide}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function ProvideControls({
  reference,
  providing,
  onProvide,
}: {
  reference: string;
  providing: boolean;
  onProvide?: (reference: string, value?: string) => void;
}) {
  const [value, setValue] = useState("");
  return (
    <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center">
      <label className="sr-only" htmlFor={`collect-${reference}`}>
        New secret value
      </label>
      <input
        id={`collect-${reference}`}
        type="password"
        autoComplete="off"
        data-testid={`collect-${reference}`}
        placeholder="New value (optional)"
        value={value}
        disabled={providing}
        onChange={(event) => setValue(event.target.value)}
        className="h-9 w-44 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
      />
      <Button
        type="button"
        data-testid={`provide-${reference}`}
        disabled={providing}
        onClick={() => onProvide?.(reference, value)}
      >
        Provide
      </Button>
    </div>
  );
}

export function AuthorizedRequestTable({
  requests,
}: {
  requests: TokenVaultRequestItem[];
}) {
  const authorized = requests.filter((request) => request.status === "active");
  return (
    <section
      data-testid="token-vault-authorized"
      className="rounded-xl border border-border bg-card p-5"
    >
      <h2 className="text-sm font-medium text-foreground">
        Authorized requests
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Authorized references. This table shows a stub only. Provide can
        authorize a standing key or store a collected value.
      </p>
      <table className="mt-3 w-full text-left text-sm">
        <thead>
          <tr className="border-b border-border text-xs text-muted-foreground">
            <th className="py-2 pr-3 font-medium">Name</th>
            <th className="py-2 pr-3 font-medium">Session</th>
            <th className="py-2 pr-3 font-medium">Value</th>
            <th className="py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {authorized.map((request) => (
            <tr
              key={request.reference}
              className="border-b border-border"
              data-testid={`authorized-${request.reference}`}
            >
              <td className="py-2 pr-3 font-mono">{request.secret_name}</td>
              <td className="py-2 pr-3">{display(request.session_id)}</td>
              <td
                className="py-2 pr-3 font-mono"
                data-testid={`token-vault-stub-${request.reference}`}
              >
                {TOKEN_VAULT_STUB}
              </td>
              <td className="py-2">active</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function AgentWorkspaceView({
  isAdmin,
  status,
  error,
  enabled,
  settings,
  requests,
  providingId,
  onRetry,
  onProvide,
}: {
  isAdmin: boolean;
  status: AgentWorkspaceStatus;
  error?: string;
  enabled: boolean;
  settings: TokenVaultSettings | null;
  requests: TokenVaultRequestItem[];
  providingId?: string | null;
  onRetry?: () => void;
  onProvide?: (reference: string, value?: string) => void;
}) {
  if (!isAdmin) {
    return (
      <section
        data-testid="token-vault-workspace-forbidden"
        className="space-y-2"
      >
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Agent workspace
        </h1>
        <p className="text-sm text-muted-foreground">
          Only org admins can review agent requests.
        </p>
      </section>
    );
  }

  if (status === "loading") {
    return (
      <div data-testid="token-vault-workspace-loading">
        <PageLoader message="Loading agent requests…" />
      </div>
    );
  }

  if (status === "error") {
    return (
      <div data-testid="token-vault-workspace-error">
        <PageError
          title="Agent requests could not be loaded"
          message={error || "Agent requests could not be loaded"}
          onRetry={onRetry}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="token-vault-workspace">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Agent workspace
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Pending collection requests appear next to the agent&apos;s work.
        </p>
      </div>
      {enabled ? (
        <>
          <PendingRequestBanners
            requests={requests}
            settings={settings}
            providingId={providingId}
            onProvide={onProvide}
          />
          <AuthorizedRequestTable requests={requests} />
        </>
      ) : (
        <div
          data-testid="token-vault-locked"
          className="rounded-xl border border-dashed border-border px-6 py-10 text-center text-sm text-muted-foreground"
        >
          Token Vault is off, so agents can&apos;t request secrets. Turn it on
          in{" "}
          <Link to={orgPreferencesPath()} className="text-foreground underline">
            Admin › Preferences
          </Link>
          .
        </div>
      )}
    </div>
  );
}
