import type { Auth, NewConnector, Preset, Transport } from "@/data/connectors.functions";
import { isHttps } from "@/components/ui/quick-form";

export type ConnectorForm = {
  name: string;
  kind: "api" | "mcp";
  auth: Auth;
  /** A host for an API, a full address for an MCP server. */
  address: string;
  /** Answers to what a preset asks, such as the reference of a Supabase project. */
  answers: Record<string, string>;
  client: string;
  secret: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string;
  transport: Transport;
  header: string;
  into: string;
};

export const OWN: ConnectorForm = {
  name: "",
  kind: "api",
  auth: "key",
  address: "",
  answers: {},
  client: "",
  secret: "",
  authorizeUrl: "",
  tokenUrl: "",
  scopes: "",
  transport: "streamable-http",
  header: "Authorization",
  into: "",
};

export const formOf = (preset: Preset): ConnectorForm => ({
  ...OWN,
  name: preset.name,
  kind: preset.kind,
  auth: preset.auth,
  address: preset.address,
  transport: preset.transport,
  header: preset.header ?? "",
  into: preset.into ?? "",
});

const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
/** The API checks these two itself, and answers in its own words. */
const ANSWERS: Record<string, [RegExp, string]> = {
  project_ref: [/^[a-z0-9]{1,40}$/i, "Type your project's reference."],
  region: [/^(us|eu)$/i, "Type us or eu."],
};

export function problemsOf(form: ConnectorForm, preset: Preset | null) {
  const { kind, auth } = form;
  const asks = preset?.asks ?? [];
  const wrong: Record<string, string | false> = {
    name: !form.name.trim() && "Give it a name.",
    client: auth === "app" && !form.client.trim() && "Paste the client ID of your app.",
  };
  if (!asks.length) {
    wrong.address =
      kind === "mcp"
        ? !isHttps(form.address) && "Use a full address that starts with https://"
        : !HOST.test(form.address.trim()) && "Use a name like api.company.com.";
  }
  if (auth === "key" || auth === "app") {
    wrong.secret = !form.secret.trim() && (auth === "app" ? "Paste the client secret." : "Paste the key.");
  }
  if (auth === "app" && !preset) {
    wrong.authorizeUrl = !isHttps(form.authorizeUrl) && "Use a full address that starts with https://";
    wrong.tokenUrl = !isHttps(form.tokenUrl) && "Use a full address that starts with https://";
  }
  for (const { id, label } of asks) {
    const [pattern, words] = ANSWERS[id] ?? [/\S/, `Type the ${label.toLowerCase()}.`];
    wrong[id] = !pattern.test((form.answers[id] ?? "").trim()) && words;
  }
  return wrong;
}

/** Services expect the word in front of a key in the usual header, and the bare key anywhere else. */
const prefixOf = (header: string) => (header.toLowerCase() === "authorization" ? "Bearer " : "");

function signIn({ auth, secret, client, header }: ConnectorForm, preset: Preset | null): NewConnector {
  if (auth === "app") return { oauth_client_id: client.trim(), oauth_client_secret: secret.trim() };
  if (auth !== "key") return {};
  const name = header.trim();
  // A preset knows its own prefix, so it is left alone until someone picks another header.
  if (preset && name === (preset.header ?? "")) return { secret: secret.trim() };
  return { secret: secret.trim(), header_name: name, header_prefix: prefixOf(name) };
}

export function toConnector(form: ConnectorForm, preset: Preset | null): NewConnector {
  const mcp = form.kind === "mcp";
  const address = form.address.trim();
  const body: NewConnector = { ...signIn(form, preset) };
  if (mcp) body.mcp_transport = form.transport;
  if (preset) {
    body.catalog_id = preset.id;
    if (preset.asks.length) body.user_fields = form.answers;
    else if (address !== preset.address) body[mcp ? "mcp_url" : "host"] = address;
    if (!mcp && form.into.trim() !== (preset.into ?? "")) body.env_name = form.into.trim();
    return body;
  }
  body.name = form.name.trim();
  body[mcp ? "mcp_url" : "host"] = address;
  if (mcp) return { ...body, kind: "mcp" };
  if (form.into.trim()) body.env_name = form.into.trim();
  if (form.auth !== "app") return { ...body, kind: "header" };
  return {
    ...body,
    kind: "oauth",
    oauth_authorize_url: form.authorizeUrl.trim(),
    oauth_token_url: form.tokenUrl.trim(),
    oauth_scopes: form.scopes.trim(),
  };
}
