/**
 * Approval-policy read for Token Vault banners.
 * Uses `auto_approve_non_protected` from GET /api/token_vault/settings.
 * A missing value is not treated as on; the API returns the org's boolean.
 */
export function readAutoApproveNonProtected(
  settings: { auto_approve_non_protected?: boolean } | null | undefined,
): boolean {
  return settings?.auto_approve_non_protected === true;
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
