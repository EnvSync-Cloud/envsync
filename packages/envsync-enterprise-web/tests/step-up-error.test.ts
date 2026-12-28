import { describe, expect, mock, test } from "bun:test";

mock.module("@envsync-cloud/envsync-ts-sdk", () => ({
  EnvSyncAPISDK: class EnvSyncAPISDK {},
}));
mock.module("@shell/lib/dpop-session", () => ({
  resourceProofHeaders: async () => ({}),
  resourceRequestUrl: () => "http://localhost",
}));
mock.module("@shell/utils/runtime-config", () => ({
  runtimeConfig: { managementEnabled: true, edition: "enterprise", apiBaseUrl: "http://localhost" },
}));

const {
  EGRESS_PENDING_HOST_KEY,
  consumePendingEgressHost,
  rememberPendingEgressHost,
  stepUpUrlFromEnterpriseError,
} = await import("../src/lib/step-up-error");
const { EnterpriseApiError } = await import("../src/api/client");

describe("enterprise step-up error helper", () => {
  test("reads STEP_UP_REQUIRED authorize_url from an enterprise API error", () => {
    const error = new EnterpriseApiError("Step-up required", 403, "STEP_UP_REQUIRED", {
      code: "STEP_UP_REQUIRED",
      authorize_url: "https://atrium.example/authorize?client_id=web&response_type=code&redirect_uri=https://app.example/callback&state=su_abcdefghijklmnopqrstuvwxyz&scope=step_up",
    });
    expect(stepUpUrlFromEnterpriseError(error)).toContain("https://atrium.example/authorize");
    expect(stepUpUrlFromEnterpriseError(new Error("nope"))).toBeNull();
    expect(
      stepUpUrlFromEnterpriseError(new EnterpriseApiError("denied", 403, "FORBIDDEN", { code: "FORBIDDEN" })),
    ).toBeNull();
  });

  test("stores and consumes a pending egress host", () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
      removeItem: (key: string) => {
        data.delete(key);
      },
    };
    rememberPendingEgressHost("  db.internal  ", storage);
    expect(data.get(EGRESS_PENDING_HOST_KEY)).toBe("db.internal");
    expect(consumePendingEgressHost(storage)).toBe("db.internal");
    expect(consumePendingEgressHost(storage)).toBeNull();
  });
});
