import { expect, test } from "bun:test";

import { commitDeviceKey, createDeviceKey, loadDeviceKey, useDeviceKeyStore, type DeviceKeyRecord } from "./dpop-key";
import { dpopFetch } from "./dpop-channel";
import { publicJwkThumbprint } from "./dpop-proof";

function jsonPart(part: string) {
  const padded = part.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  return JSON.parse(atob(padded)) as Record<string, unknown>;
}

function memoryStore() {
  let record: DeviceKeyRecord | null = null;
  return {
    read: async () => record,
    write: async (next: DeviceKeyRecord) => {
      record = next;
    },
    delete: async () => {
      record = null;
    },
  };
}

test("the thumbprint ignores kid and alg", async () => {
  const jwk = { kty: "EC", crv: "P-256", x: "abc", y: "def" };
  const plain = await publicJwkThumbprint(jwk);
  const decorated = await publicJwkThumbprint({ ...jwk, alg: "ES256", kid: "device" } as JsonWebKey);
  expect(decorated).toBe(plain);
  expect(plain).toMatch(/^[A-Za-z0-9_-]+$/);
});

test("silent refresh keeps the current key until the new thumbprint is confirmed", async () => {
  useDeviceKeyStore(memoryStore());
  const current = await createDeviceKey();
  const seen: Array<{ bind: string; dpopJkt: string; prevJkt: string }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const proofs = JSON.parse(headers.get("x-envsync-dpop-proofs") ?? "[]") as string[];
    const bind = headers.get("x-envsync-dpop-bind") ?? "";
    if (!bind || proofs.length === 0) {
      return new Response(
        'DPOP_CHALLENGE {"method":"POST","htu":"https://auth.example.test/oauth/token","rotate":true}',
        { status: 401 },
      );
    }
    const dpopClaims = jsonPart(proofs[0]!.split(".")[1] ?? "");
    const bindHeader = jsonPart(bind.split(".")[0] ?? "") as { jwk?: JsonWebKey };
    const bindClaims = jsonPart(bind.split(".")[1] ?? "");
    seen.push({
      bind,
      dpopJkt: String(dpopClaims.dpop_jkt ?? ""),
      prevJkt: String(bindClaims.prev_jkt ?? ""),
    });
    const jkt = await publicJwkThumbprint(bindHeader.jwk ?? {});
    return new Response("ok", { status: 200, headers: { "x-envsync-dpop-jkt": jkt } });
  }) as typeof fetch;

  try {
    const response = await dpopFetch()("https://app.example.test/fn", { method: "POST" });
    expect(response.status).toBe(200);
    expect(seen).toHaveLength(1);
    const stored = await loadDeviceKey();
    expect(stored?.publicJwk.x).not.toBe(current.publicJwk.x);
    expect(seen[0]?.dpopJkt).toBe(await publicJwkThumbprint(stored!.publicJwk));
    expect(seen[0]?.prevJkt).toBe(await publicJwkThumbprint(current.publicJwk));
    expect(stored?.privateKey.extractable).toBe(false);
  } finally {
    globalThis.fetch = original;
    useDeviceKeyStore(null);
  }
});

test("a refresh that stays on the current key does not replace IndexedDB", async () => {
  useDeviceKeyStore(memoryStore());
  const current = await createDeviceKey();
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const bind = headers.get("x-envsync-dpop-bind") ?? "";
    if (!bind) {
      return new Response(
        'DPOP_CHALLENGE {"method":"POST","htu":"https://auth.example.test/oauth/token","rotate":true}',
        { status: 401 },
      );
    }
    return new Response("ok", { status: 200, headers: { "x-envsync-dpop-jkt": "still-the-old-key" } });
  }) as typeof fetch;
  try {
    await dpopFetch()("https://app.example.test/fn", { method: "POST" });
    const stored = await loadDeviceKey();
    expect(stored?.publicJwk.x).toBe(current.publicJwk.x);
  } finally {
    globalThis.fetch = original;
    useDeviceKeyStore(null);
  }
});

test("a Seroval-encoded DPoP challenge is signed and retried", async () => {
  useDeviceKeyStore(memoryStore());
  await createDeviceKey();
  const payload = JSON.stringify({
    method: "POST",
    htu: "https://auth.example.test/oauth/token",
  });
  // Start puts the AppError message through Seroval and then JSON, so the quotes are escaped twice.
  const body = `{"t":10,"p":{"k":["error"],"v":[{"s":${JSON.stringify(JSON.stringify(payload))},"c":"$TSR/t/app-error"},{"s":"DPOP_CHALLENGE"}]}}`;
  const seen: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const proofs = JSON.parse(headers.get("x-envsync-dpop-proofs") ?? "[]") as string[];
    if (proofs.length === 0) return new Response(body, { status: 200 });
    seen.push(proofs[0] ?? "");
    return new Response("ok", { status: 200 });
  }) as typeof fetch;
  try {
    const response = await dpopFetch()("https://app.example.test/fn", { method: "POST" });
    expect(response.status).toBe(200);
    expect(seen).toHaveLength(1);
    const claims = jsonPart(seen[0]!.split(".")[1] ?? "");
    expect(claims).toMatchObject({ htm: "POST", htu: "https://auth.example.test/oauth/token" });
  } finally {
    globalThis.fetch = original;
    useDeviceKeyStore(null);
  }
});

test("a long run of proof challenges is signed, not given up at twelve", async () => {
  useDeviceKeyStore(memoryStore());
  await createDeviceKey();
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const proofs = JSON.parse(headers.get("x-envsync-dpop-proofs") ?? "[]") as string[];
    if (proofs.length >= 16) return new Response("ok", { status: 200 });
    return new Response(
      `DPOP_CHALLENGE {"method":"GET","htu":"https://api.example.test/api/item/${proofs.length}"}`,
      { status: 200 },
    );
  }) as typeof fetch;
  try {
    const response = await dpopFetch()("https://app.example.test/fn", { method: "POST" });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
  } finally {
    globalThis.fetch = original;
    useDeviceKeyStore(null);
  }
});

test("commitDeviceKey is what replaces the stored key", async () => {
  useDeviceKeyStore(memoryStore());
  const current = await createDeviceKey();
  const { generateDeviceKey } = await import("./dpop-key");
  const next = await generateDeviceKey();
  expect((await loadDeviceKey())?.publicJwk.x).toBe(current.publicJwk.x);
  await commitDeviceKey(next);
  expect((await loadDeviceKey())?.publicJwk.x).toBe(next.publicJwk.x);
  useDeviceKeyStore(null);
});
