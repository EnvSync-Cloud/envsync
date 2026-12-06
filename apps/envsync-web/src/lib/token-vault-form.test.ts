import { describe, expect, test } from "bun:test";

import {
  buildDashboardCollectionWrite,
  buildDashboardSessionWrite,
  buildMcpSecretRequest,
  buildSettingsUpdate,
  visibleCollectionResult,
} from "./token-vault-form";

describe("token vault form", () => {
  test("mcp requests a reference and the dashboard write carries the value", () => {
    const fixture = `fixture-${crypto.randomUUID()}`;
    const mcp = buildMcpSecretRequest({ name: "db-password", sessionId: "sess-1" });
    const collection = buildDashboardCollectionWrite("ref 1", fixture);
    const session = buildDashboardSessionWrite({
      name: "db-password",
      sessionId: "sess-1",
      value: fixture,
    });

    expect(mcp.channel).toBe("mcp");
    expect(mcp.path).toBe("/api/token_vault/mcp");
    expect(mcp.body.params.name).toBe("token_vault_request_secret");
    expect("value" in mcp.body.params.arguments).toBe(false);
    expect(JSON.stringify(mcp).includes(fixture)).toBe(false);

    expect(collection.channel).toBe("dashboard");
    expect(collection.path).toBe("/api/token_vault/collections/ref%201");
    expect(Object.keys(collection.body)).toEqual(["value"]);
    expect(collection.body.value.length).toBe(fixture.length);

    expect(session.path).toBe("/api/token_vault/sessions");
    expect(session.body.session_id).toBe("sess-1");
    expect(Object.keys(session.body).sort()).toEqual(["name", "session_id", "value"]);
    expect(JSON.stringify(buildSettingsUpdate(true))).toBe(
      JSON.stringify({ method: "PUT", path: "/api/token_vault/settings", body: { enabled: true } }),
    );
  });

  test("a visible result is a reference, status, and stub", () => {
    const fixture = `fixture-${crypto.randomUUID()}`;
    const visible = visibleCollectionResult({
      reference: "ref-1",
      name: "db-password",
      kind: "llm_request",
      status: "active",
      stub: "********",
    });
    expect(visible).toEqual({ reference: "ref-1", status: "active", stub: "********" });
    expect(JSON.stringify(visible).includes(fixture)).toBe(false);
    expect("value" in visible).toBe(false);
  });
});
