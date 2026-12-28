import { tokenVaultOrgEnabled } from "./token-vault-policy";

export const TOKEN_VAULT_STUB = "********";

export type TokenVaultSettings = {
  process_enabled?: boolean;
  org_enabled?: boolean;
  enabled?: boolean;
  auto_approve_non_protected?: boolean;
  protected_requires_approval?: boolean;
};

export type TokenVaultRequestItem = {
  reference: string;
  secret_name: string;
  agent_label: string;
  app_name: string;
  environment_type: string;
  protected: boolean | null;
  session_id: string;
  status: "active" | "pending_collection";
  stub: typeof TOKEN_VAULT_STUB;
};

export type TokenVaultRequestFn = (
  path: string,
  init?: RequestInit,
) => Promise<unknown>;

export function tokenVaultEnabledPutBody(enabled: boolean): {
  enabled: boolean;
} {
  return { enabled };
}

export function isTokenVaultEnabled(
  settings: TokenVaultSettings | null | undefined,
) {
  return tokenVaultOrgEnabled(settings);
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

export function normalizeTokenVaultRequest(
  raw: Record<string, unknown>,
): TokenVaultRequestItem {
  return {
    reference: text(raw.reference),
    secret_name: text(raw.secret_name) || text(raw.name),
    agent_label: text(raw.agent_label) || "Agent",
    app_name: text(raw.app_name),
    environment_type: text(raw.environment_type),
    protected:
      raw.protected === true ? true : raw.protected === false ? false : null,
    session_id: text(raw.session_id),
    status: raw.status === "active" ? "active" : "pending_collection",
    stub: TOKEN_VAULT_STUB,
  };
}

export async function listTokenVaultRequests(request: TokenVaultRequestFn) {
  const body = (await request("/api/token_vault/requests")) as {
    items?: Array<Record<string, unknown>>;
  };
  const items = Array.isArray(body?.items)
    ? body.items.map(normalizeTokenVaultRequest)
    : [];
  return { items };
}

export function authorizeTokenVaultRequestInit(reference: string) {
  return {
    path: `/api/token_vault/requests/${encodeURIComponent(reference)}/authorize`,
    init: {
      method: "POST",
      body: JSON.stringify({}),
    } satisfies RequestInit,
  };
}

export function saveTokenVaultEnabled(
  enabled: boolean,
  request: TokenVaultRequestFn,
) {
  return request("/api/token_vault/settings", {
    method: "PUT",
    body: JSON.stringify(tokenVaultEnabledPutBody(enabled)),
  }) as Promise<TokenVaultSettings>;
}

export function saveTokenVaultAutoApprove(
  autoApprove: boolean,
  request: TokenVaultRequestFn,
) {
  return request("/api/token_vault/settings", {
    method: "PUT",
    body: JSON.stringify({ auto_approve_non_protected: autoApprove }),
  }) as Promise<TokenVaultSettings>;
}

export function storeTokenVaultCollectionInit(reference: string, value: string) {
  return {
    path: `/api/token_vault/collections/${encodeURIComponent(reference)}`,
    init: {
      method: "POST",
      body: JSON.stringify({ value }),
    } satisfies RequestInit,
  };
}

export function storeTokenVaultCollection(
  reference: string,
  value: string,
  request: TokenVaultRequestFn,
) {
  const call = storeTokenVaultCollectionInit(reference, value);
  return request(call.path, call.init) as Promise<Record<string, unknown>>;
}

export function authorizeTokenVaultRequest(
  reference: string,
  request: TokenVaultRequestFn,
) {
  const call = authorizeTokenVaultRequestInit(reference);
  return request(call.path, call.init) as Promise<Record<string, unknown>>;
}
