import { describe, expect, test } from "bun:test";

import {
  connectorConnectionLabel,
  connectorNeedsAuthorization,
  storeConnectorOAuthReturn,
  takeConnectorOAuthReturn,
} from "./connector-oauth";

if (typeof globalThis.sessionStorage === "undefined") {
  const store = new Map<string, string>();
  globalThis.sessionStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

describe("connector oauth status", () => {
  test("labels connection state without secrets", () => {
    expect(connectorConnectionLabel("pending_auth")).toBe("Needs authorization");
    expect(connectorConnectionLabel("active")).toBe("Connected");
    expect(connectorConnectionLabel("needs_reauth")).toBe("Needs re-authorization");
    expect(connectorNeedsAuthorization("pending_auth")).toBe(true);
    expect(connectorNeedsAuthorization("needs_reauth")).toBe(true);
    expect(connectorNeedsAuthorization("active")).toBe(false);
  });

  test("return state is keyed by oauth state and never stores tokens", () => {
    storeConnectorOAuthReturn("state-1", "Research Group", "int-9");
    expect(takeConnectorOAuthReturn("state-1")).toEqual({ group: "Research Group", integrationId: "int-9" });
    expect(takeConnectorOAuthReturn("state-1")).toBeNull();
  });
});
