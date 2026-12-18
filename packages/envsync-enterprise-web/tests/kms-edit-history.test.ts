import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ConfigEdit } from "../src/components/kms-edit/ConfigEdit";
import { CredentialEdit } from "../src/components/kms-edit/CredentialEdit";
import { HistoryDrawer, type HistoryEntry } from "../src/components/kms-edit/HistoryDrawer";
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
    expect(ready).toContain("source: managed → aws-kms");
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
});
