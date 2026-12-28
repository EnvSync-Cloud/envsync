import { describe, expect, mock, test } from "bun:test";

const rollbackVariableToPitId = mock(() => Promise.resolve({ ok: true }));
const rollbackVariableToTimestamp = mock(() => Promise.resolve({ ok: true }));
const rollbackSecretVariableToPitId = mock(() => Promise.resolve({ ok: true }));
const rollbackSecretVariableToTimestamp = mock(() => Promise.resolve({ ok: true }));

mock.module("@envsync-cloud/envsync-ts-sdk", () => {
  const cache = new Map<string, unknown>();
  return new Proxy(
    { __esModule: true },
    {
      get(target, prop) {
        if (typeof prop === "string" && prop in target) return (target as Record<string, unknown>)[prop];
        if (typeof prop !== "string") return undefined;
        let value = cache.get(prop);
        if (!value) {
          value = class MockSdkExport {
            constructor(..._args: unknown[]) {}
          };
          cache.set(prop, value);
        }
        return value;
      },
    },
  );
});

mock.module("@/api/base", () => ({
  sdk: {
    environmentVariablesRollback: {
      rollbackVariableToPitId,
      rollbackVariableToTimestamp,
    },
    secretsRollback: {
      rollbackSecretVariableToPitId,
      rollbackSecretVariableToTimestamp,
    },
    environmentVariablesPointInTime: {},
    secretsPointInTime: {},
  },
}));

import { variableRollbackApi } from "@/api/pointInTime.api";

const body = {
  app_id: "app-1",
  env_type_id: "env-1",
  pit_id: "pit-1",
  rollback_message: "restore",
};

describe("per-key PIT rollback routing", () => {
  test("secrets kind calls secretsRollback.rollbackSecretVariableToPitId", async () => {
    rollbackSecretVariableToPitId.mockClear();
    rollbackVariableToPitId.mockClear();
    await variableRollbackApi("secrets").rollbackToPit("API_KEY", body);
    expect(rollbackSecretVariableToPitId).toHaveBeenCalledTimes(1);
    expect(rollbackSecretVariableToPitId).toHaveBeenCalledWith("API_KEY", body);
    expect(rollbackVariableToPitId).not.toHaveBeenCalled();
  });

  test("variables kind calls environmentVariablesRollback.rollbackVariableToPitId", async () => {
    rollbackSecretVariableToPitId.mockClear();
    rollbackVariableToPitId.mockClear();
    await variableRollbackApi("variables").rollbackToPit("LOG_LEVEL", body);
    expect(rollbackVariableToPitId).toHaveBeenCalledTimes(1);
    expect(rollbackVariableToPitId).toHaveBeenCalledWith("LOG_LEVEL", body);
    expect(rollbackSecretVariableToPitId).not.toHaveBeenCalled();
  });
});
