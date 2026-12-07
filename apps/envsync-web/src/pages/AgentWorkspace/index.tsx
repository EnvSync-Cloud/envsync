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

function isOrgAdmin(user: unknown) {
  if (!user || typeof user !== "object" || !("role" in user)) return false;
  const role = (user as { role?: { is_admin?: boolean; is_master?: boolean } })
    .role;
  return Boolean(role?.is_admin || role?.is_master);
}

export function AgentWorkspacePage() {
  const { user } = useAuthContext();
  const isAdmin = isOrgAdmin(user);
  const [status, setStatus] = useState<AgentWorkspaceStatus>(
    isAdmin ? "loading" : "ready",
  );
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<TokenVaultSettings | null>(null);
  const [requests, setRequests] = useState<TokenVaultRequestItem[]>([]);
  const [providingId, setProvidingId] = useState<string | null>(null);
  const enabled = isTokenVaultEnabled(settings);

  const load = useCallback(async () => {
    setStatus("loading");
    setError("");
    try {
      const nextSettings = await getTokenVaultSettings();
      setSettings(nextSettings);
      if (!isTokenVaultEnabled(nextSettings)) {
        setRequests([]);
        setStatus("ready");
        return;
      }
      const listed = await listTokenVaultRequests();
      setRequests(listed.items);
      setStatus("ready");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Agent requests could not be loaded",
      );
      setStatus("error");
    }
  }, []);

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
