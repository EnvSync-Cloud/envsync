import { createServerFn } from "@tanstack/react-start";

import { AppError } from "@/lib/app-error";
import { apiJson } from "@/server/api.server";
import { connectorCallback, rememberConnector } from "@/server/connector.server";

import { brandOf } from "./agents.functions";

/** How a service lets agents in: with a key, after you sign in, through an app you made there, or openly. */
export type Auth = "key" | "signin" | "app" | "none";
export type Transport = "streamable-http" | "sse";
export type Preset = {
  id: string;
  name: string;
  brand: string | null;
  kind: "api" | "mcp";
  category: string;
  host: string;
  /** The host for an API, the full address for an MCP server. */
  address: string;
  auth: Auth;
  header: string | null;
  into: string | null;
  transport: Transport;
  asks: { id: string; label: string; placeholder: string }[];
};

type RawPreset = {
  id: string;
  name: string;
  kind: "api" | "mcp";
  category: string;
  host: string | null;
  endpoint: string | null;
  mcp_transport: Transport | null;
  auth_scheme: "bearer" | "header" | "query" | "none" | "oauth";
  header_name: string | null;
  env_name: string | null;
  user_fields: { id: string; label: string; required: boolean; placeholder?: string }[];
  logo_url: string | null;
  oauth_requires_client: boolean;
};

function authOf({ auth_scheme, oauth_requires_client }: RawPreset): Auth {
  if (auth_scheme === "none") return "none";
  if (auth_scheme === "oauth") return oauth_requires_client ? "app" : "signin";
  return "key";
}

function hostOf({ host, endpoint }: RawPreset) {
  if (host) return host;
  return endpoint && URL.canParse(endpoint) ? new URL(endpoint).hostname : "";
}

export const loadCatalog = createServerFn().handler(async () => {
  const { connectors } = await apiJson<{ connectors: RawPreset[] }>("/api/machine_vault/connector-catalog");
  return connectors.map(
    (raw): Preset => ({
      id: raw.id,
      name: raw.name,
      brand: brandOf(raw.logo_url),
      kind: raw.kind,
      category: raw.category,
      host: hostOf(raw),
      address: (raw.kind === "mcp" ? raw.endpoint : raw.host) ?? "",
      auth: authOf(raw),
      header: raw.header_name,
      into: raw.env_name,
      transport: raw.mcp_transport ?? "streamable-http",
      asks: raw.user_fields.map(({ id, label, placeholder = "" }) => ({ id, label, placeholder })),
    }),
  );
});

const groupPath = (name: string) => `/api/machine_vault/access-groups/${encodeURIComponent(name)}`;

/** The body the API takes. Only what differs from a preset is sent along with its id. */
export type NewConnector = {
  catalog_id?: string;
  name?: string;
  kind?: "header" | "oauth" | "mcp";
  host?: string;
  mcp_url?: string;
  mcp_transport?: Transport;
  header_name?: string;
  header_prefix?: string;
  env_name?: string;
  user_fields?: Record<string, string>;
  secret?: string;
  oauth_client_id?: string;
  oauth_client_secret?: string;
  oauth_authorize_url?: string;
  oauth_token_url?: string;
  oauth_scopes?: string;
};

export const attachConnector = createServerFn({ method: "POST" })
  .validator((input: { group: string; connector: NewConnector }) => input)
  .handler(async ({ data: { group, connector } }) => {
    const { status } = await apiJson<{ status: string }>(`${groupPath(group)}/integrations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(connector),
    });
    return { ready: status === "active" };
  });

type Which = { group: string; id: string };

export const removeConnector = createServerFn({ method: "POST" })
  .validator((input: Which) => input)
  .handler(async ({ data: { group, id } }) => {
    await apiJson(`${groupPath(group)}/integrations/${encodeURIComponent(id)}`, { method: "DELETE" });
  });

/** Answers with the service's own page, where someone allows EnvSync. */
export const authorizeConnector = createServerFn({ method: "POST" })
  .validator((input: Which) => input)
  .handler(async ({ data: { group, id } }) => {
    const where = new URLSearchParams({ redirect_uri: connectorCallback() });
    const { authorize_url, state } = await apiJson<{ authorize_url: string; state: string }>(
      `${groupPath(group)}/oauth/${encodeURIComponent(id)}/start?${where}`,
    );
    if (!URL.canParse(authorize_url) || !/^https?:$/.test(new URL(authorize_url).protocol)) {
      throw new AppError("This service gave an address that can't be opened.", 502);
    }
    await rememberConnector(state, { group, integrationId: id });
    return authorize_url;
  });
