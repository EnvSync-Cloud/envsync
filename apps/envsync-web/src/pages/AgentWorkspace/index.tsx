import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { ApiRequestError } from "@/api/base";
import {
  authorizeTokenVaultRequest,
  getTokenVaultSettings,
  isTokenVaultEnabled,
  listTokenVaultRequests,
  storeTokenVaultCollection,
  type TokenVaultRequestItem,
  type TokenVaultSettings,
} from "@/api/token-vault.api";
import {
  AgentWorkspaceView,
  type AgentWorkspaceStatus,
} from "@/components/token-vault/request-banners";
import { useAuthContext } from "@/contexts/auth";
import { useFeatureFlagSnapshot } from "@/hooks/useFeatureFlag";
import { loadAgentWorkspace, shouldFetchTokenVaultSettings } from "./load-workspace";

function isOrgAdmin(user: unknown) {
  if (!user || typeof user !== "object" || !("role" in user)) return false;
  const role = (user as { role?: { is_admin?: boolean; is_master?: boolean } })
    .role;
  return Boolean(role?.is_admin || role?.is_master);
}

export function AgentWorkspacePage() {
  const { user } = useAuthContext();
  const flags = useFeatureFlagSnapshot();
  const isAdmin = isOrgAdmin(user);
  const [status, setStatus] = useState<AgentWorkspaceStatus>(
    isAdmin ? "loading" : "ready",
  );
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<TokenVaultSettings | null>(null);
  const [requests, setRequests] = useState<TokenVaultRequestItem[]>([]);
  const [providingId, setProvidingId] = useState<string | null>(null);
  const enabled = isTokenVaultEnabled(settings);
  const flagsPending = flags === undefined;
  const vaultFlagEnabled = shouldFetchTokenVaultSettings(user, flags);

  const load = useCallback(async () => {
    setStatus("loading");
    setError("");
    try {
      const next = await loadAgentWorkspace({
        pending: flagsPending,
        vaultFlagEnabled,
        getSettings: getTokenVaultSettings,
        listRequests: listTokenVaultRequests,
      });
      if (next.status === "pending") return;
      setSettings(next.settings);
      setRequests(next.requests);
      setStatus("ready");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Agent requests could not be loaded",
      );
      setStatus("error");
    }
  }, [flagsPending, vaultFlagEnabled]);

  useEffect(() => {
    if (!isAdmin) return;
    void load();
  }, [isAdmin, load]);

  async function onProvide(reference: string, value?: string) {
    const request = requests.find((item) => item.reference === reference);
    const collected = typeof value === "string" ? value.trim() : "";
    setProvidingId(reference);
    try {
      if (collected) {
        await storeTokenVaultCollection(reference, collected);
        toast.success(
          request?.secret_name
            ? `Stored a new value for ${request.secret_name}. The agent can use this reference.`
            : "Stored a new value. The agent can use this reference.",
        );
      } else {
        await authorizeTokenVaultRequest(reference);
        toast.success(
          request?.secret_name
            ? `Authorized. ${request.secret_name} is available to the agent.`
            : "Authorized. The reference is available to the agent.",
        );
      }
      setRequests((current) =>
        current.map((item) =>
          item.reference === reference ? { ...item, status: "active" } : item,
        ),
      );
    } catch (err) {
      const code = err instanceof ApiRequestError ? err.code : "";
      toast.error(
        code === "TOKEN_VAULT_NOT_READY"
          ? "No standing key exists for this name. Enter a new value to store it."
          : err instanceof Error
            ? err.message
            : "The request was not provided",
      );
    } finally {
      setProvidingId(null);
    }
  }

  return (
    <AgentWorkspaceView
      isAdmin={isAdmin}
      status={status}
      error={error}
      enabled={enabled}
      settings={settings}
      requests={requests}
      providingId={providingId}
      onRetry={() => {
        void load();
      }}
      onProvide={(reference, value) => {
        void onProvide(reference, value);
      }}
    />
  );
}

export default AgentWorkspacePage;
