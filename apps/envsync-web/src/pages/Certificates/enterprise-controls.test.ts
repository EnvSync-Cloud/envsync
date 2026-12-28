import { describe, expect, test } from "bun:test";

import { shouldShowEnterpriseCertificateControls } from "./enterprise-controls";

describe("shouldShowEnterpriseCertificateControls", () => {
  test("shows enterprise CA and auto-renew on the enterprise dashboard", () => {
    expect(shouldShowEnterpriseCertificateControls("enterprise")).toBe(true);
  });

  test("hides enterprise CA and auto-renew on OSS", () => {
    expect(shouldShowEnterpriseCertificateControls("oss")).toBe(false);
    expect(shouldShowEnterpriseCertificateControls("hosted")).toBe(false);
  });
});
