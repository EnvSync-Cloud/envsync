import { describe, expect, test } from "bun:test";

import { SSO_RETURN_FAILED_COPY, ssoErrorFromFlag } from "./sso-return";

describe("ssoErrorFromFlag", () => {
  test("maps the only writer value (failed) to the sentence AuthCard renders", () => {
    expect(ssoErrorFromFlag("failed")).toBe(SSO_RETURN_FAILED_COPY);
  });

  test("ignores stray or unknown query values so we don't invent errors", () => {
    expect(ssoErrorFromFlag(null)).toBeNull();
    expect(ssoErrorFromFlag(undefined)).toBeNull();
    expect(ssoErrorFromFlag("")).toBeNull();
    expect(ssoErrorFromFlag("ok")).toBeNull();
    expect(ssoErrorFromFlag("success")).toBeNull();
  });
});
