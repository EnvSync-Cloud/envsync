import { useEffect, useState } from "react";

import { ConnectorLogo } from "@/components/ConnectorLogo";
import { connectorLogoParseError, parseConnectorLogoUrlInput } from "@/lib/connector-logo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type EditConnectorLogoDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  logoUrl: string | null;
  isSubmitting: boolean;
  onSave: (logoUrl: string) => void;
};

export function EditConnectorLogoDialog({
  open,
  onOpenChange,
  name,
  logoUrl,
  isSubmitting,
  onSave,
}: EditConnectorLogoDialogProps) {
  const [value, setValue] = useState(logoUrl ?? "");
  const [initial, setInitial] = useState(logoUrl ?? "");
  useEffect(() => {
    if (open) {
      setValue(logoUrl ?? "");
      setInitial(logoUrl ?? "");
    }
  }, [open, logoUrl]);

  const parsed = parseConnectorLogoUrlInput(value);
  const previewUrl = parsed.ok ? parsed.value : null;
  const logoError = connectorLogoParseError(parsed);
  const canSave = parsed.ok && !isSubmitting && (parsed.value ?? "") !== initial;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="edit-connector-logo-dialog">
        <DialogHeader>
          <DialogTitle>Connector logo</DialogTitle>
          <DialogDescription>
            HTTPS URL or bundled path. Leave empty to use the catalog logo or a monogram.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-start gap-3">
          <ConnectorLogo name={name} logoUrl={previewUrl} size="lg" />
          <div className="min-w-0 flex-1 space-y-2">
            <Label htmlFor="edit-connector-logo-url">Logo URL</Label>
            <Input
              id="edit-connector-logo-url"
              data-testid="edit-connector-logo-url"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder="https://example.com/logo.svg"
            />
            {logoError ? (
              <p className="text-xs text-destructive-text" data-testid="connector-logo-error">
                {logoError}
              </p>
            ) : null}
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            data-testid="edit-connector-logo-save"
            disabled={!canSave}
            onClick={() => {
              if (!parsed.ok) return;
              onSave(parsed.value ?? "");
            }}
          >
            Save logo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
