import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ConfigEdit } from "../src/components/kms-edit/ConfigEdit";
import { CredentialEdit } from "../src/components/kms-edit/CredentialEdit";
import { HistoryDrawer, type HistoryEntry } from "../src/components/kms-edit/HistoryDrawer";
import {
  editorConflictPatch,
  historyListPath,
  historyReloadClearsConflict,
  historyRollbackPath,
  initialRestore,
  reduceRestore,
} from "../src/components/kms-edit/history-restore";
import { SecretEdit } from "../src/components/kms-edit/SecretEdit";

const SENTINEL = "SENTINEL_KMS_HISTORY_DRAWER";

function markup(element: ReactElement): string {
  return renderToStaticMarkup(element);
}

const entry: HistoryEntry = {
  id: "edit_1",
  revision: 2,
  actor: "user_1",
  time: "2026-12-15T00:00:00.000Z",
  restores_value: true,
  field_changes: [
    { field: "name", before: "alpha", after: "beta" },
    { field: "source", before: "managed", after: "aws-kms" },
    { field: "value", before: SENTINEL, after: SENTINEL },
    { field: "sealed_envelope", before: SENTINEL, after: SENTINEL },
    { field: "wrapped_kek", before: SENTINEL, after: SENTINEL },
  ],
};

function drawer(phase: "loading" | "empty" | "error" | "ready" | "confirm") {
  return createElement(HistoryDrawer, {
    phase,
    entries: phase === "ready" || phase === "confirm" ? [entry] : [],
    errorMessage: "Failed to load edit history",
    onRetry: () => undefined,
    onAskConfirm: () => undefined,
    onConfirm: () => undefined,
    onCancel: () => undefined,
    onClose: () => undefined,
  });
}

function assertNoBytes(html: string) {
  const leaked =
    html.includes(SENTINEL) ||
    html.includes("sealed_envelope") ||
    html.includes("wrapped_kek") ||
    html.includes("ciphertext") ||
    html.includes("key_version_id");
  expect(leaked).toBe(false);
}

