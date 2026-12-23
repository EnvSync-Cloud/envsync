import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  authorizeTokenVaultRequest,
  getTokenVaultSettings,
  isTokenVaultEnabled,
  listTokenVaultRequests,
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

  async function onProvide(reference: string) {
    const request = requests.find((item) => item.reference === reference);
    setProvidingId(reference);
    try {
      await authorizeTokenVaultRequest(reference);
      setRequests((current) =>
        current.map((item) =>
          item.reference === reference ? { ...item, status: "active" } : item,
        ),
      );
      toast.success(
        request?.secret_name
          ? `Authorized. ${request.secret_name} is available to the agent.`
          : "Authorized. The reference is available to the agent.",
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "The request was not authorized",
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
      onProvide={(reference) => {
        void onProvide(reference);
      }}
    />
  );
}

export default AgentWorkspacePage;
