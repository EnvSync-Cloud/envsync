import { useState } from "react";

import type { Passkey } from "@/api/account.api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { confirmAction } from "@/components/ui/confirm";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { decodeCreateOptions, encodeAttestation } from "@/lib/webauthn";

interface PasskeysCardProps {
  passkeys: Passkey[];
  error?: string;
  isWorking: boolean;
  onBegin: () => Promise<{ challenge_id: string; publicKey: Record<string, unknown> }>;
  onFinish: (payload: {
    challenge_id: string;
    credential: Record<string, unknown>;
    name?: string;
  }) => Promise<unknown>;
  onRename: (id: string, name: string) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
}

function formatWhen(value?: string | null) {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString();
}

export const PasskeysCard = ({
  passkeys,
  error,
  isWorking,
  onBegin,
  onFinish,
  onRename,
  onDelete,
}: PasskeysCardProps) => {
  const [name, setName] = useState("");
  const [localError, setLocalError] = useState<string>();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const addPasskey = async () => {
    setLocalError(undefined);
    if (!window.PublicKeyCredential || !navigator.credentials?.create) {
      setLocalError("Passkeys are not available in this browser.");
      return;
    }
    try {
      const started = await onBegin();
      const credential = await navigator.credentials.create({
        publicKey: decodeCreateOptions(started.publicKey),
      });
      if (!credential) {
        setLocalError("Passkey creation was cancelled.");
        return;
      }
      await onFinish({
        challenge_id: started.challenge_id,
        credential: encodeAttestation(credential as PublicKeyCredential),
        name: name.trim() || undefined,
      });
      setName("");
    } catch (cause) {
      if (cause instanceof DOMException && (cause.name === "NotAllowedError" || cause.name === "AbortError")) {
        setLocalError("Passkey creation was cancelled.");
        return;
      }
      setLocalError(cause instanceof Error ? cause.message : "That passkey could not be saved.");
    }
  };

  const saveRename = async (id: string) => {
    const next = renameValue.trim();
    if (!next) {
      setLocalError("Enter a name for this passkey.");
      return;
    }
    await onRename(id, next);
    setRenamingId(null);
    setRenameValue("");
  };

  const removePasskey = async (passkey: Passkey) => {
    const ok = await confirmAction({
      title: `Remove ${passkey.name}?`,
      description: "You won't be able to use it to sign in.",
      action: "Remove passkey",
    });
    if (!ok) return;
    await onDelete(passkey.id);
  };

  const shownError = localError || error;

  return (
    <Card className="rounded-xl border-border bg-card text-card-foreground">
      <CardHeader>
        <CardTitle className="text-foreground">Passkeys</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Use a passkey on this device or a security key to sign in without a password.
        </p>
        {passkeys.length === 0 ? (
          <p className="text-sm text-muted-foreground">No passkeys yet.</p>
        ) : (
          <ul className="space-y-3">
            {passkeys.map((passkey) => (
              <li
                key={passkey.id}
                className="flex flex-col gap-2 rounded-lg border border-border px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  {renamingId === passkey.id ? (
                    <Input
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      maxLength={64}
                      aria-label="Passkey name"
                    />
                  ) : (
                    <p className="truncate font-medium text-foreground">{passkey.name}</p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Added {formatWhen(passkey.created_at)} · Last used {formatWhen(passkey.last_used_at)}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {renamingId === passkey.id ? (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void saveRename(passkey.id)}
                        disabled={isWorking}
                      >
                        Save
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setRenamingId(null);
                          setRenameValue("");
                        }}
                        disabled={isWorking}
                      >
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setRenamingId(passkey.id);
                          setRenameValue(passkey.name);
                          setLocalError(undefined);
                        }}
                        disabled={isWorking}
                      >
                        Rename
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void removePasskey(passkey)}
                        disabled={isWorking}
                      >
                        Remove
                      </Button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="max-w-xs space-y-2">
          <Label htmlFor="passkey-name">Name (optional)</Label>
          <Input
            id="passkey-name"
            value={name}
            maxLength={64}
            onChange={(event) => setName(event.target.value)}
            placeholder="Laptop"
          />
        </div>
        {shownError ? <p className="text-sm text-destructive-text">{shownError}</p> : null}
        <Button variant="outline" onClick={() => void addPasskey()} disabled={isWorking}>
          {isWorking ? "Waiting…" : "Add passkey"}
        </Button>
      </CardContent>
    </Card>
  );
};
