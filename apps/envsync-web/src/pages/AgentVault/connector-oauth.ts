const STORAGE_PREFIX = "envsync.connector-oauth.";

export type ConnectorOAuthReturn = {
  group: string;
  integrationId: string;
};

export function storeConnectorOAuthReturn(state: string, group: string, integrationId: string) {
  if (!state || !group || !integrationId) return;
  sessionStorage.setItem(STORAGE_PREFIX + state, JSON.stringify({ group, integrationId } satisfies ConnectorOAuthReturn));
}

export function takeConnectorOAuthReturn(state: string): ConnectorOAuthReturn | null {
  if (!state) return null;
  const key = STORAGE_PREFIX + state;
  const raw = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.group !== "string" || typeof record.integrationId !== "string") return null;
    if (!record.group || !record.integrationId) return null;
    return { group: record.group, integrationId: record.integrationId };
  } catch {
    return null;
  }
}

export function connectorConnectionLabel(status: string): string {
  if (status === "active") return "Connected";
  if (status === "needs_reauth") return "Needs re-authorization";
  if (status === "pending_auth") return "Needs authorization";
  return status;
}

export function connectorNeedsAuthorization(status: string): boolean {
  return status === "pending_auth" || status === "needs_reauth";
}

export function connectorOAuthCallbackUrl(): string {
  return `${window.location.origin}/org/agent-access/oauth/callback`;
}
