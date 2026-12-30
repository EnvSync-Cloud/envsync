import { useState, useEffect } from "react";
import { toast } from "sonner";

import { orgSecretCreatePreviewKey, orgSecretEditValue, useCreateOrgSecret, type OrgSecretEditBody } from "../api/hooks";
import type { EnterpriseProvider } from "../api/types";
import { SecretEdit, type SecretDraft } from "./kms-edit/SecretEdit";
import { Button } from "@shell/components/ui/button";
import { Input } from "@shell/components/ui/input";
import { Textarea } from "@shell/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@shell/components/ui/sheet";

interface CreateOrgSecretModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providerFilter?: EnterpriseProvider;
}

export function CreateOrgSecretModal({
  open,
  onOpenChange,
  providerFilter,
}: CreateOrgSecretModalProps) {
  const createOrgSecret = useCreateOrgSecret();

  const [form, setForm] = useState({
    key: "",
    value: "",
    description: "",
    providerRefs: providerFilter ?? "",
    rotationPolicy: "manual",
    metadataRaw: "{}",
  });
  const [previewKey, setPreviewKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm({
      key: "",
      value: "",
      description: "",
      providerRefs: providerFilter ?? "",
      rotationPolicy: "manual",
      metadataRaw: "{}",
    });
    setPreviewKey(null);
  }, [open, providerFilter]);

  const draft: SecretDraft = {
    name: form.key,
    description: form.description,
    value: form.value,
  };
  const editedValue = orgSecretEditValue(form.value);
  const createBody: OrgSecretEditBody = {
    name: form.key.trim(),
    description: form.description.trim() || null,
    ...(editedValue !== undefined ? { value: editedValue } : {}),
  };
  const providerRefs = form.providerRefs.trim();
  const metadataRaw = form.metadataRaw.trim();
  const payloadKey = orgSecretCreatePreviewKey({
    name: createBody.name,
    description: createBody.description,
    value: editedValue,
    providerRefs,
    rotationPolicy: form.rotationPolicy,
    metadataRaw,
  });
  const previewFresh = previewKey === payloadKey && form.key.trim().length > 0 && editedValue !== undefined;
  const metadataSet = metadataRaw.length > 0 && metadataRaw !== "{}";
  const createPreview = previewFresh
    ? {
        diff: [
          { field: "name", before: null, after: createBody.name },
          ...(createBody.description
            ? [{ field: "description", before: null, after: createBody.description }]
            : []),
          { field: "provider_refs", before: null, after: providerRefs.length > 0 ? providerRefs : null },
          { field: "rotation_policy", before: null, after: form.rotationPolicy },
          ...(metadataSet ? [{ field: "metadata", before: null, after: "included" }] : []),
        ],
        value_change: "value will be stored" as const,
      }
    : null;

  const handlePreview = () => {
    if (!form.key.trim() || !form.value.trim()) {
      toast.error("Key and value are required.");
      setPreviewKey(null);
      return;
    }
    setPreviewKey(payloadKey);
  };

  const handleConfirm = async () => {
    if (!previewFresh) return;
    try {
      const providerRefs = form.providerRefs
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
      let metadataExtra: Record<string, unknown> = {};
      try {
        metadataExtra = JSON.parse(form.metadataRaw) as Record<string, unknown>;
      } catch {
        toast.error("Advanced metadata must be JSON.");
        return;
      }
      await createOrgSecret.mutateAsync({
        key: form.key.trim(),
        value: form.value,
        description: form.description.trim() || null,
        metadata: {
          ...metadataExtra,
          ...(providerRefs.length > 0 ? { provider_refs: providerRefs } : {}),
          ...(form.rotationPolicy ? { rotation_policy: form.rotationPolicy } : {}),
        },
      });
      toast.success("Org secret created. The value is not shown.");
      onOpenChange(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to create org secret.";
      toast.error(form.value && message.includes(form.value) ? "Failed to create org secret." : message);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full border-border bg-card sm:max-w-lg overflow-y-auto"
      >
        <SheetHeader>
          <SheetTitle className="text-foreground">Create Org Secret</SheetTitle>
          <SheetDescription className="text-tertiary">
            Create reusable secret material once, then reference it from provider connections and project mappings.
          </SheetDescription>
        </SheetHeader>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (previewFresh) void handleConfirm();
            else handlePreview();
          }}
          className="mt-6 space-y-4"
        >
          <SecretEdit
            phase="editor"
            draft={draft}
            onDraftChange={(next) => {
              setForm((prev) => ({ ...prev, key: next.name, description: next.description, value: next.value }));
            }}
            busy={createOrgSecret.isPending}
            canCommit={previewFresh}
            preview={createPreview}
            onPreview={handlePreview}
            onCommit={() => {
              void handleConfirm();
            }}
            previewLabel="Preview"
            commitLabel="Confirm"
            valuePlaceholder="Secret value"
          />

          <div className="grid grid-cols-2 gap-4">
            <label className="space-y-2">
              <span className="text-sm text-muted-foreground">Provider refs</span>
              <Input
                value={form.providerRefs}
                onChange={(event) => setForm((prev) => ({ ...prev, providerRefs: event.target.value }))}
                placeholder="github,vercel"
                className="bg-card text-foreground"
              />
            </label>
            <label htmlFor="create-org-secret-modal-rotation-policy-manual-scheduled" className="space-y-2">
              <span className="text-sm text-muted-foreground">Rotation policy</span>
              <select
                value={form.rotationPolicy}
                onChange={(event) => setForm((prev) => ({ ...prev, rotationPolicy: event.target.value }))}
                className="flex h-10 w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground"
              >
                <option value="manual">manual</option>
                <option value="scheduled">scheduled</option>
                <option value="external">external</option>
              </select>
            </label>
          </div>

          <details className="rounded-lg border border-border p-3">
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Advanced metadata JSON</summary>
            <div className="mt-3">
              <Textarea
                id="create-org-secret-modal-rotation-policy-manual-scheduled"
                value={form.metadataRaw}
                onChange={(event) => setForm((prev) => ({ ...prev, metadataRaw: event.target.value }))}
                className="min-h-[80px] bg-card text-foreground font-mono text-xs"
              />
            </div>
          </details>

          <SheetFooter className="pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              Cancel
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
