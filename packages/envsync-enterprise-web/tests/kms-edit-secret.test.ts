import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SecretEdit } from "../src/components/kms-edit/SecretEdit";
import { orgSecretCreatePreviewKey, orgSecretEditValue, orgSecretPayloadKey } from "../src/lib/org-secret-edit";

const SENTINEL = "SENTINEL_ORG_SECRET_VALUE";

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

describe("Org secret edit lane", () => {
  test("secret lane states", () => {
    const loading = markup(createElement(SecretEdit, { phase: "loading" }));
    expect(loading).toContain('data-kms-secret-lane="loading"');
    expect(loading).toContain("Loading organization secrets");

    const empty = markup(createElement(SecretEdit, { phase: "empty" }));
    expect(empty).toContain('data-kms-secret-lane="empty"');
    expect(empty).toContain("No organization secrets are stored yet");

    const errored = markup(
      createElement(SecretEdit, {
        phase: "error",
        errorMessage: "Failed to load organization secrets",
        onRetry: () => undefined,
      }),
    );
    expect(errored).toContain('data-kms-secret-lane="error"');
    expect(errored).toContain("Failed to load organization secrets");
    expect(errored).toContain("Retry");

    const forbidden = markup(createElement(SecretEdit, { phase: "forbidden" }));
    expect(forbidden).toContain('data-kms-secret-lane="forbidden"');
    expect(forbidden).toContain("You do not have permission to edit organization secrets.");

    const editor = markup(
      createElement(SecretEdit, {
        phase: "editor",
        secretId: "sec_1",
        draft: { name: "github-app-renamed", description: "prod", value: "" },
        preview: {
          diff: [
            { field: "name", before: "github-app", after: "github-app-renamed" },
            { field: "description", before: "old note", after: "prod" },
            { field: "value", before: SENTINEL, after: SENTINEL },
            { field: "ciphertext", before: SENTINEL, after: SENTINEL },
            { field: "sealed_envelope", before: SENTINEL, after: SENTINEL },
          ],
          value_change: "value changed",
        },
        conflict: { message: "Organization secret changed since it was loaded." },
      }),
    );
    expect(editor).toContain('data-kms-secret-lane="editor"');
    expect(editor).toContain('data-draft-name="github-app-renamed"');
    expect(editor).toContain("data-kms-secret-diff");
    expect(editor).toContain("github-app");
    expect(editor).toContain("github-app-renamed");
    expect(editor).toContain("old note");
    expect(editor).toContain("prod");
    expect(editor).toContain("value changed");
    expect(editor).not.toContain("value unchanged");
    expect(editor).toContain("data-kms-secret-conflict");
    expect(editor).toContain("Your draft is kept");
    assertNoSecret(editor);

    const createPreview = markup(
      createElement(SecretEdit, {
        phase: "editor",
        draft: { name: "github-app", description: "prod", value: "" },
        preview: {
          diff: [
            { field: "name", before: null, after: "github-app" },
            { field: "value", before: SENTINEL, after: SENTINEL },
          ],
          value_change: "value will be stored",
        },
        commitLabel: "Confirm",
      }),
    );
    expect(createPreview).toContain("value will be stored");
    expect(createPreview).toContain("Confirm");
    expect(createPreview).toContain("github-app");
    assertNoSecret(createPreview);

    const extraFields = markup(
      createElement(SecretEdit, {
        phase: "editor",
        draft: { name: "github-app", description: "", value: "" },
        preview: {
          diff: [
            { field: "provider_refs", before: null, after: "github" },
            { field: "rotation_policy", before: null, after: "manual" },
            { field: "metadata", before: null, after: "included" },
            { field: "value", before: SENTINEL, after: SENTINEL },
          ],
          value_change: "value will be stored",
        },
      }),
    );
    expect(extraFields).toContain("provider_refs");
    expect(extraFields).toContain("github");
    expect(extraFields).toContain("rotation_policy");
    expect(extraFields).toContain("manual");
    expect(extraFields).toContain("metadata");
    expect(extraFields).toContain("included");
    assertNoSecret(extraFields);

    assertNoSecret([loading, empty, errored, forbidden, editor, createPreview, extraFields].join("\n"));
  });

  test("whitespace is not a new value and create preview tracks the other fields", () => {
    expect(orgSecretEditValue("   ")).toBeUndefined();
    expect(orgSecretEditValue(" \n\t ")).toBeUndefined();
    expect(orgSecretEditValue("  kept  ")).toBe("  kept  ");
    const omitted = orgSecretPayloadKey({ name: "github", description: null });
    const spaced = orgSecretPayloadKey({ name: "github", description: null, value: orgSecretEditValue("   ") });
    expect(spaced).toBe(omitted);
    expect(omitted.includes(SENTINEL)).toBe(false);

    const base = {
      name: "github",
      description: null as string | null,
      value: SENTINEL,
      providerRefs: "github",
      rotationPolicy: "manual",
      metadataRaw: "{}",
    };
    const first = orgSecretCreatePreviewKey(base);
    expect(first.includes(SENTINEL)).toBe(false);
    expect(orgSecretCreatePreviewKey({ ...base, providerRefs: "vercel" })).not.toBe(first);
    expect(orgSecretCreatePreviewKey({ ...base, rotationPolicy: "scheduled" })).not.toBe(first);
    expect(orgSecretCreatePreviewKey({ ...base, metadataRaw: "{\"owner\":\"ops\"}" })).not.toBe(first);
    expect(orgSecretCreatePreviewKey(base)).toBe(first);
  });
});
