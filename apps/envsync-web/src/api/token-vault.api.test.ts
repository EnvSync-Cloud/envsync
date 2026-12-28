import { describe, expect, test } from "bun:test";

import {
  authorizeTokenVaultRequest,
  authorizeTokenVaultRequestInit,
  listTokenVaultRequests,
  normalizeTokenVaultRequest,
  saveTokenVaultAutoApprove,
  saveTokenVaultEnabled,
  storeTokenVaultCollection,
  storeTokenVaultCollectionInit,
  tokenVaultEnabledPutBody,
} from "@/lib/token-vault-client";

describe("token vault client", () => {
  test("puts the org enabled flag when the toggle changes", async () => {
    const calls: Array<{ path: string; init?: RequestInit }> = [];
    expect(tokenVaultEnabledPutBody(false)).toEqual({ enabled: false });

    const saved = await saveTokenVaultEnabled(true, async (path, init) => {
      calls.push({ path, init });
      return { org_enabled: true, enabled: true, process_enabled: true };
    });

    expect(saved.org_enabled).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe("/api/token_vault/settings");
    expect(calls[0]?.init?.method).toBe("PUT");
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ enabled: true }));
  });

  test("authorizes by reference id and does not send a value", async () => {
    const call = authorizeTokenVaultRequestInit("ref/1");
    expect(call.path).toBe("/api/token_vault/requests/ref%2F1/authorize");
    expect(call.init.method).toBe("POST");
    expect(call.init.body).toBe("{}");
    expect(String(call.init.body)).not.toContain("value");

    const calls: Array<{ path: string; init?: RequestInit }> = [];
    await authorizeTokenVaultRequest("tv_ref_9d41", async (path, init) => {
      calls.push({ path, init });
      return { reference: "tv_ref_9d41", status: "active", stub: "********" };
    });
    expect(calls[0]?.path).toBe(
      "/api/token_vault/requests/tv_ref_9d41/authorize",
    );
    expect(calls[0]?.init?.body).toBe("{}");
  });

  test("saves auto-approve through token vault settings", async () => {
    const calls: Array<{ path: string; init?: RequestInit }> = [];
    const saved = await saveTokenVaultAutoApprove(true, async (path, init) => {
      calls.push({ path, init });
      return { auto_approve_non_protected: true, protected_requires_approval: true };
    });
    expect(saved.auto_approve_non_protected).toBe(true);
    expect(calls[0]?.path).toBe("/api/token_vault/settings");
    expect(calls[0]?.init?.method).toBe("PUT");
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ auto_approve_non_protected: true }));
  });

  test("stores a collected value on the collection endpoint", async () => {
    const call = storeTokenVaultCollectionInit("ref/1", "new-secret");
    expect(call.path).toBe("/api/token_vault/collections/ref%2F1");
    expect(call.init.method).toBe("POST");
    expect(call.init.body).toBe(JSON.stringify({ value: "new-secret" }));

    const calls: Array<{ path: string; init?: RequestInit }> = [];
    await storeTokenVaultCollection("tv_ref_9d41", "collected", async (path, init) => {
      calls.push({ path, init });
      return { reference: "tv_ref_9d41", status: "active", stub: "********" };
    });
    expect(calls[0]?.path).toBe("/api/token_vault/collections/tv_ref_9d41");
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ value: "collected" }));
  });

  test("drops material fields when normalizing a request", async () => {
    const item = normalizeTokenVaultRequest({
      reference: "ref-1",
      secret_name: "CLOUDFLARE_API_TOKEN",
      app_name: "payments-api",
      environment_type: "production",
      protected: true,
      session_id: "sess_8f2a",
      status: "pending_collection",
      value: "not-rendered",
      plaintext: "not-rendered",
    });
    expect(item.stub).toBe("********");
    expect(item.secret_name).toBe("CLOUDFLARE_API_TOKEN");
    expect("value" in item).toBe(false);

    const listed = await listTokenVaultRequests(async () => ({
      items: [
        { reference: "ref-2", name: "STAGING_DB_URL", value: "not-rendered" },
      ],
    }));
    expect(listed.items[0]?.secret_name).toBe("STAGING_DB_URL");
    expect(JSON.stringify(listed.items)).not.toContain("not-rendered");
  });
});
