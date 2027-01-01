import { expect, test } from "bun:test";

import { createDeviceKey, loadDeviceKey, useDeviceKeyStore, type DeviceKeyRecord } from "./dpop-key";
import { dpopFetch } from "./dpop-channel";
import { currentTokenHash, publicJwkThumbprint } from "./dpop-proof";

function jsonPart(part: string) {
  const padded = part.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  return JSON.parse(atob(padded)) as Record<string, unknown>;
}

function claimsOf(proof: string) {
  return jsonPart(proof.split(".")[1] ?? "");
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

type Challenge = { method: string; htu: string; ath?: string; rotate?: boolean; commitJkt?: string };

function proofsFrom(init?: RequestInit): string[] {
  return JSON.parse(new Headers(init?.headers).get("x-envsync-dpop-proofs") ?? "[]") as string[];
}

const shellWave1: Challenge[] = [
  { method: "GET", htu: "https://api.example.test/api/whoami" },
  { method: "GET", htu: "https://api.example.test/api/permissions" },
  { method: "GET", htu: "https://api.example.test/api/apps" },
  { method: "GET", htu: "https://api.example.test/api/environments" },
  { method: "GET", htu: "https://api.example.test/api/flags" },
];

const shellWave2: Challenge[] = ["pending", "failed", "approved", "rejected"].map((status) => ({
  method: "GET",
  htu: `https://api.example.test/api/change_request/${status}`,
  ath: "token-hash",
}));

test("a batched challenge is signed once and retried with every proof", async () => {
  useDeviceKeyStore(memoryStore());
  await createDeviceKey();
  const challenges: Challenge[] = [
    { method: "GET", htu: "https://api.example.test/api/whoami", ath: "hash-a" },
    { method: "GET", htu: "https://api.example.test/api/permissions", ath: "hash-a" },
    { method: "GET", htu: "https://api.example.test/api/apps" },
    { method: "POST", htu: "https://api.example.test/api/flags" },
  ];
  let rounds = 0;
  let signed: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    rounds += 1;
    const proofs = proofsFrom(init);
    if (proofs.length < challenges.length) {
      return new Response(`DPOP_CHALLENGE ${JSON.stringify({ challenges })}`, { status: 401 });
    }
    signed = proofs;
    return new Response("ok", { status: 200 });
  }) as typeof fetch;
  try {
    const response = await dpopFetch()("https://app.example.test/fn", { method: "POST" });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
    expect(rounds).toBe(2);
    expect(signed).toHaveLength(challenges.length);
    expect(currentTokenHash()).toBe("hash-a");
    const targets = signed.map((proof) => {
      const claims = claimsOf(proof);
      return `${claims.htm} ${claims.htu}`;
    });
    expect(targets.sort()).toEqual(
      challenges.map((challenge) => `${challenge.method} ${challenge.htu}`).sort(),
    );
    expect(new Set(signed.map((proof) => claimsOf(proof).jti)).size).toBe(challenges.length);
  } finally {
    globalThis.fetch = original;
    useDeviceKeyStore(null);
  }
});

test("four identical targets in one batch become four proofs", async () => {
  useDeviceKeyStore(memoryStore());
  await createDeviceKey();
  const challenges: Challenge[] = Array.from({ length: 4 }, () => ({
    method: "GET",
    htu: "https://api.example.test/api/change_request",
    ath: "same-token",
  }));
  let rounds = 0;
  let signed: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    rounds += 1;
    const proofs = proofsFrom(init);
    if (proofs.length < challenges.length) {
      return new Response(`DPOP_CHALLENGE ${JSON.stringify({ challenges })}`, { status: 401 });
    }
    signed = proofs;
    return new Response("ok", { status: 200 });
  }) as typeof fetch;
  try {
    const response = await dpopFetch()("https://app.example.test/fn", { method: "POST" });
    expect(response.status).toBe(200);
    expect(rounds).toBe(2);
    expect(signed).toHaveLength(4);
    expect(signed.every((proof) => claimsOf(proof).htu === challenges[0]!.htu)).toBe(true);
    expect(new Set(signed.map((proof) => claimsOf(proof).jti)).size).toBe(4);
  } finally {
    globalThis.fetch = original;
    useDeviceKeyStore(null);
  }
});

test("a loadShell-shaped flow finishes in three rounds, not one per call", async () => {
  useDeviceKeyStore(memoryStore());
  await createDeviceKey();
  let rounds = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    rounds += 1;
    const proved = new Set(proofsFrom(init).map((proof) => `${claimsOf(proof).htm} ${claimsOf(proof).htu}`));
    const covered = (wave: Challenge[]) => wave.every((item) => proved.has(`${item.method} ${item.htu}`));
    const missing = covered(shellWave1) ? (covered(shellWave2) ? [] : shellWave2) : shellWave1;
    if (missing.length === 0) return new Response("shell", { status: 200 });
    return new Response(`DPOP_CHALLENGE ${JSON.stringify({ challenges: missing })}`, { status: 401 });
  }) as typeof fetch;
  try {
    const response = await dpopFetch()("https://app.example.test/load-shell", { method: "POST" });
    expect(await response.text()).toBe("shell");
    // Wave one, wave two, then the shell. Twelve sequential challenges would be ten or more.
    expect(rounds).toBe(3);
  } finally {
    globalThis.fetch = original;
    useDeviceKeyStore(null);
  }
});

