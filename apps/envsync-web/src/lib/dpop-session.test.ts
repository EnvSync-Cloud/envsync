import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import { p256 } from "@noble/curves/nist.js";

import { ONBOARD_SIGNIN_FAILED_MESSAGE } from "./onboard-complete";
import {
  clearAccessToken,
  completeOnboardWebSession,
  exchangeStepUp,
  getAccessToken,
  proofUrl,
  resourceRequestUrl,
  setAccessToken,
  signProof,
  type DeviceKey,
  type SoftwarePrivateKey,
} from "./dpop-session";

function decodePart(part: string) {
  const padded = part.replace(/-/g, "+").replace(/_/g, "/");
  const json = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  return JSON.parse(json) as Record<string, unknown>;
}

async function deviceKey(): Promise<DeviceKey> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    privateKey: pair.privateKey,
    publicJwk: {
      kty: exported.kty,
      crv: exported.crv,
      x: exported.x,
      y: exported.y,
    },
  };
}

function installBrowserShims(): () => void {
  const restore: Array<() => void> = [];
  const defineMissing = (key: "sessionStorage" | "document" | "indexedDB", value: unknown) => {
    if (typeof globalThis[key] !== "undefined") return;
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
    restore.push(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  };
  if (typeof globalThis.sessionStorage === "undefined") {
    const data = new Map<string, string>();
    defineMissing("sessionStorage", {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => {
          data.set(key, value);
        },
        removeItem: (key: string) => {
          data.delete(key);
        },
        key: (index: number) => [...data.keys()][index] ?? null,
        get length() {
          return data.size;
        },
        clear: () => data.clear(),
      });
  }
  if (typeof globalThis.document === "undefined") {
    const jar = new Map<string, string>();
    defineMissing("document", {
        get cookie() {
          return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
        },
        set cookie(assignment: string) {
          const [pair] = assignment.split(";");
          const separator = pair.indexOf("=");
          if (separator < 0) return;
          jar.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
        },
      });
  }
  if (typeof globalThis.indexedDB === "undefined") {
  const databases = new Map<string, Map<string, Map<unknown, unknown>>>();
  const factory = {
    open(name: string) {
      const stores = databases.get(name) ?? new Map<string, Map<unknown, unknown>>();
      const isNew = !databases.has(name);
      databases.set(name, stores);
      const request: {
        result?: {
          objectStoreNames: { contains(store: string): boolean };
          createObjectStore(store: string): void;
          transaction(store: string): { objectStore(): Record<string, (key: unknown, value?: unknown) => { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null; error: null }> };
          close(): void;
        };
        error: null;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
      } = { error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      request.result = {
        objectStoreNames: { contains: (store: string) => stores.has(store) },
        createObjectStore(store: string) {
          if (!stores.has(store)) stores.set(store, new Map());
        },
        transaction(store: string) {
          const bucket = stores.get(store) ?? new Map<unknown, unknown>();
          stores.set(store, bucket);
          const deferred = (result: unknown) => {
            const query: { result?: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null; error: null } = {
              result,
              onsuccess: null,
              onerror: null,
              error: null,
            };
            queueMicrotask(() => query.onsuccess?.());
            return query;
          };
          return {
            objectStore: () => ({
              get: (key: unknown) => deferred(bucket.get(key)),
              put: (value: unknown, key: unknown) => {
                bucket.set(key, value);
                return deferred(key);
              },
              delete: (key: unknown) => {
                bucket.delete(key);
                return deferred(undefined);
              },
            }),
          };
        },
        close() {},
      };
      queueMicrotask(() => {
        if (isNew) request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    },
  };
    defineMissing("indexedDB", factory);
  }
  return () => {
    for (const undo of restore.reverse()) undo();
  };
}

function storageContains(token: string) {
  const buckets = [globalThis.localStorage, globalThis.sessionStorage].filter(
    Boolean,
  );
  for (const bucket of buckets) {
    for (let index = 0; index < bucket.length; index += 1) {
      const key = bucket.key(index);
      if (!key) continue;
      if (key.includes(token) || bucket.getItem(key)?.includes(token))
        return true;
    }
  }
  return false;
}

describe("dashboard DPoP session", () => {
  test("signs a resource proof as DPoP and keeps the access token out of storage", async () => {
    const key = await deviceKey();
    const accessToken = "super-secret-access-token";
    setAccessToken(accessToken);
    const proof = await signProof({
      key,
      method: "get",
      url: "https://api.envsync.cloud/api/auth/me?org=1#hash",
      accessToken,
    });

    const [encodedHeader, encodedClaims] = proof.split(".");
    const header = decodePart(encodedHeader);
    const claims = decodePart(encodedClaims);
    expect(header.typ).toBe("dpop+jwt");
    expect(header.alg).toBe("ES256");
    expect(JSON.stringify(header.jwk)).not.toContain('"d"');
    expect(claims.htm).toBe("GET");
    expect(claims.htu).toBe(proofUrl("https://api.envsync.cloud/api/auth/me"));
    expect(typeof claims.ath).toBe("string");
    expect(proof).not.toContain(accessToken);
    expect(storageContains(accessToken)).toBe(false);
    clearAccessToken();
  });

  test("omits ath on a token-endpoint proof", async () => {
    const key = await deviceKey();
    const proof = await signProof({
      key,
      method: "POST",
      url: "https://auth.envsync.cloud/oauth/token",
    });
    const claims = decodePart(proof.split(".")[1]);
    expect(claims.htu).toBe("https://auth.envsync.cloud/oauth/token");
    expect(claims.ath).toBeUndefined();
  });

  test("signs with a software P-256 key when WebCrypto is unavailable", async () => {
    const { secretKey } = p256.keygen();
    const uncompressed = p256.getPublicKey(secretKey, false);
    const bytesToBase64Url = (bytes: Uint8Array) => {
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
    };
    const privateKey: SoftwarePrivateKey = {
      software: "p256",
      d: bytesToBase64Url(secretKey),
    };
    const key: DeviceKey = {
      privateKey,
      publicJwk: {
        kty: "EC",
        crv: "P-256",
        x: bytesToBase64Url(uncompressed.slice(1, 33)),
        y: bytesToBase64Url(uncompressed.slice(33, 65)),
      },
    };
    const browserCrypto = globalThis.crypto;
    const accessToken = "fixture-access-token";
    const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
    let proof: string;
    try {
      Object.defineProperty(globalThis, "crypto", {
        configurable: true,
        value: { getRandomValues: browserCrypto.getRandomValues.bind(browserCrypto) },
      });
      proof = await signProof({
        key,
        method: "GET",
        url: "http://api.lvh.me:4000/api/auth/me",
        accessToken,
      });
    } finally {
      Object.defineProperty(globalThis, "crypto", cryptoDescriptor);
    }
    const [encodedHeader, encodedClaims, encodedSignature] = proof.split(".");
    const header = decodePart(encodedHeader);
    expect(header.alg).toBe("ES256");
    expect(header.jwk).toEqual(key.publicJwk);
    const claims = decodePart(encodedClaims);
    expect(claims.ath).toBe(createHash("sha256").update(accessToken).digest("base64url"));
    expect(claims.jti).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const signingInput = new TextEncoder().encode(`${encodedHeader}.${encodedClaims}`);
    const paddedSignature = encodedSignature.replace(/-/g, "+").replace(/_/g, "/")
      + "=".repeat((4 - (encodedSignature.length % 4)) % 4);
    const signature = Uint8Array.from(atob(paddedSignature), (char) => char.charCodeAt(0));
    expect(p256.verify(signature, signingInput, uncompressed, { lowS: true, prehash: true })).toBe(true);
  });

  test("exchangeStepUp sends the CSRF cookie as X-CSRF-Token", async () => {
    const restoreBrowserShims = installBrowserShims();
    const csrf = "csrf-token-value";
    document.cookie = `envsync_csrf=${encodeURIComponent(csrf)}`;
    sessionStorage.removeItem("envsync_step_up_state");
    clearAccessToken();
    const calls: Array<RequestInit | undefined> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(init);
      return new Response(JSON.stringify({ return_path: "/org/agent-vault" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const returnPath = await exchangeStepUp("step-up-code", `su_${"a".repeat(32)}`);
      expect(returnPath).toBe("/org/agent-vault");
      expect(calls.length).toBeGreaterThan(0);
      const headers = new Headers(calls[0]?.headers);
      expect(headers.get("X-CSRF-Token")).toBe(csrf);
      expect(headers.get("Content-Type")).toBe("application/json");
      expect(calls[0]?.credentials).toBe("include");
      expect(calls[0]?.method).toBe("POST");
    } finally {
      globalThis.fetch = originalFetch;
      clearAccessToken();
      restoreBrowserShims();
    }
  });

  test("fills path parameters before the proof URL is signed", () => {
    expect(
      resourceRequestUrl("https://api.envsync.cloud/", "/api/apps/{app_id}/env/{env_type_id}", {
        app_id: "app 1",
        env_type_id: "env/1",
      }),
    ).toBe("https://api.envsync.cloud/api/apps/app%201/env/env/1");
  });

  test("completeOnboardWebSession uses API error copy and a neutral fallback", async () => {
    const restoreBrowserShims = installBrowserShims();
    const originalFetch = globalThis.fetch;
    const respond = (body: BodyInit | null, status: number, contentType?: string) =>
      new Response(body, {
        status,
        headers: contentType ? { "Content-Type": contentType } : undefined,
      });

    try {
      globalThis.fetch = (async (_input: RequestInfo | URL, _init?: RequestInit) =>
        respond(
          JSON.stringify({ error: "Your CLI is ready. Sign in to the dashboard separately." }),
          401,
          "application/json",
        )) as typeof fetch;
      await expect(completeOnboardWebSession("ob_1", "nonce-1")).rejects.toThrow(
        "Your CLI is ready. Sign in to the dashboard separately.",
      );

      globalThis.fetch = (async (_input: RequestInfo | URL, _init?: RequestInit) =>
        respond("Bad Gateway", 502, "text/html")) as typeof fetch;
      await expect(completeOnboardWebSession("ob_1", "nonce-1")).rejects.toThrow(
        ONBOARD_SIGNIN_FAILED_MESSAGE,
      );

      globalThis.fetch = (async (_input: RequestInfo | URL, _init?: RequestInit) =>
        respond(JSON.stringify({ access_token: "dpop-access" }), 200, "application/json")) as typeof fetch;
      await completeOnboardWebSession("ob_1", "nonce-1");
      expect(getAccessToken()).toBe("dpop-access");
    } finally {
      globalThis.fetch = originalFetch;
      clearAccessToken();
      restoreBrowserShims();
    }
  });
});
