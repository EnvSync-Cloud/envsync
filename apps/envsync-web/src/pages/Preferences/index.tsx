import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  getTokenVaultSettings,
  saveTokenVaultAutoApprove,
  saveTokenVaultEnabled,
  type TokenVaultSettings,
} from "@/api/token-vault.api";
import {
  TokenVaultPreferences,
  type PreferencesViewStatus,
} from "@/components/token-vault/preferences-card";
import { useAuthContext } from "@/contexts/auth";
import { useFeatureFlagSnapshot } from "@/hooks/useFeatureFlag";
import {
  availablePreferenceSections,
  type PreferenceSectionId,
} from "@/lib/preference-sections";

function isOrgAdmin(user: unknown) {
  if (!user || typeof user !== "object" || !("role" in user)) return false;
  const role = (user as { role?: { is_admin?: boolean; is_master?: boolean } })
    .role;
  return Boolean(role?.is_admin || role?.is_master);
}

export function PreferencesPage() {
  const { user } = useAuthContext();
  const flags = useFeatureFlagSnapshot();
  const isAdmin = isOrgAdmin(user);
  const availableSections = availablePreferenceSections(user, flags)
    .map((section) => section.id)
    .filter((id): id is PreferenceSectionId =>
      id === "token-vault" || id === "approval-policy",
    );
  const needsVaultSettings =
    availableSections.includes("token-vault") || availableSections.includes("approval-policy");
  const [status, setStatus] = useState<PreferencesViewStatus>(
    isAdmin && needsVaultSettings ? "loading" : "ready",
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
    if (!isAdmin || !needsVaultSettings) return;
    void load();
  }, [isAdmin, needsVaultSettings, load]);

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

  async function onAutoApproveChange(autoApprove: boolean) {
    setSaving(true);
    try {
      const next = await saveTokenVaultAutoApprove(autoApprove);
      setSettings(next);
      toast.success(
        autoApprove
          ? "Non-protected environments auto-approve."
          : "Non-protected environments need approval.",
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Approval policy was not updated",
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
      availableSections={availableSections}
      onRetry={() => {
        void load();
      }}
      onEnabledChange={(enabled) => {
        void onEnabledChange(enabled);
      }}
      onAutoApproveChange={(autoApprove) => {
        void onAutoApproveChange(autoApprove);
      }}
    />
  );
}

export default PreferencesPage;
