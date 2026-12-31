import type { CreateOidcProviderRequest, OidcProviderResponse } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { api } from "@shell/server/api.server";

const sourceOf = (row: OidcProviderResponse) => ({
  id: row.id,
  type: row.provider_type as string,
  issuer: row.issuer_url,
  audience: row.audience,
  subjects: row.allowed_subjects,
  on: row.enabled,
});
export type KeylessSource = ReturnType<typeof sourceOf>;

export const loadKeylessSources = createServerFn().handler(async () => {
  const rows = await api.oidcProviders.getAllOidcProviders();
  return rows.sort((a, b) => a.created_at.localeCompare(b.created_at)).map(sourceOf);
});

type NewSource = { type: string; issuer: string; audience: string; subjects: string[] };

export const addKeylessSource = createServerFn({ method: "POST" })
  .validator((source: NewSource) => source)
  .handler(async ({ data: { type, issuer, audience, subjects } }) => {
    await api.oidcProviders.createOidcProvider({
      provider_type: type as CreateOidcProviderRequest.provider_type,
      issuer_url: issuer,
      audience,
      allowed_subjects: subjects,
    });
  });

type SourceChange = { id: string; audience?: string; subjects?: string[]; on?: boolean };

export const updateKeylessSource = createServerFn({ method: "POST" })
  .validator((change: SourceChange) => change)
  .handler(async ({ data: { id, audience, subjects, on } }) => {
    await api.oidcProviders.updateOidcProvider(id, { audience, allowed_subjects: subjects, enabled: on });
  });

export const deleteKeylessSource = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.oidcProviders.deleteOidcProvider(data);
  });
