import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ConfigEdit } from "../src/components/kms-edit/ConfigEdit";

const SENTINEL = "SENTINEL_WRAPPED_KEK_NOT_A_KEY";

function markup(element: ReactElement): string {
  return renderToStaticMarkup(element);
}

function assertNoWrappedKek(html: string) {
  const leaked = html.includes(SENTINEL) || html.includes("wrapped_kek");
  expect(leaked).toBe(false);
}

describe("KMS config edit lane", () => {
  test("config lane states", () => {
    const loading = markup(createElement(ConfigEdit, { phase: "loading" }));
    expect(loading).toContain('data-kms-config-lane="loading"');
    expect(loading).toContain("Loading organization key configuration");

    const implicit = markup(
      createElement(ConfigEdit, {
        phase: "implicit-managed",
        onStartEdit: () => undefined,
      }),
    );
    expect(implicit).toContain('data-kms-config-lane="implicit-managed"');
    expect(implicit).toContain("No organization key configuration is stored yet");
    expect(implicit).toContain("Wrapping is managed by this install");

    const errored = markup(
      createElement(ConfigEdit, {
        phase: "error",
        errorMessage: "Failed to load key configuration",
        onRetry: () => undefined,
      }),
    );
    expect(errored).toContain('data-kms-config-lane="error"');
    expect(errored).toContain("Failed to load key configuration");
    expect(errored).toContain("Retry");

    const forbidden = markup(createElement(ConfigEdit, { phase: "forbidden" }));
    expect(forbidden).toContain('data-kms-config-lane="forbidden"');
    expect(forbidden).toContain("You do not have permission to edit organization key configuration.");

    const editor = markup(
      createElement(ConfigEdit, {
        phase: "editor",
        hosted: true,
        draft: {
          source: "aws-kms",
          key_ref: "arn:aws:kms:us-east-1:123:key/edit",
          region: "us-east-1",
          credential_secret_id: "",
        },
        preview: {
          diff: [
            { field: "source", before: "managed", after: "aws-kms" },
            { field: "wrapped_kek", before: SENTINEL, after: SENTINEL },
          ],
          validation_code: "CMK_DETACH_REQUIRED",
          validation_message: "Detach to managed before changing cloud KMS source.",
        },
        conflict: { message: "Organization KMS config changed since it was loaded." },
      }),
    );
    expect(editor).toContain('data-kms-config-lane="editor"');
    expect(editor).toContain('data-draft-source="aws-kms"');
    expect(editor).toContain("data-kms-config-diff");
    expect(editor).toContain("managed");
    expect(editor).toContain("aws-kms");
    expect(editor).toContain("data-kms-config-validation");
    expect(editor).toContain("Detach to managed before changing cloud KMS source.");
    expect(editor).toContain("data-kms-config-conflict");
    expect(editor).toContain("Your draft is kept");
    assertNoWrappedKek(editor);

    assertNoWrappedKek([loading, implicit, errored, forbidden, editor].join("\n"));
  });
});
