import { describe, expect, test } from "bun:test";

import { redactOAuthCallbackHref, redactOAuthCallbackSearch } from "./redact-url";

describe("oauth callback telemetry redaction", () => {
  test("strips code, state, and error from href and search", () => {
    expect(
      redactOAuthCallbackHref(
        "https://app.envsync.cloud/org/agent-access/oauth/callback?code=abc&state=xyz&group=1",
      ),
    ).toBe("https://app.envsync.cloud/org/agent-access/oauth/callback?group=1");
    expect(redactOAuthCallbackSearch("?code=abc&state=xyz&error=access_denied")).toBe("");
    expect(redactOAuthCallbackSearch("?code=abc&next=org")).toBe("?next=org");
  });
});
