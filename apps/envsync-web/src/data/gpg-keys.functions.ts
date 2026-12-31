import { createServerFn } from "@tanstack/react-start";

import { clearSignedText, sameText } from "@/lib/clear-signed";
import { api, apiJson } from "@/server/api.server";

export type GpgStatus = "active" | "revoked" | "superseded" | "expired";
export type GpgTrust = "ultimate" | "full" | "marginal" | "unknown" | "never";
export type GpgAlgorithm = "ecc-curve25519" | "ecc-p256" | "ecc-p384" | "rsa";
export type GpgKey = {
  id: string;
  name: string;
  email: string;
  fingerprint: string;
  algorithm: string;
  size: number | null;
  trust: GpgTrust;
  status: GpgStatus;
  expiresAt: string | null;
  isDefault: boolean;
};

type Raw = {
  id: string;
  name: string;
  email: string;
  fingerprint: string;
  algorithm: string;
  key_size: number | null;
  trust_level: GpgTrust;
  status: GpgStatus;
  expires_at: string | null;
  is_default: boolean;
};

const BASE = "/api/gpg_key";
const PER_PAGE = 100;

const send = <T>(path: string, body: unknown, method = "POST") =>
  apiJson<T>(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const at = (id: string, step = "") => `/${encodeURIComponent(id)}${step}`;
const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

async function readAll() {
  const all: Raw[] = [];
  for (let page = 1; ; page++) {
    const found = await apiJson<Raw[]>(`${BASE}?page=${page}&per_page=${PER_PAGE}`);
    all.push(...found);
    if (found.length < PER_PAGE) return all;
  }
}

export const loadGpgKeys = createServerFn().handler(async () => {
  const [all, { role }] = await Promise.all([readAll(), api.authentication.whoami()]);
  const keys = all.map((raw): GpgKey => {
    const over = raw.status === "active" && !!raw.expires_at && new Date(raw.expires_at).getTime() < Date.now();
    return {
      id: raw.id,
      name: raw.name,
      email: raw.email,
      fingerprint: raw.fingerprint,
      algorithm: raw.algorithm,
      size: raw.key_size,
      trust: raw.trust_level,
      status: over ? "expired" : raw.status,
      expiresAt: raw.expires_at,
      isDefault: raw.is_default && raw.status === "active",
    };
  });
  return { keys, manages: role.have_gpg_access };
});

export const generateGpgKey = createServerFn({ method: "POST" })
  .validator(
    (input: { name: string; email: string; algorithm: GpgAlgorithm; days: number | null; isDefault: boolean }) =>
      input,
  )
  .handler(async ({ data: { name, email, algorithm, days, isDefault } }) => {
    await send("/generate", {
      name,
      email,
      algorithm,
      key_size: algorithm === "rsa" ? 4096 : undefined,
      usage_flags: ["sign"],
      expires_in_days: days ?? undefined,
      is_default: isDefault,
    }, "PUT");
  });

export const importGpgKey = createServerFn({ method: "POST" })
  .validator((input: { name: string; publicKey: string; privateKey: string; passphrase: string }) => input)
  .handler(async ({ data: { name, publicKey, privateKey, passphrase } }) => {
    await send("/import", {
      name,
      armored_public_key: publicKey,
      armored_private_key: privateKey,
      passphrase: passphrase || undefined,
    }, "PUT");
  });

export type SignMode = "text" | "binary" | "clearsign";

export const signText = createServerFn({ method: "POST" })
  .validator((input: { id: string; text: string; mode: SignMode }) => input)
  .handler(async ({ data: { id, text, mode } }) => {
    const { signature } = await send<{ signature: string }>("/sign", {
      gpg_key_id: id,
      data: base64(text),
      mode,
      detached: true,
    });
    return signature;
  });

export const verifyText = createServerFn({ method: "POST" })
  .validator((input: { text: string; signature: string }) => input)
  .handler(async ({ data: { text, signature } }) => {
    // The API checks a clear-signed message against the text inside it, and ignores the other text.
    const inside = clearSignedText(signature);
    if (inside !== null && !sameText(inside, text)) return false;
    const { valid } = await send<{ valid: boolean }>("/verify", { data: base64(text), signature });
    return valid;
  });

export const readPublicKey = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    const { public_key } = await apiJson<{ public_key: string }>(`${BASE}${at(id, "/export")}`);
    return public_key;
  });

export const setGpgTrust = createServerFn({ method: "POST" })
  .validator((input: { id: string; trust: GpgTrust }) => input)
  .handler(async ({ data: { id, trust } }) => {
    await send(at(id, "/trust"), { trust_level: trust }, "PATCH");
  });

export const extendGpgKey = createServerFn({ method: "POST" })
  .validator((input: { id: string; days: number }) => input)
  .handler(async ({ data: { id, days } }) => {
    await send(at(id, "/extend-expiry"), { expires_in_days: days });
  });

export const replaceGpgKey = createServerFn({ method: "POST" })
  .validator((input: { id: string; name: string; isDefault: boolean }) => input)
  .handler(async ({ data: { id, name, isDefault } }) => {
    await send(at(id, "/rotate"), {
      name,
      expires_in_days: 365,
      revoke_previous: true,
      set_new_default: isDefault,
    });
  });

export const revokeGpgKey = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await send(at(id, "/revoke"), {});
  });

export const deleteGpgKey = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await apiJson(`${BASE}${at(id)}`, { method: "DELETE" });
  });
