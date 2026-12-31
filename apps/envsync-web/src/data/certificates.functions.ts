import { X509Certificate } from "node:crypto";

import { createServerFn } from "@tanstack/react-start";

import { rethrowDpopChallenge } from "@/lib/app-error";
import { chainOf, splitCertificates } from "@/lib/certificate-chain";
import { api, apiJson } from "@/server/api.server";

export type CertificateStatus = "active" | "revoked" | "expired" | "superseded";
export type Certificate = {
  id: string;
  /** A person's email address, or a service's name. */
  subject: string;
  kind: "person" | "service" | "request";
  serial: string;
  status: CertificateStatus;
  expiresAt: string | null;
  renews: boolean;
  project: string | null;
  env: string | null;
};
export type Authority = { subject: string; serial: string; expiresAt: string | null };
export type EnvAuthority = { env: string; label: string; at: string };

type Raw = {
  id: string;
  cert_type: string;
  subject_cn: string;
  serial_hex: string;
  status: CertificateStatus;
  cert_pem: string | null;
  not_after: string | null;
  metadata: Record<string, string> | null;
  is_system_generated: boolean;
  auto_renew: boolean;
  app_id: string | null;
  env_type_id: string | null;
  created_at: string;
};
/** With approvals on, asking for a certificate opens a change request, which has no serial. */
type Issued = Partial<Raw> & { key_pem?: string };

const BASE = "/api/certificate";
const PER_PAGE = 100;

