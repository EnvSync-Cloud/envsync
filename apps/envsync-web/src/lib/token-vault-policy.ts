/**
 * Approval-policy read for Token Vault banners.
 * DEV-145 persists `auto_approve_non_protected` on GET /api/token_vault/settings.
 * Until that field is present, a missing or undefined value means auto-approve is on.
 */
export function readAutoApproveNonProtected(
  settings: object | null | undefined,
): boolean {
  if (!settings || !("auto_approve_non_protected" in settings)) return true;
  const value = (settings as { auto_approve_non_protected?: unknown })
    .auto_approve_non_protected;
  if (value === undefined) return true;
  return value === true;
}

/** Org flag `token_vault_enabled`. Missing or false stays off. */
export function tokenVaultOrgEnabled(
  settings: { org_enabled?: boolean } | null | undefined,
): boolean {
  return settings?.org_enabled === true;
}

export type TokenVaultBannerRequest = {
  protected: boolean | null;
  status: string;
};

export type TokenVaultBannerState = {
  tone: "pending" | "ok";
  label: "pending human" | "auto-approved" | "authorized · available to agent";
  showProvide: boolean;
};

export function requestBannerState(
  request: TokenVaultBannerRequest,
  settings: object | null | undefined,
): TokenVaultBannerState {
  if (request.status === "active") {
    return {
      tone: "ok",
      label: "authorized · available to agent",
      showProvide: false,
    };
  }

  const autoApprove = readAutoApproveNonProtected(settings);
  if (request.protected === false && autoApprove) {
    return { tone: "ok", label: "auto-approved", showProvide: false };
  }

  return { tone: "pending", label: "pending human", showProvide: true };
}
