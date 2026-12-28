import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CredentialEdit } from "../src/components/kms-edit/CredentialEdit";

const SENTINEL = "SENTINEL_KMS_CREDENTIAL_VALUE";

function markup(element: ReactElement): string {
  return renderToStaticMarkup(element);
}

function assertNoSecret(html: string) {
  const leaked =
    html.includes(SENTINEL) ||
    html.includes("sealed_envelope") ||
    html.includes("ciphertext") ||
    html.includes("key_version_id");
  expect(leaked).toBe(false);
}

describe("KMS credential edit lane", () => {
  test("key lane states", () => {
    const loading = markup(createElement(CredentialEdit, { phase: "loading" }));
    expect(loading).toContain('data-kms-key-lane="loading"');
    expect(loading).toContain("Loading KMS credentials");

    const empty = markup(createElement(CredentialEdit, { phase: "empty" }));
    expect(empty).toContain('data-kms-key-lane="empty"');
    expect(empty).toContain("No KMS credentials are stored yet");

    const errored = markup(
      createElement(CredentialEdit, {
        phase: "error",
        errorMessage: "Failed to load KMS credentials",
        onRetry: () => undefined,
      }),
    );
    expect(errored).toContain('data-kms-key-lane="error"');
    expect(errored).toContain("Failed to load KMS credentials");
    expect(errored).toContain("Retry");

    const forbidden = markup(createElement(CredentialEdit, { phase: "forbidden" }));
    expect(forbidden).toContain('data-kms-key-lane="forbidden"');
    expect(forbidden).toContain("You do not have permission to edit KMS credentials.");

    const editor = markup(
      createElement(CredentialEdit, {
        phase: "editor",
        credentialId: "cred_1",
        draft: { name: "aws-prod-renamed", description: "prod", value: "" },
        preview: {
          diff: [
            { field: "name", before: "aws-prod", after: "aws-prod-renamed" },
            { field: "description", before: "old note", after: "prod" },
            { field: "value", before: SENTINEL, after: SENTINEL },
            { field: "ciphertext", before: SENTINEL, after: SENTINEL },
            { field: "sealed_envelope", before: SENTINEL, after: SENTINEL },
          ],
          value_change: "value changed",
        },
        conflict: { message: "KMS credential changed since it was loaded." },
      }),
    );
    expect(editor).toContain('data-kms-key-lane="editor"');
    expect(editor).toContain('data-draft-name="aws-prod-renamed"');
    expect(editor).toContain("data-kms-key-diff");
    expect(editor).toContain("aws-prod");
    expect(editor).toContain("aws-prod-renamed");
    expect(editor).toContain("old note");
    expect(editor).toContain("prod");
    expect(editor).toContain("value changed");
    expect(editor).not.toContain("value unchanged");
    expect(editor).toContain("data-kms-key-conflict");
    expect(editor).toContain("Your draft is kept");
    assertNoSecret(editor);

    assertNoSecret([loading, empty, errored, forbidden, editor].join("\n"));
  });
});