const send = <T>(path: string, body: unknown, method = "POST") =>
  apiJson<T>(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

function open(pem: string | null) {
  try {
    return pem ? new X509Certificate(pem) : null;
  } catch {
    return null;
  }
}

/** The API leaves the end date out for people and for the authority, but the certificate has it. */
function endOf({ not_after, cert_pem }: Raw) {
  const end = not_after ?? open(cert_pem)?.validTo;
  return end ? new Date(end).toISOString() : null;
}

/** The API calls every signed request "csr", because it looks for the name in the encoded text. */
const signedName = ({ cert_pem, subject_cn }: Raw) =>
  open(cert_pem)?.subject?.match(/^CN=(.+)$/m)?.[1] ?? subject_cn;

function toCertificate(raw: Raw): Certificate {
  const expiresAt = endOf(raw);
  const over = raw.status === "active" && expiresAt !== null && new Date(expiresAt).getTime() < Date.now();
  const signed = raw.metadata?.issued_source === "csr";
  return {
    id: raw.id,
    subject: signed ? signedName(raw) : raw.subject_cn,
    kind: raw.cert_type === "member" ? "person" : signed ? "request" : "service",
    serial: raw.serial_hex,
    status: over ? "expired" : raw.status,
    expiresAt,
    renews: raw.auto_renew,
    project: raw.app_id,
    env: raw.env_type_id,
  };
}

async function readAll() {
  const all: Raw[] = [];
  for (let page = 1; ; page++) {
    const found = await apiJson<Raw[]>(
      `${BASE}?page=${page}&per_page=${PER_PAGE}&include_system_generated=true`,
    );
    all.push(...found);
    if (found.length < PER_PAGE) return all;
  }
}

const signsNow = (raw: Raw) => raw.cert_type === "org_ca" && raw.status === "active";
const ownAuthority = (all: Raw[]) => all.find((raw) => signsNow(raw) && !raw.env_type_id);

export const loadCertificates = createServerFn().handler(async () => {
  const [all, { role }] = await Promise.all([readAll(), api.authentication.whoami()]);
  const own = ownAuthority(all);
  return {
    manages: role.have_cert_access,
    authority: own ? { subject: own.subject_cn, serial: own.serial_hex, expiresAt: endOf(own) } : null,
    envAuthorities: all.filter(signsNow).flatMap((raw): EnvAuthority[] =>
      raw.env_type_id ? [{ env: raw.env_type_id, label: raw.subject_cn, at: raw.created_at }] : [],
    ),
    // EnvSync keeps one of its own for each person, to sign their requests. Nobody manages those.
    certificates: all
      .filter((raw) => !raw.is_system_generated && ["member", "leaf"].includes(raw.cert_type))
      .map(toCertificate),
  };
});

export const setUpAuthority = createServerFn({ method: "POST" })
  .validator((name: string) => name)
  .handler(async ({ data: name }) => {
    await send("/ca/init", { org_name: name });
  });

type NewCertificate =
  | { kind: "person"; email: string }
  | { kind: "service"; name: string; otherNames: string[]; days: number; project: string; env: string; renews: boolean };

export type NewKey = { subject: string; key: string; waiting: boolean };

export const issueCertificate = createServerFn({ method: "POST" })
  .validator((input: NewCertificate) => input)
  .handler(async ({ data }): Promise<NewKey> => {
    if (data.kind === "person") {
      const issued = await send<Issued>("/issue", { member_email: data.email });
      return { subject: data.email, key: issued.key_pem ?? "", waiting: false };
    }
    const issued = await send<Issued>("/issue-leaf", {
      common_name: data.name,
      sans: data.otherNames,
      ttl_days: data.days,
      app_id: data.project,
      env_type_id: data.env || undefined,
    });
    const waiting = !issued.serial_hex;
    // The key is already made and shown only now, so a failure here must not lose it.
    if (data.renews && !waiting) {
      await send(`/${issued.id}/auto-renew`, { auto_renew: true }, "PATCH").catch((error: unknown) => {
        rethrowDpopChallenge(error);
        return null;
      });
    }
    return { subject: data.name, key: issued.key_pem ?? "", waiting };
  });

export const signRequest = createServerFn({ method: "POST" })
  .validator((input: { request: string; days: number }) => input)
  .handler(async ({ data }) => {
    const signed = await send<Raw>("/sign-csr", { csr_pem: data.request, ttl_days: data.days });
    return signed.subject_cn;
  });

export const setRenewal = createServerFn({ method: "POST" })
  .validator((input: { id: string; renews: boolean }) => input)
  .handler(async ({ data: { id, renews } }) => {
    await send(`/${encodeURIComponent(id)}/auto-renew`, { auto_renew: renews }, "PATCH");
  });

export const replaceCertificate = createServerFn({ method: "POST" })
  .validator((input: { id: string; revokeOld: boolean }) => input)
  .handler(async ({ data: { id, revokeOld } }) => {
    const step = revokeOld ? "rotate" : "renew";
    const issued = await send<Issued>(`/${encodeURIComponent(id)}/${step}`, {
      revoke_previous: revokeOld,
      ...(revokeOld && { reason: 4 }),
    });
    return issued.key_pem ?? "";
  });

export const revokeCertificate = createServerFn({ method: "POST" })
  .validator((input: { serial: string; reason: number }) => input)
  .handler(async ({ data: { serial, reason } }) => {
    await send(`/${encodeURIComponent(serial)}/revoke`, { reason });
  });

export const checkCertificate = createServerFn({ method: "POST" })
  .validator((serial: string) => serial)
  .handler(async ({ data: serial }) => {
    const { status } = await apiJson<{ status: string }>(`${BASE}/${encodeURIComponent(serial)}/ocsp`);
    return status;
  });

/**
 * Once an environment has its own authority, the API's chain starts with that one for every
 * certificate. So follow each certificate to the one that signed it.
 */
export const readChain = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    const [own, all, above] = await Promise.all([
      apiJson<Raw>(`${BASE}/${encodeURIComponent(id)}`),
      readAll(),
      apiJson<{ chain_pem: string }>(`${BASE}/chain`),
    ]);
    const authorities = all.filter((raw) => raw.cert_type === "org_ca").map((raw) => raw.cert_pem ?? "");
    return chainOf(own.cert_pem ?? "", [...authorities, above.chain_pem].join("\n"));
  });

export const readAuthorityCertificate = createServerFn({ method: "POST" }).handler(
  async () => ownAuthority(await readAll())?.cert_pem ?? "",
);

export const readRevocationList = createServerFn({ method: "POST" }).handler(async () => {
  const { crl_pem } = await apiJson<{ crl_pem: string }>(`${BASE}/crl`);
  return crl_pem;
});

export const makeAuthorityRequest = createServerFn({ method: "POST" })
  .validator((name: string) => name)
  .handler(async ({ data: name }) => {
    const { csr_pem } = await send<{ csr_pem: string }>("/ca/csr", { org_name: name });
    return csr_pem;
  });

export const installAuthority = createServerFn({ method: "POST" })
  .validator((chain: string) => chain)
  .handler(async ({ data: chain }) => {
    const [own, ...above] = splitCertificates(chain);
    await send("/ca/install", { cert_pem: own, chain_pem: above.join("\n") || undefined });
  });

export const labelEnvironment = createServerFn({ method: "POST" })
  .validator((input: { env: string; label: string }) => input)
  .handler(async ({ data: { env, label } }) => {
    await send("/ca/env", { env_type_id: env, name: label || undefined });
  });
