export type HistoryDrawerPhase = "loading" | "empty" | "error" | "ready" | "confirm";

export type HistoryFieldChange = {
  field?: string;
  before?: string | null;
  after?: string | null;
  rollback?: boolean;
};

export type HistoryEntry = {
  id: string;
  revision: number;
  actor?: string | null;
  time?: string;
  field_changes?: HistoryFieldChange[];
  restores_value?: boolean;
};

export type HistoryDrawerProps = {
  phase: HistoryDrawerPhase;
  errorMessage?: string;
  onRetry?: () => void;
  entries?: HistoryEntry[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onAskConfirm?: () => void;
  onConfirm?: () => void;
  onCancel?: () => void;
  onClose?: () => void;
  busy?: boolean;
  notice?: string | null;
};

const TEXT_FIELDS = new Set([
  "source",
  "status",
  "key_ref",
  "region",
  "credential_secret_id",
  "description",
]);

function safeText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200) return null;
  if (/ciphertext|sealed_envelope|wrapped_kek|key_version_id|BEGIN /i.test(trimmed)) return null;
  if (trimmed.includes("{") || trimmed.includes("}")) return null;
  return trimmed;
}

function selectedEntry(entries: HistoryEntry[], selectedId?: string | null): HistoryEntry | null {
  if (entries.length === 0) return null;
  return entries.find(entry => entry.id === selectedId) ?? entries[0] ?? null;
}

/** Restore phrases only. Value changes stay the words "restore value". */
export function historyPreviewLines(entry: HistoryEntry | null): string[] {
  if (!entry) return [];
  const lines: string[] = [];
  let restoreValue = entry.restores_value === true;
  for (const change of entry.field_changes ?? []) {
    if (change.field === "value") {
      restoreValue = true;
      continue;
    }
    if (change.field === "name") {
      const label = safeText(change.before);
      if (label) lines.push(`restore name to ${label}`);
      continue;
    }
    if (change.field && TEXT_FIELDS.has(change.field)) {
      const before = safeText(change.before);
      const after = safeText(change.after);
      const beforeText = before ?? (change.before === null ? "—" : null);
      const afterText = after ?? (change.after === null ? "—" : null);
      if (beforeText || afterText) {
        lines.push(`${change.field}: ${beforeText ?? "—"} → ${afterText ?? "—"}`);
      }
    }
  }
  if (restoreValue) lines.push("restore value");
  return lines;
}

export function HistoryDrawer({
  phase,
  errorMessage,
  onRetry,
  entries = [],
  selectedId = null,
  onSelect,
  onAskConfirm,
  onConfirm,
  onCancel,
  onClose,
  busy = false,
  notice = null,
}: HistoryDrawerProps) {
  if (phase === "loading") {
    return (
      <section data-kms-history="loading" className="rounded-xl border border-border bg-card/50 p-6 text-sm text-muted-foreground">
        Loading edit history…
      </section>
    );
  }

  if (phase === "empty") {
    return (
      <section data-kms-history="empty" className="rounded-xl border border-border bg-card/50 p-6 space-y-2">
        <h2 className="text-lg font-medium">Edit history</h2>
        <p className="text-sm text-muted-foreground">No edit history yet.</p>
      </section>
    );
  }

  if (phase === "error") {
    return (
      <section data-kms-history="error" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200 space-y-3">
        <p>{errorMessage || "Failed to load edit history"}</p>
        <button
          type="button"
          className="rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground"
          onClick={onRetry}
          disabled={busy}
        >
          Retry
        </button>
      </section>
    );
  }

  const entry = selectedEntry(entries, selectedId);
  const lines = historyPreviewLines(entry);

  return (
    <section
      data-kms-history={phase}
      className="rounded-xl border border-border bg-card/50 p-4 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-medium">Edit history</h2>
        {onClose && (
          <button
            type="button"
            className="rounded-md border border-border px-3 py-1.5 text-sm"
            onClick={onClose}
            disabled={busy}
          >
            Close
          </button>
        )}
      </div>

      <ul className="space-y-2">
        {entries.map(item => (
          <li key={item.id}>
            <button
              type="button"
              className="w-full rounded-md border border-border px-3 py-2 text-left text-sm"
              aria-pressed={item.id === entry?.id}
              onClick={() => onSelect?.(item.id)}
              disabled={busy}
            >
              <span className="font-medium">Revision {item.revision}</span>
              {item.time ? <span className="ml-2 text-muted-foreground">{item.time}</span> : null}
              {item.actor ? <span className="ml-2 text-muted-foreground">{item.actor}</span> : null}
            </button>
          </li>
        ))}
      </ul>

      {lines.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-sm font-medium">Preview</h3>
          {lines.map((line, index) => (
            <p key={`${line}-${index}`} data-kms-history-preview className="text-sm">
              {line}
            </p>
          ))}
        </div>
      )}

      {notice && (
        <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
          {notice}
        </p>
      )}

      {phase === "confirm" ? (
        <div className="flex flex-wrap gap-2">
          <p className="w-full text-sm text-muted-foreground">Restore this revision? Secret material stays hidden.</p>
          <button
            type="button"
            className="rounded-md bg-foreground px-3 py-1.5 text-sm text-background disabled:opacity-50"
            onClick={onConfirm}
            disabled={busy || !entry}
          >
            Confirm restore
          </button>
          <button
            type="button"
            className="rounded-md border border-border px-3 py-1.5 text-sm disabled:opacity-50"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="rounded-md border border-border px-3 py-1.5 text-sm disabled:opacity-50"
          onClick={onAskConfirm}
          disabled={busy || !entry}
        >
          Review restore
        </button>
      )}
    </section>
  );
}