test("a flat DPoP challenge still signs and retries", async () => {
  useDeviceKeyStore(memoryStore());
  await createDeviceKey();
  let rounds = 0;
  let htu = "";
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    rounds += 1;
    const proofs = proofsFrom(init);
    if (proofs.length === 0) {
      return new Response(
        'DPOP_CHALLENGE {"method":"GET","htu":"https://api.example.test/api/whoami","ath":"legacy-hash"}',
        { status: 401 },
      );
    }
    htu = String(claimsOf(proofs[0] ?? "").htu ?? "");
    return new Response("ok", { status: 200 });
  }) as typeof fetch;
  try {
    const response = await dpopFetch()("https://app.example.test/fn", { method: "POST" });
    expect(response.status).toBe(200);
    expect(rounds).toBe(2);
    expect(htu).toBe("https://api.example.test/api/whoami");
    expect(currentTokenHash()).toBe("legacy-hash");
  } finally {
    globalThis.fetch = original;
    useDeviceKeyStore(null);
  }
});

test("a Seroval-encoded batch is signed in one pass", async () => {
  useDeviceKeyStore(memoryStore());
  await createDeviceKey();
  const payload = JSON.stringify({
    challenges: [
      { method: "GET", htu: "https://api.example.test/api/whoami" },
      { method: "GET", htu: "https://api.example.test/api/flags" },
    ],
  });
  const body = `{"t":10,"p":{"k":["error"],"v":[{"s":${JSON.stringify(JSON.stringify(payload))},"c":"$TSR/t/app-error"},{"s":"DPOP_CHALLENGE"}]}}`;
  let signed: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const proofs = proofsFrom(init);
    if (proofs.length < 2) return new Response(body, { status: 200 });
    signed = proofs;
    return new Response("ok", { status: 200 });
  }) as typeof fetch;
  try {
    const response = await dpopFetch()("https://app.example.test/fn", { method: "POST" });
    expect(response.status).toBe(200);
    expect(signed.map((proof) => claimsOf(proof).htu).sort()).toEqual([
      "https://api.example.test/api/flags",
      "https://api.example.test/api/whoami",
    ]);
  } finally {
    globalThis.fetch = original;
    useDeviceKeyStore(null);
  }
});

test("rotation and the other challenges in one payload are signed together", async () => {
  useDeviceKeyStore(memoryStore());
  const current = await createDeviceKey();
  const challenges: Challenge[] = [
    { method: "POST", htu: "https://auth.example.test/oauth/token", rotate: true },
    { method: "GET", htu: "https://api.example.test/api/whoami" },
    { method: "GET", htu: "https://api.example.test/api/flags" },
  ];
  let rounds = 0;
  let bind = "";
  let signed: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    rounds += 1;
    const headers = new Headers(init?.headers);
    const proofs = proofsFrom(init);
    bind = headers.get("x-envsync-dpop-bind") ?? "";
    if (!bind || proofs.length < challenges.length) {
      return new Response(`DPOP_CHALLENGE ${JSON.stringify({ challenges })}`, { status: 401 });
    }
    signed = proofs;
    const header = jsonPart(bind.split(".")[0] ?? "") as { jwk?: JsonWebKey };
    const jkt = await publicJwkThumbprint(header.jwk ?? {});
    return new Response("ok", { status: 200, headers: { "x-envsync-dpop-jkt": jkt } });
  }) as typeof fetch;
  try {
    const response = await dpopFetch()("https://app.example.test/fn", { method: "POST" });
    expect(response.status).toBe(200);
    expect(rounds).toBe(2);
    expect(signed).toHaveLength(3);
    const rotation = signed.map(claimsOf).find((claims) => typeof claims.dpop_jkt === "string");
    const stored = await loadDeviceKey();
    expect(rotation?.dpop_jkt).toBe(await publicJwkThumbprint(stored!.publicJwk));
    expect(stored?.publicJwk.x).not.toBe(current.publicJwk.x);
    expect(stored?.privateKey.extractable).toBe(false);
    const bindClaims = jsonPart(bind.split(".")[1] ?? "");
    expect(bindClaims.prev_jkt).toBe(await publicJwkThumbprint(current.publicJwk));
    const ordinary = signed.map(claimsOf).filter((claims) => claims.dpop_jkt === undefined);
    expect(ordinary.map((claims) => claims.htu).sort()).toEqual([
      "https://api.example.test/api/flags",
      "https://api.example.test/api/whoami",
    ]);
  } finally {
    globalThis.fetch = original;
    useDeviceKeyStore(null);
  }
});
