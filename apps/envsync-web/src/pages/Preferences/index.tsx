import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  getTokenVaultSettings,
  saveTokenVaultEnabled,
  type TokenVaultSettings,
} from "@/api/token-vault.api";
import {
  TokenVaultPreferences,
  type PreferencesViewStatus,
} from "@/components/token-vault/preferences-card";
import { useAuthContext } from "@/contexts/auth";

function isOrgAdmin(user: unknown) {
  if (!user || typeof user !== "object" || !("role" in user)) return false;
  const role = (user as { role?: { is_admin?: boolean; is_master?: boolean } })
    .role;
  return Boolean(role?.is_admin || role?.is_master);
}

export function PreferencesPage() {
  const { user } = useAuthContext();
  const isAdmin = isOrgAdmin(user);
  const [status, setStatus] = useState<PreferencesViewStatus>(
    isAdmin ? "loading" : "ready",
  );
  const [settings, setSettings] = useState<TokenVaultSettings | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setStatus("loading");
    setError("");
    try {
      setSettings(await getTokenVaultSettings());
      setStatus("ready");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Preferences could not be loaded",
      );
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    void load();
  }, [isAdmin, load]);

  async function onEnabledChange(enabled: boolean) {
    setSaving(true);
    try {
      const next = await saveTokenVaultEnabled(enabled);
      setSettings(next);
      toast.success(enabled ? "Token Vault enabled." : "Token Vault disabled.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Token Vault was not updated",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <TokenVaultPreferences
      isAdmin={isAdmin}
      status={status}
      error={error}
      settings={settings}
      saving={saving}
      onRetry={() => {
        void load();
      }}
      onEnabledChange={(enabled) => {
        void onEnabledChange(enabled);
      }}
    />
  );
}

export default PreferencesPage;
