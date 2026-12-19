import type { ReactNode } from "react";

import { KMS_SOURCE_OPTIONS } from "../../lib/kms-ui";

export type ConfigEditPhase = "loading" | "implicit-managed" | "error" | "forbidden" | "editor";

export type ConfigEditDraft = {
  source: string;
  key_ref: string;
  region: string;
  credential_secret_id: string;
};

export type ConfigFieldChange = {
  field: string;
  before: string | null;
  after: string | null;
};

const VISIBLE_DIFF_FIELDS = new Set(["source", "status", "key_ref", "region", "credential_secret_id"]);

function visibleCell(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value !== "string") return "—";
  return value;
}

function visibleDiff(diff: ConfigFieldChange[] | null | undefined): ConfigFieldChange[] {
  return (diff ?? []).filter(row => VISIBLE_DIFF_FIELDS.has(row.field));
}

type CredentialOption = {
  id: string;
  label: string;
};

export type ConfigEditProps = {
  phase: ConfigEditPhase;
  errorMessage?: string;
  onRetry?: () => void;
  onStartEdit?: () => void;
  draft?: ConfigEditDraft;
  onDraftChange?: (draft: ConfigEditDraft) => void;
  credentials?: CredentialOption[];
  hosted?: boolean;
  locked?: boolean;
  busy?: boolean;
  canCommit?: boolean;
  preview?: {
    diff?: ConfigFieldChange[];
    validation_code?: string | null;
    validation_message?: string | null;
  } | null;
  conflict?: { message?: string } | null;
  onPreview?: () => void;
  onCommit?: () => void;
  onAddCredential?: () => void;
  history?: ReactNode;
};

const EMPTY_DRAFT: ConfigEditDraft = {
  source: "managed",
  key_ref: "",
  region: "",
  credential_secret_id: "",
};

export function ConfigEdit({
  phase,
  errorMessage,
  onRetry,
  onStartEdit,
  draft = EMPTY_DRAFT,
  onDraftChange,
  credentials = [],
  hosted = false,
  locked = false,
  busy = false,
  canCommit = false,
  preview = null,
  conflict = null,
  onPreview,
  onCommit,
  onAddCredential,
  history = null,
}: ConfigEditProps) {
  const sources = hosted
    ? KMS_SOURCE_OPTIONS
    : KMS_SOURCE_OPTIONS.filter(option => option.value === "managed");
  const diff = visibleDiff(preview?.diff);
  const validation = preview?.validation_message || preview?.validation_code || "";

  if (phase === "loading") {
    return (
      <section data-kms-config-lane="loading" className="rounded-xl border border-border bg-card/50 p-8 text-sm text-muted-foreground">
        Loading organization key configuration…
      </section>
    );
  }

  if (phase === "forbidden") {
    return (
      <section data-kms-config-lane="forbidden" className="rounded-xl border border-border bg-card/50 p-6 space-y-2">
        <h2 className="text-lg font-medium">Configuration</h2>
        <p className="text-sm text-muted-foreground">
          You do not have permission to edit organization key configuration.
        </p>
      </section>
    );
  }

  if (phase === "error") {
    return (
      <section data-kms-config-lane="error" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200 space-y-3">
        <p>{errorMessage || "Failed to load key configuration"}</p>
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

  if (phase === "implicit-managed") {
    return (
      <section data-kms-config-lane="implicit-managed" className="rounded-xl border border-border bg-card/50 p-6 space-y-3">
        <h2 className="text-lg font-medium">Configuration</h2>
        <p className="text-sm text-muted-foreground">
          No organization key configuration is stored yet. Wrapping is managed by this install.
        </p>
        {onStartEdit && (
          <button
            type="button"
            className="rounded-md border border-border bg-background px-3 py-1.5 text-sm"
            onClick={onStartEdit}
          >
            Edit configuration
          </button>
        )}
        {history}
      </section>
    );
  }

  const cloudSelected = draft.source !== "managed";
  const update = (patch: Partial<ConfigEditDraft>) => onDraftChange?.({ ...draft, ...patch });

  return (
    <section
      data-kms-config-lane="editor"
      data-draft-source={draft.source}
      className="rounded-xl border border-border bg-card/50 p-6 space-y-5"
    >
      <div>
        <h2 className="text-lg font-medium">Configuration</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Preview the field diff, then commit. A stale revision keeps this draft and writes nothing.
        </p>
      </div>

      {conflict && (
        <div
          data-kms-config-conflict
          role="alert"
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100 space-y-1"
        >
          <p>This configuration was updated somewhere else. Your draft is kept.</p>
          {conflict.message && <p>{conflict.message}</p>}
        </div>
      )}

      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">Provider</span>
        <select
          aria-label="Provider"
          className="block w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
          value={draft.source}
          disabled={locked || busy}
          onChange={event => update({ source: event.target.value })}
        >
          {sources.map(option => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      {cloudSelected && (
        <div className="grid gap-4 md:grid-cols-2">
          <label className="space-y-1 text-sm md:col-span-2">
            <span className="text-muted-foreground">Key reference</span>
            <input
              aria-label="Key reference"
              className="block w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              value={draft.key_ref}
              onChange={event => update({ key_ref: event.target.value })}
              disabled={locked || busy}
              autoComplete="off"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Region</span>
            <input
              aria-label="Region"
              className="block w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              value={draft.region}
              onChange={event => update({ region: event.target.value })}
              disabled={locked || busy}
              autoComplete="off"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Credential</span>
            <span className="flex gap-2">
              <select
                aria-label="Credential"
                className="block w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                value={draft.credential_secret_id}
                disabled={locked || busy}
                onChange={event => update({ credential_secret_id: event.target.value })}
              >
                <option value="">Select a configured credential</option>
                {credentials.map(credential => (
                  <option key={credential.id} value={credential.id}>
                    {credential.label}
                  </option>
                ))}
              </select>
              {onAddCredential && (
                <button
                  type="button"
                  className="rounded-md border border-border px-3 py-1.5 text-sm"
                  onClick={onAddCredential}
                  disabled={locked || busy}
                >
                  Add
                </button>
              )}
            </span>
          </label>
        </div>
      )}

      {diff.length > 0 && (
        <div data-kms-config-diff className="space-y-2">
          <h3 className="text-sm font-medium">Diff</h3>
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
        <p data-kms-config-validation role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
          {preview?.validation_message || preview?.validation_code}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-md bg-foreground px-3 py-1.5 text-sm text-background disabled:opacity-50"
          onClick={onPreview}
          disabled={busy || locked}
        >
          Preview changes
        </button>
        <button
          type="button"
          className="rounded-md border border-border px-3 py-1.5 text-sm disabled:opacity-50"
          onClick={onCommit}
          disabled={busy || locked || !canCommit}
        >
          Commit changes
        </button>
      </div>
      {history}
    </section>
  );
}
