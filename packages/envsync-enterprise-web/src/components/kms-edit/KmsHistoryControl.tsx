import { useState } from "react";

import { EnterpriseApiError, isEnterpriseUiEnabled } from "../../api/client";
import {
  useKmsEditHistory,
  useRollbackKmsEdit,
  type KmsHistoryResource,
  type KmsRollbackResult,
} from "../../api/hooks";
import { HistoryDrawer, type HistoryDrawerPhase } from "./HistoryDrawer";

const LANE_LABEL: Record<KmsHistoryResource, string> = {
  config: "Configuration",
  key: "Credential",
  secret: "Secret",
};

export type KmsHistoryControlProps = {
  resource: KmsHistoryResource;
  resourceId: string;
  revision: number;
  onRestored?: (result: KmsRollbackResult) => void;
  onConflict?: (current: { revision?: number; key?: string; description?: string | null }) => void;
};

export function KmsHistoryControl({
  resource,
  resourceId,
  revision,
  onRestored,
  onConflict,
}: KmsHistoryControlProps) {
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const enabled = isEnterpriseUiEnabled();
  const history = useKmsEditHistory(resource, resourceId, open && enabled);
  const rollback = useRollbackKmsEdit();
  const entries = history.data?.edits ?? [];

  let phase: HistoryDrawerPhase = "ready";
  if (!enabled || history.isError) phase = "error";
  else if (!history.data) phase = "loading";
  else if (entries.length === 0) phase = "empty";
  else if (confirming) phase = "confirm";

  const close = () => {
    setOpen(false);
    setConfirming(false);
    setNotice(null);
  };

  const onConfirm = async () => {
    const entry = entries.find(item => item.id === selectedId) ?? entries[0];
    if (!entry) return;
    try {
      const result = await rollback.mutateAsync({ id: entry.id, revision });
      setConfirming(false);
      setNotice(null);
      setSelectedId(null);
      onRestored?.(result);
    } catch (err) {
      if (err instanceof EnterpriseApiError && err.code === "KMS_EDIT_CONFLICT") {
        const current = (err.body as { current?: { revision?: number; key?: string; description?: string | null } } | null)
          ?.current;
        onConflict?.(current ?? {});
        setNotice("This resource changed since it was loaded.");
        return;
      }
      setNotice("Restore failed.");
    }
  };

  return (
    <div data-kms-history-control={resource} className="space-y-3">
      <button
        type="button"
        className="rounded-md border border-border px-3 py-1.5 text-sm"
        aria-expanded={open}
        aria-label={`${LANE_LABEL[resource]} history`}
        onClick={() => {
          if (open) close();
          else setOpen(true);
        }}
      >
        {open ? "Hide history" : "History"}
      </button>
      {open && (
        <HistoryDrawer
          phase={phase}
          entries={entries}
          selectedId={selectedId}
          errorMessage={enabled ? "Failed to load edit history" : "Edit history is unavailable."}
          notice={notice}
          busy={rollback.isPending}
          onRetry={() => {
            void history.refetch();
          }}
          onSelect={id => {
            setSelectedId(id);
            setConfirming(false);
            setNotice(null);
          }}
          onAskConfirm={() => {
            setNotice(null);
            setConfirming(true);
          }}
          onConfirm={() => {
            void onConfirm();
          }}
          onCancel={() => {
            setConfirming(false);
            setNotice(null);
          }}
          onClose={close}
        />
      )}
    </div>
  );
}
