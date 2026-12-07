import { Link } from "react-router-dom";

import type { TokenVaultSettings } from "@/lib/token-vault-client";
import { PageError } from "@/components/ui/page-error";
import { PageLoader } from "@/components/ui/page-loader";
import { Switch } from "@/components/ui/switch";
import { orgPreferencesPath } from "@/lib/app-routes";
import {
  readAutoApproveNonProtected,
  tokenVaultOrgEnabled,
} from "@/lib/token-vault-policy";

export type PreferencesViewStatus = "loading" | "error" | "ready";

export function PreferencesSettingsLink() {
  return (
    <Link
      to={orgPreferencesPath()}
      data-testid="token-vault-preferences-link"
      className="mt-3 block text-sm text-accent-ink"
    >
      Preferences
    </Link>
  );
}

function policyNote(settings: TokenVaultSettings | null) {
  return readAutoApproveNonProtected(settings)
    ? "Non-protected: auto-approve is on."
    : "Non-protected: auto-approve is off, so a human authorizes every request.";
}

export function TokenVaultPreferences({
  isAdmin,
  status,
  error,
  settings,
  saving,
  onRetry,
  onEnabledChange,
}: {
  isAdmin: boolean;
  status: PreferencesViewStatus;
  error?: string;
  settings: TokenVaultSettings | null;
  saving?: boolean;
  onRetry?: () => void;
  onEnabledChange?: (enabled: boolean) => void;
}) {
  if (!isAdmin) {
    return (
      <section
        data-testid="token-vault-preferences-forbidden"
        className="space-y-2"
      >
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Preferences
        </h1>
        <p className="text-sm text-muted-foreground">
          Only org admins can change these.
        </p>
      </section>
    );
  }

  if (status === "loading") {
    return (
      <div data-testid="token-vault-preferences-loading">
        <PageLoader message="Loading preferences…" />
      </div>
    );
  }

  if (status === "error") {
    return (
      <div data-testid="token-vault-preferences-error">
        <PageError
          title="Preferences could not be loaded"
          message={error || "Preferences could not be loaded"}
          onRetry={onRetry}
        />
      </div>
    );
  }

  const enabled = tokenVaultOrgEnabled(settings);

  return (
    <div className="space-y-6" data-testid="token-vault-preferences">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Preferences
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Organization-wide feature switches. Only org admins can change these.
        </p>
      </div>

      <section className="rounded-xl border border-border bg-card p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-medium text-foreground">Token Vault</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Let AI agents use your secrets by reference only. Agents never see
              real values: EnvSync injects them at execution time.
            </p>
          </div>
          <Switch
            checked={enabled}
            disabled={saving}
            onCheckedChange={onEnabledChange}
            data-testid="token-vault-toggle"
            aria-label="Token Vault"
          />
        </div>
        <p
          data-testid="token-vault-state"
          className="mt-3 text-xs text-muted-foreground"
        >
          {enabled
            ? "On. Agents can now request secrets; protected requests are authorized with one click in the agent workspace."
            : "Off (default). Agents cannot request secrets until this is on."}
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          Open: this switch may move to the Capability Gates page (
          <span className="font-mono">token-vault</span>) once it exists.
        </p>

        <div
          className="mt-4 border-t border-border pt-4"
          data-testid="token-vault-approval-policy"
        >
          <h2 className="text-sm font-medium text-foreground">
            Approval Policy
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Decides whether a human must approve before a secret is released or
            a command runs with it. It follows each environment&apos;s existing
            type: environments of type{" "}
            <span className="font-mono">protected</span> always require
            approval.
          </p>

          <div className="mt-3 flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">
                Protected environments
                <span className="ml-2 rounded border border-red-500/40 px-1.5 py-0.5 font-mono text-[11px] text-red-400">
                  env type: protected
                </span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Human approval is always required before any secret is released
                or any command is executed. This can&apos;t be turned off.
              </p>
            </div>
            <span className="shrink-0 text-xs text-muted-foreground">
              Always on
            </span>
          </div>

          <div className="mt-3 flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">
                Non-protected environments
                <span className="ml-2 rounded border border-emerald-500/40 px-1.5 py-0.5 font-mono text-[11px] text-emerald-400">
                  all other env types
                </span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Auto-approve: the agent proceeds without human involvement.
                Every release is still written to the audit log.
              </p>
            </div>
            <Switch
              checked={readAutoApproveNonProtected(settings)}
              disabled
              data-testid="approval-policy-non-protected"
              aria-label="Non-protected environments auto-approve"
            />
          </div>
          <p
            data-testid="approval-policy-state"
            className="mt-3 text-xs text-muted-foreground"
          >
            {policyNote(settings)}
          </p>
        </div>
      </section>
    </div>
  );
}
