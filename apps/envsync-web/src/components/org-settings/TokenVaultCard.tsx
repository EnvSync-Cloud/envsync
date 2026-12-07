import { useEffect, useState } from "react";
import { apiRequest } from "@/api/base";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  buildDashboardCollectionWrite,
  buildDashboardSessionWrite,
  buildSettingsUpdate,
  visibleCollectionResult,
  type TokenVaultPublicItem,
  type TokenVaultSettings,
} from "@/lib/token-vault-form";

type VisibleResult = ReturnType<typeof visibleCollectionResult>;

export const TokenVaultCard = () => {
  const [settings, setSettings] = useState<TokenVaultSettings | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [collectionReference, setCollectionReference] = useState("");
  const [collectionValue, setCollectionValue] = useState("");
  const [sessionName, setSessionName] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [sessionValue, setSessionValue] = useState("");
  const [result, setResult] = useState<VisibleResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiRequest<TokenVaultSettings>("/api/token_vault/settings")
      .then((next) => {
        if (!cancelled) setSettings(next);
      })
      .catch(() => {
        if (!cancelled) setError("Token vault settings could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const onToggle = async (enabled: boolean) => {
    setSaving(true);
    setError("");
    const update = buildSettingsUpdate(enabled);
    try {
      const next = await apiRequest<TokenVaultSettings>(update.path, {
        method: update.method,
        body: JSON.stringify(update.body),
      });
      setSettings(next);
    } catch {
      setError("Token vault could not be updated.");
    } finally {
      setSaving(false);
    }
  };

  const onCollect = async () => {
    setSaving(true);
    setError("");
    const write = buildDashboardCollectionWrite(collectionReference.trim(), collectionValue);
    try {
      const stored = await apiRequest<TokenVaultPublicItem>(write.path, {
        method: write.method,
        body: JSON.stringify(write.body),
      });
      setCollectionValue("");
      setResult(visibleCollectionResult(stored));
    } catch {
      setError("Token vault collection could not be stored.");
    } finally {
      setSaving(false);
    }
  };

  const onStoreSession = async () => {
    setSaving(true);
    setError("");
    const write = buildDashboardSessionWrite({
      name: sessionName.trim(),
      sessionId: sessionId.trim(),
      value: sessionValue,
    });
    try {
      const stored = await apiRequest<TokenVaultPublicItem>(write.path, {
        method: write.method,
        body: JSON.stringify(write.body),
      });
      setSessionValue("");
      setResult(visibleCollectionResult(stored));
    } catch {
      setError("Token vault session item could not be stored.");
    } finally {
      setSaving(false);
    }
  };

  const locked = !settings?.process_enabled || saving;

  return (
    <Card className="bg-card text-card-foreground border-border rounded-xl">
      <CardHeader>
        <CardTitle className="text-foreground">Token Vault</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-4 py-3">
          <div>
            <Label className="text-foreground">Enable Token Vault</Label>
            <p className="text-xs text-muted-foreground">
              {settings?.process_enabled
                ? "Managers can attach projects after an admin enables this."
                : "Token vault is off for this process."}
            </p>
          </div>
          <Switch
            checked={Boolean(settings?.org_enabled)}
            onCheckedChange={onToggle}
            disabled={!settings?.process_enabled || saving}
            aria-label="Enable Token Vault"
          />
        </div>

        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void onCollect();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="token-vault-reference" className="text-foreground">
              Collection reference
            </Label>
            <Input
              id="token-vault-reference"
              value={collectionReference}
              onChange={(event) => setCollectionReference(event.target.value)}
              className="bg-card border-border text-foreground"
              autoComplete="off"
              disabled={locked || !settings?.enabled}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="token-vault-collection-value" className="text-foreground">
              Collection value
            </Label>
            <Input
              id="token-vault-collection-value"
              type="password"
              value={collectionValue}
              onChange={(event) => setCollectionValue(event.target.value)}
              className="bg-card border-border text-foreground"
              autoComplete="new-password"
              disabled={locked || !settings?.enabled}
            />
          </div>
          <Button type="submit" disabled={locked || !settings?.enabled || !collectionReference.trim() || !collectionValue}>
            Store collection
          </Button>
        </form>

        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void onStoreSession();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="token-vault-session-name" className="text-foreground">
              Session name
            </Label>
            <Input
              id="token-vault-session-name"
              value={sessionName}
              onChange={(event) => setSessionName(event.target.value)}
              className="bg-card border-border text-foreground"
              autoComplete="off"
              disabled={locked || !settings?.enabled}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="token-vault-session-id" className="text-foreground">
              Session id
            </Label>
            <Input
              id="token-vault-session-id"
              value={sessionId}
              onChange={(event) => setSessionId(event.target.value)}
              className="bg-card border-border text-foreground"
              autoComplete="off"
              disabled={locked || !settings?.enabled}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="token-vault-session-value" className="text-foreground">
              Session value
            </Label>
            <Input
              id="token-vault-session-value"
              type="password"
              value={sessionValue}
              onChange={(event) => setSessionValue(event.target.value)}
              className="bg-card border-border text-foreground"
              autoComplete="new-password"
              disabled={locked || !settings?.enabled}
            />
          </div>
          <Button
            type="submit"
            disabled={locked || !settings?.enabled || !sessionName.trim() || !sessionId.trim() || !sessionValue}
          >
            Store session item
          </Button>
        </form>

        {result ? (
          <div className="rounded-lg border border-border px-4 py-3 text-sm">
            <p className="text-foreground">Reference {result.reference}</p>
            <p className="text-muted-foreground">Status {result.status}</p>
            <p className="text-muted-foreground">Stub {result.stub}</p>
          </div>
        ) : null}
        {error ? <p className="text-sm text-red-400">{error}</p> : null}
      </CardContent>
    </Card>
  );
};
