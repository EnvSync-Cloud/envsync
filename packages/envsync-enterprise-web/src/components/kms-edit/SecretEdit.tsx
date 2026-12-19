import type { ReactNode } from "react";

export type SecretEditPhase = "loading" | "empty" | "error" | "forbidden" | "editor";

export type SecretDraft = {
  name: string;
  description: string;
  value: string;
};

export type SecretFieldChange = {
  field: string;
  before: string | null;
  after: string | null;
};

const VISIBLE_DIFF_FIELDS = new Set(["name", "description", "provider_refs", "rotation_policy", "metadata"]);

function visibleCell(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value !== "string") return "—";
  return value;
}

function visibleDiff(diff: SecretFieldChange[] | null | undefined): SecretFieldChange[] {
  return (diff ?? []).filter(row => VISIBLE_DIFF_FIELDS.has(row.field));
}

function maskedValueChange(
  value: string | null | undefined,
): "value changed" | "value unchanged" | "value will be stored" {
  if (value === "value changed") return "value changed";
  if (value === "value will be stored") return "value will be stored";
  return "value unchanged";
}

export type SecretEditProps = {
  phase: SecretEditPhase;
  errorMessage?: string;
  onRetry?: () => void;
  secretId?: string;
  draft?: SecretDraft;
  onDraftChange?: (draft: SecretDraft) => void;
  busy?: boolean;
  canCommit?: boolean;
  preview?: {
    diff?: SecretFieldChange[];
    value_change?: string | null;
    validation_code?: string | null;
    validation_message?: string | null;
  } | null;
  conflict?: { message?: string } | null;
  onPreview?: () => void;
  onCommit?: () => void;
  previewLabel?: string;
  commitLabel?: string;
  valuePlaceholder?: string;
  history?: ReactNode;
};

const EMPTY_DRAFT: SecretDraft = {
  name: "",
  description: "",
  value: "",
};

export function SecretEdit({
  phase,
  errorMessage,
  onRetry,
  secretId,
  draft = EMPTY_DRAFT,
  onDraftChange,
  busy = false,
  canCommit = false,
  preview = null,
  conflict = null,
  onPreview,
  onCommit,
  previewLabel = "Preview changes",
  commitLabel = "Commit changes",
  valuePlaceholder = "Leave blank to keep the current value",
  history = null,
}: SecretEditProps) {
  if (phase === "loading") {
    return (
      <section data-kms-secret-lane="loading" className="rounded-xl border border-border bg-card/50 p-8 text-sm text-muted-foreground">
        Loading organization secrets…
      </section>
    );
  }

  if (phase === "forbidden") {
    return (
      <section data-kms-secret-lane="forbidden" className="rounded-xl border border-border bg-card/50 p-6 space-y-2">
        <h2 className="text-lg font-medium">Secrets</h2>
        <p className="text-sm text-muted-foreground">
          You do not have permission to edit organization secrets.
        </p>
      </section>
    );
  }

  if (phase === "error") {
    return (
      <section data-kms-secret-lane="error" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200 space-y-3">
        <p>{errorMessage || "Failed to load organization secrets"}</p>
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

  if (phase === "empty") {
    return (
      <section data-kms-secret-lane="empty" className="rounded-xl border border-border bg-card/50 p-6 space-y-2">
        <h2 className="text-lg font-medium">Secrets</h2>
        <p className="text-sm text-muted-foreground">No organization secrets are stored yet.</p>
      </section>
    );
  }

  const diff = visibleDiff(preview?.diff);
  const update = (patch: Partial<SecretDraft>) => onDraftChange?.({ ...draft, ...patch });
  const validation = preview?.validation_message || preview?.validation_code || "";

  return (
    <section
      data-kms-secret-lane="editor"
      data-secret-id={secretId}
      data-draft-name={draft.name}
      className="rounded-xl border border-border bg-card/50 p-4 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Secret</h3>
        <span className="rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground">masked</span>
      </div>

      {conflict && (
        <div
          data-kms-secret-conflict
          role="alert"
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100 space-y-1"
        >
          <p>This secret was updated somewhere else. Your draft is kept.</p>
          {conflict.message && <p>{conflict.message}</p>}
        </div>
      )}

      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">Name</span>
        <input
          aria-label="Secret name"
          className="block w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
          value={draft.name}
          onChange={event => update({ name: event.target.value })}
          disabled={busy}
          autoComplete="off"
        />
      </label>

      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">Description</span>
        <input
          aria-label="Secret description"
          className="block w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
          value={draft.description}
          onChange={event => update({ description: event.target.value })}
          disabled={busy}
          autoComplete="off"
        />
      </label>

      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">New value</span>
        <input
          aria-label="New secret value"
          type="password"
          className="block w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
          value={draft.value}
          onChange={event => update({ value: event.target.value })}
          disabled={busy}
          autoComplete="new-password"
          placeholder={valuePlaceholder}
        />
      </label>

      {preview && (
        <p data-kms-secret-value className="text-sm">
          {maskedValueChange(preview.value_change)}
        </p>
      )}

      {diff.length > 0 && (
        <div data-kms-secret-diff className="space-y-2">
          <h4 className="text-sm font-medium">Diff</h4>
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b border-border">
                <th className="py-2 pr-4 font-medium">Field</th>
                <th className="py-2 pr-4 font-medium">Before</th>
                <th className="py-2 font-medium">After</th>
              </tr>
            </thead>
            <tbody>
              {diff.map(row => (
                <tr key={row.field} className="border-b border-border/60">
                  <td className="py-2 pr-4 font-mono text-xs">{row.field}</td>
                  <td className="py-2 pr-4">{visibleCell(row.before)}</td>
                  <td className="py-2">{visibleCell(row.after)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {validation && (
        <p data-kms-secret-validation role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
          {preview?.validation_message || preview?.validation_code}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-md bg-foreground px-3 py-1.5 text-sm text-background disabled:opacity-50"
          onClick={onPreview}
          disabled={busy}
        >
          {previewLabel}
        </button>
        <button
          type="button"
          className="rounded-md border border-border px-3 py-1.5 text-sm disabled:opacity-50"
          onClick={onCommit}
          disabled={busy || !canCommit}
        >
          {commitLabel}
        </button>
      </div>
      {history}
    </section>
  );
}
