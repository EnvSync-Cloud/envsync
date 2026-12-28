import { describe, expect, test } from "bun:test";

import {
  readAutoApproveNonProtected,
  requestBannerState,
  tokenVaultOrgEnabled,
} from "./token-vault-policy";

describe("token vault approval policy read", () => {
  test("reads auto_approve_non_protected and does not treat a missing field as on", () => {
    expect(readAutoApproveNonProtected(undefined)).toBe(false);
    expect(readAutoApproveNonProtected(null)).toBe(false);
    expect(readAutoApproveNonProtected({})).toBe(false);
    expect(readAutoApproveNonProtected({ org_enabled: true })).toBe(false);
    expect(readAutoApproveNonProtected({ auto_approve_non_protected: undefined })).toBe(false);
    expect(readAutoApproveNonProtected({ auto_approve_non_protected: true })).toBe(true);
    expect(readAutoApproveNonProtected({ auto_approve_non_protected: false })).toBe(false);
  });

  test("treats the org flag as off unless it is true", () => {
    expect(tokenVaultOrgEnabled(undefined)).toBe(false);
    expect(tokenVaultOrgEnabled({})).toBe(false);
    expect(tokenVaultOrgEnabled({ org_enabled: false })).toBe(false);
    expect(tokenVaultOrgEnabled({ org_enabled: true })).toBe(true);
  });

  test("protected requests stay pending for a human", () => {
    const state = requestBannerState(
      { protected: true, status: "pending_collection" },
      {},
    );
    expect(state.showProvide).toBe(true);
    expect(state.label).toBe("pending human");
  });

  test("non-protected requests are auto-approved when the policy field is on", () => {
    const state = requestBannerState(
      { protected: false, status: "pending_collection" },
      { org_enabled: true, auto_approve_non_protected: true },
    );
    expect(state.showProvide).toBe(false);
    expect(state.label).toBe("auto-approved");
  });

  test("non-protected requests stay pending when the policy field is absent", () => {
    const state = requestBannerState(
      { protected: false, status: "pending_collection" },
      { org_enabled: true },
    );
    expect(state.showProvide).toBe(true);
    expect(state.label).toBe("pending human");
  });

  test("non-protected requests need a human when auto-approve is off", () => {
    const state = requestBannerState(
      { protected: false, status: "pending_collection" },
      { auto_approve_non_protected: false },
    );
    expect(state.showProvide).toBe(true);
    expect(state.label).toBe("pending human");
  });

  test("an unclassified environment is not auto-approved", () => {
    const state = requestBannerState(
      { protected: null, status: "pending_collection" },
      {},
    );
    expect(state.showProvide).toBe(true);
    expect(state.label).toBe("pending human");
  });
});
