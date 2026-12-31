import { expect, test } from "bun:test";

import { createDeviceKey, deleteDeviceKey, rotateDeviceKey, useDeviceKeyStore, type DeviceKeyRecord } from "./dpop-key";
import { signDpopProof } from "./dpop-proof";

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

test("the device key is ES256 and the private key cannot be exported", async () => {
  useDeviceKeyStore(memoryStore());
  const created = await createDeviceKey();
  expect(created.privateKey.extractable).toBe(false);
  expect(created.privateKey.algorithm).toMatchObject({ name: "ECDSA", namedCurve: "P-256" });
  expect(created.publicJwk.d).toBeUndefined();
  await expect(crypto.subtle.exportKey("jwk", created.privateKey)).rejects.toThrow();
  const proof = await signDpopProof({
    privateKey: created.privateKey,
    publicJwk: created.publicJwk,
    method: "POST",
    url: "https://api.envsync.cloud/api/projects?x=1#y",
    accessTokenHash: "hash",
  });
  const [head, claims, signature] = proof.split(".");
  expect(jsonPart(head!)).toMatchObject({ typ: "dpop+jwt", alg: "ES256" });
  expect(jsonPart(claims!)).toMatchObject({
    htm: "POST",
    htu: "https://api.envsync.cloud/api/projects",
    ath: "hash",
  });
  const jwk = { ...created.publicJwk };
  delete jwk.key_ops;
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    Uint8Array.from(atob(signature!.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0)),
    new TextEncoder().encode(`${head}.${claims}`),
  );
  expect(valid).toBe(true);
  const rotated = await rotateDeviceKey();
  expect(rotated.publicJwk.x).not.toBe(created.publicJwk.x);
  await deleteDeviceKey();
  useDeviceKeyStore(null);
});
