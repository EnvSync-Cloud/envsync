export const TOKEN_VAULT_STUB = "********";

export type TokenVaultSettings = {
  process_enabled: boolean;
  org_enabled: boolean;
  enabled: boolean;
};

export type TokenVaultPublicItem = {
  reference: string;
  name: string;
  kind: string;
  status: string;
  stub: string;
};

export function buildMcpSecretRequest(input: { name: string; sessionId: string }) {
  return {
    channel: "mcp" as const,
    method: "POST" as const,
    path: "/api/token_vault/mcp",
    body: {
      jsonrpc: "2.0" as const,
      id: "token-vault-request",
      method: "tools/call",
      params: {
        name: "token_vault_request_secret",
        arguments: {
          name: input.name,
          session_id: input.sessionId,
        },
      },
    },
  };
}

export function buildDashboardCollectionWrite(reference: string, value: string) {
  return {
    channel: "dashboard" as const,
    method: "POST" as const,
    path: `/api/token_vault/collections/${encodeURIComponent(reference)}`,
    body: { value },
  };
}

export function buildDashboardSessionWrite(input: { name: string; sessionId: string; value: string }) {
  return {
    channel: "dashboard" as const,
    method: "POST" as const,
    path: "/api/token_vault/sessions",
    body: {
      name: input.name,
      session_id: input.sessionId,
      value: input.value,
    },
  };
}

export function buildSettingsUpdate(enabled: boolean) {
  return {
    method: "PUT" as const,
    path: "/api/token_vault/settings",
    body: { enabled },
  };
}

export function visibleCollectionResult(item: TokenVaultPublicItem) {
  return {
    reference: item.reference,
    status: item.status,
    stub: item.stub || TOKEN_VAULT_STUB,
  };
}
