import { Link } from "react-router-dom";

import type { TokenVaultSettings } from "@/lib/token-vault-client";
import { PageError } from "@/components/ui/page-error";
import { PageLoader } from "@/components/ui/page-loader";
import { Switch } from "@/components/ui/switch";
import { orgPreferencesPath } from "@/lib/app-routes";
import type { PreferenceSectionId } from "@/lib/preference-sections";
import {
  readAutoApproveNonProtected,
  tokenVaultOrgEnabled,
} from "@/lib/token-vault-policy";

const ALL_PREFERENCE_SECTIONS: PreferenceSectionId[] = ["token-vault", "approval-policy"];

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
    : "Non-protected: a person approves each release.";
}

export function TokenVaultPreferences({
  isAdmin,
  status,
  error,
  settings,
  saving,
  onRetry,
  onEnabledChange,
  onAutoApproveChange,
  availableSections = ALL_PREFERENCE_SECTIONS,
}: {
  isAdmin: boolean;
  status: PreferencesViewStatus;
  error?: string;
  settings: TokenVaultSettings | null;
  saving?: boolean;
  onRetry?: () => void;
  onEnabledChange?: (enabled: boolean) => void;
  onAutoApproveChange?: (autoApprove: boolean) => void;
  availableSections?: readonly PreferenceSectionId[];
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
  const showTokenVault = availableSections.includes("token-vault");
  const showApprovalPolicy = availableSections.includes("approval-policy");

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

      {showTokenVault || showApprovalPolicy ? (
        <section className="rounded-xl border border-border bg-card p-5">
          {showTokenVault ? (
            <>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-medium text-foreground">Token Vault</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Agents ask for a secret by name. EnvSync injects the value when the job runs.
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
                  ? "On. Agents can request secrets."
                  : "Off. Agents cannot request secrets."}
              </p>
            </>
          ) : null}

          {showApprovalPolicy ? (
            <div
              className={showTokenVault ? "mt-4 border-t border-border pt-4" : undefined}
              data-testid="token-vault-approval-policy"
            >
              <h2 className="text-sm font-medium text-foreground">
                Approval Policy
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Protected environments always need approval. Other environments follow the switch.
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
                    A person approves each release. This stays on.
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
                    When this is on, the agent continues without a person. Each release stays in the audit log.
                  </p>
                </div>
                <Switch
                  checked={readAutoApproveNonProtected(settings)}
                  disabled={Boolean(saving) || !onAutoApproveChange}
                  onCheckedChange={onAutoApproveChange}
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
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
