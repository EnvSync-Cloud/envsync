import type { CreateSamlProviderRequest, SamlProviderResponse } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { AppError } from "@shell/lib/app-error";
import { api, apiFetch } from "@shell/server/api.server";

import { readOwnMetadata, webAddress } from "../components/security/saml";

const providerOf = (row: SamlProviderResponse) => ({
  id: row.id,
  type: row.provider_type as string,
  name: row.name,
  entity: row.entity_id,
  url: row.sso_url,
  fingerprint: row.certificate_fingerprint ?? null,
  // OpenSSL writes this one as "Nov 12 00:00:00 2027 GMT".
  certUntil: row.certificate_not_after ? new Date(row.certificate_not_after).toISOString() : null,
  on: row.enabled,
  isDefault: row.is_default,
  lastUsed: row.last_sso_at ?? null,
});
export type SignInProvider = ReturnType<typeof providerOf>;

export const loadSignIn = createServerFn()
  .validator((org: { id: string; slug: string }) => org)
  .handler(async ({ data: { id, slug } }) => {
    const [rows, response] = await Promise.all([
      api.samlProviders.getAllSamlProviders(),
      apiFetch(`/api/saml/metadata/${id}`),
    ]);
    const metadata = await response.text();
    const own = readOwnMetadata(metadata);
    if (!own) throw new AppError("EnvSync's own sign-in addresses couldn't be read. Try again.", 502);
    return {
      providers: rows.sort((a, b) => a.created_at.localeCompare(b.created_at)).map(providerOf),
      metadata,
      addresses: {
        ...own,
        metadata: own.name,
        signIn: `${new URL(own.name).origin}/api/saml/sso/${encodeURIComponent(slug)}`,
      },
    };
  });

export type ProviderChange = {
  id?: string;
  type: string;
  name: string;
  isDefault: boolean;
  metadata?: string;
  entity?: string;
  url?: string;
  certificate?: string;
};

export const saveSignInProvider = createServerFn({ method: "POST" })
  .validator((change: ProviderChange) => change)
  .handler(async ({ data: { id, type, isDefault, metadata, entity, url, ...rest } }) => {
    const body = {
      ...rest,
      is_default: isDefault,
      idp_metadata_xml: metadata,
      entity_id: entity,
      sso_url: url,
    };
    if (id) await api.samlProviders.updateSamlProvider(id, body);
    else {
      const provider_type = type as CreateSamlProviderRequest.provider_type;
      await api.samlProviders.createSamlProvider({ ...body, provider_type });
    }
  });

export const switchSignInProvider = createServerFn({ method: "POST" })
  .validator((change: { id: string; on?: boolean; isDefault?: boolean }) => change)
  .handler(async ({ data: { id, on, isDefault } }) => {
    await api.samlProviders.updateSamlProvider(id, { enabled: on, is_default: isDefault });
  });

export const deleteSignInProvider = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.samlProviders.deleteSamlProvider(data);
  });

/** Where the provider's own sign-in page is, for this one attempt. */
export const startTestSignIn = createServerFn({ method: "POST" })
  .validator((attempt: { slug: string; id: string }) => attempt)
  .handler(async ({ data: { slug, id } }) => {
    const { redirect_url } = await api.samlSso.startPublicSamlSso(slug, { provider_id: id });
    const address = webAddress(redirect_url);
    if (!address) throw new AppError("Their sign-in page isn't a web address. Check it under Edit.", 422);
    return address;
  });
