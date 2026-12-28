import { isTokenVaultEnabled, type TokenVaultRequestItem, type TokenVaultSettings } from "@/api/token-vault.api";
import { isFeatureFlagEnabled, type FeatureFlagSnapshot } from "@/lib/feature-flags";

export type AgentWorkspaceLoadResult =
  | { status: "pending" }
  | {
      status: "ready";
      settings: TokenVaultSettings | null;
      requests: TokenVaultRequestItem[];
      enabled: boolean;
    };

export function shouldFetchTokenVaultSettings(
  user: { features?: readonly string[] } | null | undefined,
  flags: FeatureFlagSnapshot | null | undefined,
): boolean {
  return isFeatureFlagEnabled("agentic_vault", flags, user);
}

/**
 * Workspace stays visible when `agentic_vault` is off. Skip GET /settings in
 * that case so a 403 does not become the error empty state.
 * `pending` means the live snapshot is still loading.
 */
export async function loadAgentWorkspace(input: {
  pending?: boolean;
  vaultFlagEnabled: boolean;
  getSettings: () => Promise<TokenVaultSettings>;
  listRequests: () => Promise<{ items: TokenVaultRequestItem[] }>;
}): Promise<AgentWorkspaceLoadResult> {
  if (input.pending) {
    return { status: "pending" };
  }
  if (!input.vaultFlagEnabled) {
    return { status: "ready", settings: null, requests: [], enabled: false };
  }
  const settings = await input.getSettings();
  if (!isTokenVaultEnabled(settings)) {
    return { status: "ready", settings, requests: [], enabled: false };
  }
  const listed = await input.listRequests();
  return { status: "ready", settings, requests: listed.items, enabled: true };
}
