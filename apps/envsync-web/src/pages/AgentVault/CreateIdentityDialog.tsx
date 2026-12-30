import { useState } from "react";
import { toast } from "sonner";

import { api } from "@/api";
import type { CreateMachineIdentityInput } from "@/api/agent-vault.api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { orgAgentAccessPath } from "@/lib/app-routes";

import { StepUpNotice } from "./StepUpNotice";
import { stepUpUrlFromError } from "./step-up";

interface CreateIdentityDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (token: string) => void;
}

const LIFETIME_OPTIONS = [
  { value: "900", label: "15 minutes (default)" },
  { value: "1800", label: "30 minutes" },
  { value: "3600", label: "60 minutes (maximum)" },
];

export function CreateIdentityDialog({ open, onOpenChange, onCreated }: CreateIdentityDialogProps) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"agent" | "ci">("agent");
  const [lifetime, setLifetime] = useState("900");
  const [deviceKey, setDeviceKey] = useState("");
  const [stepUpUrl, setStepUpUrl] = useState<string | null>(null);

  const createIdentity = api.agentVault.createMachineIdentity({
    onSuccess: ({ data }) => {
      toast.success("Machine identity created");
      setName("");
      setDeviceKey("");
      setStepUpUrl(null);
      onOpenChange(false);
      onCreated(data.token);
    },
    onError: ({ error }) => {
      const url = stepUpUrlFromError(error);
      if (url) {
        setStepUpUrl(url);
        return;
      }
      toast.error(error.message || "Failed to create machine identity");
    },
  });

  const submit = () => {
    const input: CreateMachineIdentityInput = {
      name: name.trim(),
      kind,
      device_key: deviceKey.trim(),
      lifetime_seconds: Number(lifetime),
    };
    createIdentity.mutate(input);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="create-machine-identity-dialog">
        <DialogHeader>
          <DialogTitle>Create machine identity</DialogTitle>
          <DialogDescription>
            A short-lived, device-bound identity for an agent or CI job. Creation needs you to
            confirm your session. The token is shown once and never again.
          </DialogDescription>
        </DialogHeader>

        {stepUpUrl ? <StepUpNotice authorizeUrl={stepUpUrl} returnPath={orgAgentAccessPath()} /> : null}

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="machine-identity-name">Name</Label>
            <Input
              id="machine-identity-name"
              data-testid="machine-identity-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="ci-deploy"
              disabled={createIdentity.isPending}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="create-identity-dialog-kind">Kind</Label>
            <Select value={kind} onValueChange={(value) => setKind(value as "agent" | "ci")}>
              <SelectTrigger id="create-identity-dialog-kind" data-testid="machine-identity-kind">
                <SelectValue placeholder="Select kind" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="agent">Agent</SelectItem>
                <SelectItem value="ci">CI job</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="create-identity-dialog-token-lifetime">Token lifetime</Label>
            <Select value={lifetime} onValueChange={setLifetime}>
              <SelectTrigger id="create-identity-dialog-token-lifetime" data-testid="machine-identity-lifetime">
                <SelectValue placeholder="Select lifetime" />
              </SelectTrigger>
              <SelectContent>
                {LIFETIME_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="machine-identity-device-key">Device public key</Label>
            <Textarea
              id="machine-identity-device-key"
              data-testid="machine-identity-device-key"
              value={deviceKey}
              onChange={(event) => setDeviceKey(event.target.value)}
              placeholder="Paste the device public key (SPKI base64 or PEM)"
              rows={4}
              className="font-mono text-sm"
              disabled={createIdentity.isPending}
            />
            <p className="text-xs text-muted-foreground">
              Public key only — requests must prove possession of the matching private key, and a
              proof from any other device is rejected.
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={createIdentity.isPending}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={createIdentity.isPending || !name.trim() || !deviceKey.trim()}
            data-testid="machine-identity-submit"
          >
            {createIdentity.isPending ? "Creating…" : "Create identity"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