describe("KMS edit history drawer", () => {
  test("history drawer", () => {
    const loading = markup(drawer("loading"));
    expect(loading).toContain('data-kms-history="loading"');
    expect(loading).toContain("Loading edit history…");

    const empty = markup(drawer("empty"));
    expect(empty).toContain('data-kms-history="empty"');
    expect(empty).toContain("Edit history");
    expect(empty).toContain("No edit history yet.");

    const errored = markup(drawer("error"));
    expect(errored).toContain('data-kms-history="error"');
    expect(errored).toContain("Failed to load edit history");
    expect(errored).toContain("Retry");

    const ready = markup(drawer("ready"));
    expect(ready).toContain('data-kms-history="ready"');
    expect(ready).toContain("data-kms-history-preview");
    expect(ready).toContain("restore name to alpha");
    expect(ready).toContain("restore value");
    expect(ready).toContain("restore source to managed");
    expect(ready).not.toContain("managed → aws-kms");
    expect(ready).toContain("Review restore");
    assertNoBytes(ready);

    const confirm = markup(drawer("confirm"));
    expect(confirm).toContain('data-kms-history="confirm"');
    expect(confirm).toContain("restore name to alpha");
    expect(confirm).toContain("restore value");
    expect(confirm).toContain("Restore this revision? Secret material stays hidden.");
    expect(confirm).toContain("Confirm restore");
    expect(confirm).toContain("Cancel");
    assertNoBytes(confirm);

    const configLane = markup(
      createElement(ConfigEdit, {
        phase: "editor",
        hosted: true,
        draft: {
          source: "aws-kms",
          key_ref: "arn:aws:kms:us-east-1:123:key/edit",
          region: "us-east-1",
          credential_secret_id: "",
        },
        history: drawer("confirm"),
      }),
    );
    expect(configLane).toContain('data-kms-config-lane="editor"');
    expect(configLane).toContain('data-kms-history="confirm"');
    expect(configLane).toContain("restore name to alpha");
    assertNoBytes(configLane);

    const keyLane = markup(
      createElement(CredentialEdit, {
        phase: "editor",
        credentialId: "cred_1",
        draft: { name: "alpha", description: "prod", value: "" },
        history: drawer("empty"),
      }),
    );
    expect(keyLane).toContain('data-kms-key-lane="editor"');
    expect(keyLane).toContain('data-kms-history="empty"');
    expect(keyLane).toContain("No edit history yet.");
    assertNoBytes(keyLane);

    const secretLane = markup(
      createElement(SecretEdit, {
        phase: "editor",
        secretId: "sec_1",
        draft: { name: "alpha", description: "prod", value: "" },
        history: drawer("error"),
      }),
    );
    expect(secretLane).toContain('data-kms-secret-lane="editor"');
    expect(secretLane).toContain('data-kms-history="error"');
    expect(secretLane).toContain("Retry");
    assertNoBytes(secretLane);

    assertNoBytes([loading, empty, errored, ready, confirm, configLane, keyLane, secretLane].join("\n"));
  });

  test("a conflict blocks the next restore until a fresh load", () => {
    let state = initialRestore(2);
    let step = reduceRestore(state, { type: "confirm", editId: "edit_1", revision: 2 });
    expect(step.effect).toEqual({ type: "send", editId: "edit_1", revision: 2 });
    state = step.state;

    step = reduceRestore(state, { type: "conflict", editId: "edit_1" });
    expect(step.state.confirming).toBe(false);
    expect(step.state.conflictEditId).toBe("edit_1");
    expect(step.state.loadedRevision).toBe(2);
    state = step.state;

    step = reduceRestore(state, { type: "sync", revision: 3 });
    expect(step.state.loadedRevision).toBe(2);
    state = step.state;

    step = reduceRestore(state, { type: "ask", editId: "edit_1" });
    expect(step.effect).toEqual({ type: "blocked" });
    expect(step.state.confirming).toBe(false);
    state = step.state;

    step = reduceRestore(state, { type: "confirm", editId: "edit_1", revision: 3 });
    expect(step.effect).toEqual({ type: "blocked" });
    expect(step.state.loadedRevision).toBe(2);
    expect(step.state.confirming).toBe(false);
    state = step.state;

    step = reduceRestore(state, { type: "fresh-load", revision: 3 });
    expect(step.state.conflictEditId).toBeNull();
    expect(step.state.loadedRevision).toBe(3);
    state = step.state;

    step = reduceRestore(state, { type: "ask", editId: "edit_1" });
    expect(step.state.confirming).toBe(true);
    state = step.state;
    step = reduceRestore(state, { type: "confirm", editId: "edit_1", revision: 99 });
    expect(step.effect).toEqual({ type: "send", editId: "edit_1", revision: 3 });
  });

  test("a rewrap lock leaves confirm without adopting a new revision", () => {
    const state = { ...initialRestore(2), confirming: true };
    const locked = reduceRestore(state, { type: "locked" });
    expect(locked.state.confirming).toBe(false);
    expect(locked.state.conflictEditId).toBeNull();
    expect(locked.state.loadedRevision).toBe(2);
    const again = reduceRestore(locked.state, { type: "ask", editId: "edit_1" });
    expect(again.state.confirming).toBe(true);
    expect(again.effect).toEqual({ type: "none" });
  });

  test("secret history does not use the kms edits route", () => {
    const list = historyListPath("secret", "sec_1");
    const rollback = historyRollbackPath("secret", "edit_1", "sec_1");
    expect(list).toBe("/api/v1/manage/enterprise/org-secrets/sec_1/edits");
    expect(rollback).toBe("/api/v1/manage/enterprise/org-secrets/sec_1/edits/edit_1/rollback");
    expect(list.includes("/api/v1/manage/kms/edits")).toBe(false);
    expect(rollback.includes("/api/v1/manage/kms/edits")).toBe(false);
    expect(historyListPath("config", "org_1")).toBe("/api/v1/manage/kms/edits?resource=config&id=org_1");
    expect(historyRollbackPath("key", "edit_1", "cred_1")).toBe("/api/v1/manage/kms/edits/edit_1/rollback");
  });

  test("a history reload clears a conflict only after the post-conflict fetch settles", () => {
    expect(historyReloadClearsConflict({ required: 1, completed: 0 })).toBe(false);
    expect(historyReloadClearsConflict({ required: 1, completed: 1 })).toBe(true);
    expect(historyReloadClearsConflict({ required: 2, completed: 1 })).toBe(false);
  });

  test("an editor conflict drops the preview and keeps a numeric revision", () => {
    expect(editorConflictPatch({ revision: 4 })).toEqual({ revision: 4, clearPreview: true });
    expect(editorConflictPatch({})).toEqual({ revision: null, clearPreview: true });
    expect(editorConflictPatch(null)).toEqual({ revision: null, clearPreview: true });
  });
});
