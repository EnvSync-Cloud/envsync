import type { AcmeCertificateResponse } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { AppError } from "@shell/lib/app-error";
import { loadPeople } from "@shell/data/projects.functions";
import { api } from "@shell/server/api.server";

const certificateOf = (row: AcmeCertificateResponse) => ({
  id: row.id,
  names: row.identifiers.map((one) => one.value),
  serial: row.serial_hex ?? "",
  issued: row.created_at,
  until: row.not_after,
  revokedAt: row.revoked_at,
});
export type AcmeCertificate = ReturnType<typeof certificateOf>;

async function hasAuthority() {
  try {
    await api.certificates.getOrgCa();
    return true;
  } catch (error) {
    if (error instanceof AppError && error.status === 404) return false;
    throw error;
  }
}

/** Null until the organization has a certificate authority. */
export const loadAcme = createServerFn().handler(async () => {
  if (!(await hasAuthority())) return null;
  const [signIns, certificates, people] = await Promise.all([
    api.acme.listAcmeEab(),
    api.acme.listAcmeCertificates(),
    loadPeople(),
  ]);
  return {
    signIns: signIns
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((row) => ({
        id: row.id,
        keyId: row.kid,
        by: people.find((person) => person.id === row.created_by)?.name ?? "someone who left",
        at: row.created_at,
      })),
    certificates: certificates
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(certificateOf),
  };
});

export const createAcmeSignIn = createServerFn({ method: "POST" }).handler(async () => {
  const { kid, hmac_key } = await api.acme.createAcmeEab();
  return `Key ID: ${kid}\nHMAC: ${hmac_key}`;
});

export const revokeAcmeCertificate = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.acme.revokeAcmeCertificate(data, {});
  });
