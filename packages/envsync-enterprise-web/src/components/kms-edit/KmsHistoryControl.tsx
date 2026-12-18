import { useEffect, useRef, useState } from "react";

import { EnterpriseApiError, isEnterpriseUiEnabled } from "../../api/client";
import {
  useKmsEditHistory,
  useRollbackKmsEdit,
  type KmsHistoryResource,
  type KmsRollbackResult,
} from "../../api/hooks";
import { HistoryDrawer, type HistoryDrawerPhase } from "./HistoryDrawer";
import {
  HISTORY_CONFLICT_NOTICE,
  HISTORY_JOB_NOTICE,
  historyReloadClearsConflict,
  initialRestore,
  reduceRestore,
  type RestoreEvent,
} from "./history-restore";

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
  const [notice, setNotice] = useState<string | null>(null);
  const [restore, setRestore] = useState(() => initialRestore(revision));
  const [reloadTick, setReloadTick] = useState(0);
  const armFresh = useRef(false);
  const requiredReload = useRef(0);
  const completedReload = useRef(0);
  const enabled = isEnterpriseUiEnabled();
  const history = useKmsEditHistory(resource, resourceId, open && enabled);
  const rollback = useRollbackKmsEdit();
  const entries = history.data?.edits ?? [];

  const identity = `${resource}:${resourceId}`;
  const [seenIdentity, setSeenIdentity] = useState(identity);
  if (seenIdentity !== identity) {
    setSeenIdentity(identity);
    armFresh.current = false;
    requiredReload.current = 0;
    completedReload.current = 0;
    setSelectedId(null);
    setNotice(null);
    setRestore(initialRestore(revision));
  } else {
    const synced = reduceRestore(restore, { type: "sync", revision });
    if (synced.state !== restore) {
      setRestore(synced.state);
    }
  }

  const apply = (event: RestoreEvent) => {
    const step = reduceRestore(restore, event);
    setRestore(step.state);
    return step;
  };

  useEffect(() => {
    if (!restore.conflictEditId || !armFresh.current || !open) return;
    if (!historyReloadClearsConflict({
      required: requiredReload.current,
      completed: completedReload.current,
    })) return;
    armFresh.current = false;
    setRestore(current => reduceRestore(current, { type: "fresh-load", revision }).state);
    setNotice(null);
  }, [open, restore.conflictEditId, revision, reloadTick]);

  let phase: HistoryDrawerPhase = "ready";
  if (!enabled || history.isError) phase = "error";
  else if (!history.data) phase = "loading";
  else if (entries.length === 0) phase = "empty";
  else if (restore.confirming) phase = "confirm";

  const close = () => {
    if (restore.conflictEditId) armFresh.current = true;
    setOpen(false);
    apply({ type: "cancel" });
    if (!restore.conflictEditId) setNotice(null);
  };

  const onConfirm = async () => {
    const entry = entries.find(item => item.id === selectedId) ?? entries[0];
    if (!entry) return;
    const step = apply({ type: "confirm", editId: entry.id, revision });
    if (step.effect.type !== "send") {
      setNotice(HISTORY_CONFLICT_NOTICE);
      return;
    }
    try {
      const result = await rollback.mutateAsync({
        id: step.effect.editId,
        revision: step.effect.revision,
        resource,
        resourceId,
      });
      setRestore(current => reduceRestore(current, { type: "restored" }).state);
      setNotice(null);
      setSelectedId(null);
      onRestored?.(result);
    } catch (err) {
      if (err instanceof EnterpriseApiError && err.code === "KMS_EDIT_CONFLICT") {
        armFresh.current = false;
        requiredReload.current += 1;
        setRestore(current => reduceRestore(current, { type: "conflict", editId: entry.id }).state);
        const current = (err.body as { current?: { revision?: number; key?: string; description?: string | null } } | null)
          ?.current;
        onConflict?.(current ?? {});
        setNotice(HISTORY_CONFLICT_NOTICE);
        return;
      }
      if (err instanceof EnterpriseApiError && err.code === "KMS_JOB_IN_PROGRESS") {
        setRestore(current => reduceRestore(current, { type: "locked" }).state);
        setNotice(HISTORY_JOB_NOTICE);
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
          if (open) {
            close();
            return;
          }
          setOpen(true);
          if (armFresh.current) {
            const generation = requiredReload.current;
            void history.refetch().then(() => {
              if (generation !== requiredReload.current) return;
              completedReload.current = generation;
              setReloadTick(value => value + 1);
            }, () => undefined);
          }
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
            apply({ type: "cancel" });
            if (!restore.conflictEditId) setNotice(null);
          }}
          onAskConfirm={() => {
            const entry = entries.find(item => item.id === selectedId) ?? entries[0];
            if (!entry) return;
            const step = apply({ type: "ask", editId: entry.id });
            if (step.effect.type === "blocked") {
              setNotice(HISTORY_CONFLICT_NOTICE);
              return;
            }
            setNotice(null);
          }}
          onConfirm={() => {
            void onConfirm();
          }}
          onCancel={() => {
            apply({ type: "cancel" });
            if (!restore.conflictEditId) setNotice(null);
          }}
          onClose={close}
        />
      )}
    </div>
  );
}
