import { type ConnectorOAuthConfig } from "@/helpers/oauth-grant";
import { assertSafeMcpUrl } from "@/helpers/provider-url";
import { ValidationError } from "@/libs/errors";
import type { TokenVaultIntegrationKind } from "@/types/db";

export const CONNECTOR_CATALOG_ID = "envsync-prebuilt";
export const CONNECTOR_CATALOG_VERSION = "2026-12-28.1";

export const CONNECTOR_CATEGORIES = [
	"Developer tools",
	"AI",
	"Payments",
	"Observability",
	"Database",
	"Communication",
] as const;

export type ConnectorCategory = (typeof CONNECTOR_CATEGORIES)[number];
export type ConnectorCatalogKind = "api" | "mcp";
export type ConnectorAuthScheme = "bearer" | "header" | "query" | "none" | "oauth";
export type McpTransport = "streamable-http" | "sse";

export type ConnectorUserField = {
	id: string;
	label: string;
	required: boolean;
	placeholder?: string;
};

export type ConnectorSecretHeader = {
	name: string;
	prefix: string;
};

export type ConnectorCatalogEntry = {
	id: string;
	name: string;
	kind: ConnectorCatalogKind;
	category: ConnectorCategory;
	host: string | null;
	endpoint: string | null;
	mcp_transport: McpTransport | null;
	auth_scheme: ConnectorAuthScheme;
	header_name: string | null;
	header_prefix: string | null;
	query_param: string | null;
	env_name: string | null;
	static_headers: Record<string, string>;
	secret_headers: ConnectorSecretHeader[];
	user_fields: ConnectorUserField[];
	oauth_requires_client: boolean;
};

export type ConnectorCatalogResponse = {
	catalog_id: string;
	version: string;
	connectors: ConnectorCatalogEntry[];
};

type InternalPreset = Omit<ConnectorCatalogEntry, "oauth_requires_client"> & {
	integration_kind: TokenVaultIntegrationKind;
	host_template?: string;
	oauth_authorize_url?: string;
	oauth_token_url?: string;
	oauth_scopes?: string;
	oauth_config?: ConnectorOAuthConfig;
	oauth_requires_client?: boolean;
};

/** Slack MCP scopes from https://mcp.slack.com/.well-known/oauth-authorization-server (`scope=` on v2_user/authorize). */
const SLACK_MCP_USER_SCOPES = [
	"canvases:read",
	"canvases:write",
	"channels:history",
	"channels:read",
	"channels:write",
	"chat:write",
	"emoji:read",
	"files:read",
	"files:write",
	"groups:history",
	"groups:read",
	"groups:write",
	"im:history",
	"im:read",
	"im:write",
	"lists:read",
	"lists:write",
	"mpim:history",
	"mpim:read",
	"mpim:write",
	"pins:read",
	"pins:write",
	"reactions:read",
	"reactions:write",
	"search:read.files",
	"search:read.im",
	"search:read.mpim",
	"search:read.private",
	"search:read.public",
	"search:read.users",
	"todos:read",
	"todos:write",
	"users:read",
	"users:read.email",
].join(",");

let catalogVersion = CONNECTOR_CATALOG_VERSION;
const presetOverrides = new Map<string, Partial<InternalPreset>>();

export function getConnectorCatalogVersion() {
	return catalogVersion;
}

/** Tests bump the advertised version without mutating stored snapshots. */
export function setConnectorCatalogVersionForTests(next: string | null) {
	catalogVersion = next ?? CONNECTOR_CATALOG_VERSION;
}

/** Tests patch a preset so an attached snapshot can be shown to stay put. */
export function overrideConnectorPresetForTests(id: string, patch: Partial<InternalPreset> | null) {
	if (!patch) {
		presetOverrides.delete(id);
		return;
	}
	presetOverrides.set(id, patch);
}

function bearer(envName: string): Pick<InternalPreset, "auth_scheme" | "header_name" | "header_prefix" | "env_name"> {
	return {
		auth_scheme: "bearer",
		header_name: "Authorization",
		header_prefix: "Bearer ",
		env_name: envName,
	};
}

const PRESETS: InternalPreset[] = [
	{
		id: "github",
		name: "GitHub",
		kind: "api",
		category: "Developer tools",
		host: "api.github.com",
		endpoint: null,
		mcp_transport: null,
		...bearer("GITHUB_TOKEN"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "api_key",
	},
	{
		id: "linear",
		name: "Linear",
		kind: "api",
		category: "Developer tools",
		host: "api.linear.app",
		endpoint: null,
		mcp_transport: null,
		auth_scheme: "header",
		header_name: "Authorization",
		header_prefix: "",
		query_param: null,
		env_name: "LINEAR_API_KEY",
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "api_key",
	},
	{
		id: "firecrawl",
		name: "Firecrawl",
		kind: "api",
		category: "AI",
		host: "api.firecrawl.dev",
		endpoint: null,
		mcp_transport: null,
		...bearer("FIRECRAWL_API_KEY"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "api_key",
	},
	{
		id: "stripe",
		name: "Stripe",
		kind: "api",
		category: "Payments",
		host: "api.stripe.com",
		endpoint: null,
		mcp_transport: null,
		...bearer("STRIPE_API_KEY"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "api_key",
	},
	{
		id: "openai",
		name: "OpenAI",
		kind: "api",
		category: "AI",
		host: "api.openai.com",
		endpoint: null,
		mcp_transport: null,
		...bearer("OPENAI_API_KEY"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "api_key",
	},
	{
		id: "anthropic",
		name: "Anthropic",
		kind: "api",
		category: "AI",
		host: "api.anthropic.com",
		endpoint: null,
		mcp_transport: null,
		auth_scheme: "header",
		header_name: "x-api-key",
		header_prefix: "",
		query_param: null,
		env_name: "ANTHROPIC_API_KEY",
		static_headers: { "anthropic-version": "2023-06-01" },
		secret_headers: [],
		user_fields: [],
		integration_kind: "api_key",
	},
	{
		id: "cloudflare",
		name: "Cloudflare",
		kind: "api",
		category: "Developer tools",
		host: "api.cloudflare.com",
		endpoint: null,
		mcp_transport: null,
		...bearer("CLOUDFLARE_API_TOKEN"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "api_key",
	},
	{
		id: "slack",
		name: "Slack",
		kind: "api",
		category: "Communication",
		host: "slack.com",
		endpoint: null,
		mcp_transport: null,
		...bearer("SLACK_BOT_TOKEN"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "api_key",
	},
	{
		id: "notion",
		name: "Notion",
		kind: "api",
		category: "Communication",
		host: "api.notion.com",
		endpoint: null,
		mcp_transport: null,
		...bearer("NOTION_TOKEN"),
		query_param: null,
		static_headers: { "Notion-Version": "2022-06-28" },
		secret_headers: [],
		user_fields: [],
		integration_kind: "api_key",
	},
	{
		id: "sentry",
		name: "Sentry",
		kind: "api",
		category: "Observability",
		host: "sentry.io",
		endpoint: null,
		mcp_transport: null,
		...bearer("SENTRY_AUTH_TOKEN"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "api_key",
	},
	{
		id: "supabase",
		name: "Supabase",
		kind: "api",
		category: "Database",
		host: "{project_ref}.supabase.co",
		host_template: "{project_ref}.supabase.co",
		endpoint: null,
		mcp_transport: null,
		auth_scheme: "bearer",
		header_name: "Authorization",
		header_prefix: "Bearer ",
		query_param: null,
		env_name: "SUPABASE_KEY",
		static_headers: {},
		secret_headers: [{ name: "apikey", prefix: "" }],
		user_fields: [
			{ id: "project_ref", label: "Project ref", required: true, placeholder: "abcdefghijklmnop" },
		],
		integration_kind: "api_key",
	},
	{
		id: "github-mcp",
		name: "GitHub",
		kind: "mcp",
		category: "Developer tools",
		host: "api.githubcopilot.com",
		endpoint: "https://api.githubcopilot.com/mcp/",
		mcp_transport: "streamable-http",
		...bearer("GITHUB_TOKEN"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "mcp",
	},
	{
		id: "linear-mcp",
		name: "Linear",
		kind: "mcp",
		category: "Developer tools",
		host: "mcp.linear.app",
		endpoint: "https://mcp.linear.app/mcp",
		mcp_transport: "streamable-http",
		...bearer("LINEAR_API_KEY"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "mcp",
	},
	{
		id: "firecrawl-mcp",
		name: "Firecrawl",
		kind: "mcp",
		category: "AI",
		host: "mcp.firecrawl.dev",
		endpoint: "https://mcp.firecrawl.dev/v2/mcp",
		mcp_transport: "streamable-http",
		...bearer("FIRECRAWL_API_KEY"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "mcp",
	},
	{
		id: "stripe-mcp",
		name: "Stripe",
		kind: "mcp",
		category: "Payments",
		host: "mcp.stripe.com",
		endpoint: "https://mcp.stripe.com",
		mcp_transport: "streamable-http",
		...bearer("STRIPE_AGENT_API_KEY"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "mcp",
	},
	{
		id: "cloudflare-mcp",
		name: "Cloudflare",
		kind: "mcp",
		category: "Developer tools",
		host: "mcp.cloudflare.com",
		endpoint: "https://mcp.cloudflare.com/mcp",
		mcp_transport: "streamable-http",
		...bearer("CLOUDFLARE_API_TOKEN"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "mcp",
	},
	{
		id: "sentry-mcp",
		name: "Sentry",
		kind: "mcp",
		category: "Observability",
		host: "mcp.sentry.dev",
		endpoint: "https://mcp.sentry.dev/mcp",
		mcp_transport: "streamable-http",
		auth_scheme: "header",
		header_name: "Authorization",
		header_prefix: "Sentry-Bearer ",
		query_param: null,
		env_name: "SENTRY_AUTH_TOKEN",
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "mcp",
	},
	{
		id: "supabase-mcp",
		name: "Supabase",
		kind: "mcp",
		category: "Database",
		host: "mcp.supabase.com",
		endpoint: "https://mcp.supabase.com/mcp",
		mcp_transport: "streamable-http",
		...bearer("SUPABASE_ACCESS_TOKEN"),
		query_param: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "mcp",
	},
	{
		id: "openai-docs-mcp",
		name: "OpenAI Docs",
		kind: "mcp",
		category: "AI",
		host: "developers.openai.com",
		endpoint: "https://developers.openai.com/mcp",
		mcp_transport: "streamable-http",
		auth_scheme: "none",
		header_name: null,
		header_prefix: null,
		query_param: null,
		env_name: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "mcp",
	},
	{
		id: "slack-mcp",
		name: "Slack MCP",
		kind: "mcp",
		category: "Communication",
		host: "mcp.slack.com",
		endpoint: "https://mcp.slack.com/mcp",
		mcp_transport: "streamable-http",
		auth_scheme: "oauth",
		header_name: "Authorization",
		header_prefix: "Bearer ",
		query_param: null,
		env_name: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "mcp",
		oauth_authorize_url: "https://slack.com/oauth/v2_user/authorize",
		oauth_token_url: "https://slack.com/api/oauth.v2.user.access",
		oauth_scopes: SLACK_MCP_USER_SCOPES,
		oauth_config: {
			token_auth: "client_secret_post",
		},
		oauth_requires_client: true,
	},
	{
		id: "notion-mcp",
		name: "Notion MCP",
		kind: "mcp",
		category: "Communication",
		host: "mcp.notion.com",
		endpoint: "https://mcp.notion.com/mcp",
		mcp_transport: "streamable-http",
		auth_scheme: "oauth",
		header_name: "Authorization",
		header_prefix: "Bearer ",
		query_param: null,
		env_name: null,
		static_headers: {},
		secret_headers: [],
		user_fields: [],
		integration_kind: "mcp",
		oauth_authorize_url: "https://mcp.notion.com/authorize",
		oauth_token_url: "https://mcp.notion.com/token",
		oauth_scopes: "default",
		oauth_config: {
			resource: "https://mcp.notion.com",
			dcr: true,
			token_auth: "none",
			registration_endpoint: "https://mcp.notion.com/register",
		},
		oauth_requires_client: false,
	},
];

function withOverrides(preset: InternalPreset): InternalPreset {
	const patch = presetOverrides.get(preset.id);
	return patch ? { ...preset, ...patch } : preset;
}

function presetRequiresOAuthClient(preset: InternalPreset): boolean {
	if (preset.auth_scheme !== "oauth") return false;
	if (preset.oauth_requires_client === false) return false;
	if (preset.oauth_requires_client === true) return true;
	return preset.oauth_config?.dcr !== true;
}

function publicEntry(preset: InternalPreset): ConnectorCatalogEntry {
	const resolved = withOverrides(preset);
	const {
		integration_kind: _kind,
		host_template: _template,
		oauth_authorize_url: _authorize,
		oauth_token_url: _token,
		oauth_scopes: _scopes,
		oauth_config: _config,
		oauth_requires_client: _requires,
		...entry
	} = resolved;
	return {
		...entry,
		oauth_requires_client: presetRequiresOAuthClient(resolved),
	};
}

export function listConnectorPresets(): InternalPreset[] {
	return PRESETS.map(withOverrides);
}

export function getConnectorPreset(id: string): InternalPreset | null {
	const preset = PRESETS.find(item => item.id === id);
	return preset ? withOverrides(preset) : null;
}

export function getConnectorCatalog(): ConnectorCatalogResponse {
	return {
		catalog_id: CONNECTOR_CATALOG_ID,
		version: catalogVersion,
		connectors: PRESETS.map(publicEntry),
	};
}

export type ResolvedConnectorAttach = {
	name: string;
	kind: TokenVaultIntegrationKind;
	host: string;
	header_name: string | null;
	header_prefix: string | null;
	query_param: string | null;
	env_name: string | null;
	path_prefix: string | null;
	mcp_url: string | null;
	mcp_transport: McpTransport | null;
	static_headers: Record<string, string>;
	secret_headers: ConnectorSecretHeader[];
	catalog_id: string | null;
	catalog_version: string | null;
	oauth_authorize_url: string | null;
	oauth_token_url: string | null;
	oauth_scopes: string;
	oauth_client_id: string | null;
	oauth_config: ConnectorOAuthConfig | null;
	secret: string;
	clientSecret: string;
	authNone: boolean;
};

function clean(value: unknown, max: number) {
	if (typeof value !== "string") return null;
	const text = value.trim();
	if (!text || text.length > max || /[\u0000-\u001f]/.test(text)) return null;
	return text;
}

function hostOf(value: string) {
	return value.trim().toLowerCase().replace(/:\d+$/, "");
}

function asKind(value: unknown): TokenVaultIntegrationKind | null {
	if (value === "api_key" || value === "header" || value === "oauth" || value === "mcp") return value;
	return null;
}

function asTransport(value: unknown): McpTransport | null {
	if (value === "streamable-http" || value === "sse") return value;
	return null;
}

function asStringRecord(value: unknown): Record<string, string> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const out: Record<string, string> = {};
	for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
		if (typeof item === "string") out[key] = item;
	}
	return out;
}

export function asHeaderMap(value: unknown): Record<string, string> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const out: Record<string, string> = {};
	for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
		const name = clean(key, 80);
		const header = typeof item === "string" ? item.slice(0, 200) : "";
		if (!name || !header || /[\u0000-\u001f]/.test(header)) continue;
		if (Object.keys(out).length >= 16) break;
		out[name] = header;
	}
	return out;
}

export function asSecretHeaders(value: unknown): ConnectorSecretHeader[] {
	if (!Array.isArray(value)) return [];
	const out: ConnectorSecretHeader[] = [];
	for (const item of value) {
		if (!item || typeof item !== "object" || Array.isArray(item)) continue;
		const record = item as Record<string, unknown>;
		const name = clean(record.name, 80);
		if (!name) continue;
		const prefix = typeof record.prefix === "string" ? record.prefix.slice(0, 40) : "";
		out.push({ name, prefix });
		if (out.length >= 8) break;
	}
	return out;
}

function applyHostTemplate(template: string, fields: Record<string, string>) {
	return template.replace(/\{([a-z0-9_]+)\}/gi, (_, key: string) => fields[key] ?? "");
}

function overrideInvalid(message = "This override is not valid for the selected preset.") {
	return new ValidationError(message, "ACCESS_CATALOG_OVERRIDE_INVALID");
}

function provided(body: Record<string, unknown>, key: string) {
	return Object.prototype.hasOwnProperty.call(body, key);
}

/**
 * Resolve a catalog preset (or a custom body) into the row that will be stored.
 * Catalog snapshots copy values at attach time; later catalog edits never
 * rewrite an existing connector.
 */
export async function resolveConnectorAttach(body: Record<string, unknown>): Promise<ResolvedConnectorAttach> {
	const catalogId = clean(body.catalog_id, 80);
	if (provided(body, "catalog_version")) {
		const requested = clean(body.catalog_version, 40);
		if (requested && requested !== catalogVersion) {
			throw overrideInvalid("catalog_version cannot be overridden.");
		}
	}

	const preset = catalogId ? getConnectorPreset(catalogId) : null;
	if (catalogId && !preset) {
		throw new ValidationError("Unknown connector preset.", "ACCESS_CATALOG_UNKNOWN");
	}

	const kind = asKind(body.kind);
	const name = clean(body.name, 80);
	const hostInput = clean(body.host, 253);
	const mcpUrlInput = clean(body.mcp_url, 500);
	const transportInput = asTransport(body.mcp_transport);
	const headerNameInput = provided(body, "header_name") ? clean(body.header_name, 80) : undefined;
	const headerPrefixInput = provided(body, "header_prefix")
		? (typeof body.header_prefix === "string" ? body.header_prefix.slice(0, 40) : null)
		: undefined;
	const queryInput = provided(body, "query_param") ? clean(body.query_param, 80) : undefined;
	const envInput = provided(body, "env_name") ? clean(body.env_name, 80) : undefined;
	const pathPrefix = clean(body.path_prefix, 200);
	const staticInput = provided(body, "static_headers") ? asHeaderMap(body.static_headers) : undefined;
	const secretHeaderInput = provided(body, "secret_headers") ? asSecretHeaders(body.secret_headers) : undefined;
	const userFields = asStringRecord(body.user_fields);

	let resolvedName = name;
	let resolvedKind: TokenVaultIntegrationKind | null = kind;
	let host = hostInput;
	let mcpUrl = mcpUrlInput;
	let mcpTransport = transportInput;
	let headerName = headerNameInput === undefined ? null : headerNameInput;
	let headerPrefix = headerPrefixInput === undefined ? null : headerPrefixInput;
	let queryParam = queryInput === undefined ? null : queryInput;
	let envName = envInput === undefined ? null : envInput;
	let staticHeaders: Record<string, string> = staticInput ?? {};
	let secretHeaders: ConnectorSecretHeader[] = secretHeaderInput ?? [];
	let catalogVersionStamp: string | null = null;
	let authScheme: ConnectorAuthScheme | null = null;

	if (preset) {
		catalogVersionStamp = catalogVersion;
		resolvedName = resolvedName ?? preset.name;
		authScheme = preset.auth_scheme;

		if (preset.kind === "api") {
			if (kind === "mcp" || kind === "oauth") throw overrideInvalid();
			resolvedKind = kind === "header" || kind === "api_key" ? kind : preset.integration_kind;
			const fields = { ...userFields };
			for (const field of preset.user_fields) {
				const raw = clean(fields[field.id], 80);
				if (field.required && !raw) {
					throw new ValidationError(`${field.label} is required.`, "ACCESS_CATALOG_FIELD_REQUIRED");
				}
				if (field.id === "project_ref") {
					if (!raw || !/^[a-z0-9]{1,40}$/i.test(raw)) {
						throw new ValidationError("Project ref is not valid.", "ACCESS_CATALOG_FIELD_INVALID");
					}
					fields[field.id] = raw.toLowerCase();
				} else if (raw) {
					fields[field.id] = raw;
				}
			}
			const presetHost = preset.host_template
				? applyHostTemplate(preset.host_template, fields)
				: preset.host;
			if (preset.host_template && (!presetHost || presetHost.includes("{") || presetHost.includes("/"))) {
				throw new ValidationError("Project ref is not valid.", "ACCESS_CATALOG_FIELD_INVALID");
			}
			host = host ?? presetHost;
			if (headerNameInput === undefined) headerName = preset.header_name;
			if (headerPrefixInput === undefined) headerPrefix = preset.header_prefix;
			if (queryInput === undefined) queryParam = preset.query_param;
			if (envInput === undefined) envName = preset.env_name;
			if (staticInput === undefined) staticHeaders = { ...preset.static_headers };
			if (secretHeaderInput === undefined) secretHeaders = [...preset.secret_headers];
			mcpUrl = null;
			mcpTransport = null;
		} else {
			if (kind && kind !== "mcp") throw overrideInvalid();
			resolvedKind = "mcp";
			mcpUrl = mcpUrl ?? preset.endpoint;
			mcpTransport = mcpTransport ?? preset.mcp_transport ?? "streamable-http";
			if (headerNameInput === undefined) headerName = preset.header_name;
			if (headerPrefixInput === undefined) headerPrefix = preset.header_prefix;
			if (queryInput === undefined) queryParam = preset.query_param;
			if (envInput === undefined) envName = preset.env_name;
			if (staticInput === undefined) staticHeaders = { ...preset.static_headers };
			if (secretHeaderInput === undefined) secretHeaders = [...preset.secret_headers];
			host = host ?? preset.host;
		}
	} else if (headerPrefixInput === undefined && typeof body.header_prefix === "string") {
		headerPrefix = body.header_prefix.slice(0, 40);
	}

	if (!resolvedName || !resolvedKind) {
		throw new ValidationError("Name, host, and kind are required.", "ACCESS_INTEGRATION_INVALID");
	}

	const authorizeUrl = clean(body.oauth_authorize_url, 500);
	const tokenUrl = clean(body.oauth_token_url, 500);
	const oauthScopes = typeof body.oauth_scopes === "string" ? body.oauth_scopes.slice(0, 2000) : "";
	const oauthClientId = clean(body.oauth_client_id, 200);
	const secret = typeof body.secret === "string" ? body.secret : "";
	const clientSecret = typeof body.oauth_client_secret === "string" ? body.oauth_client_secret : "";
	const oauthPreset = preset?.auth_scheme === "oauth";

	if (resolvedKind === "mcp") {
		if (oauthPreset && preset) {
			if (provided(body, "oauth_authorize_url") || provided(body, "oauth_token_url") || provided(body, "oauth_scopes")) {
				throw overrideInvalid();
			}
			if (!preset.endpoint) {
				throw new ValidationError("An MCP URL is required.", "ACCESS_MCP_URL_INVALID");
			}
			const presetUrl = await assertSafeMcpUrl(preset.endpoint, "mcp_url");
			let url = presetUrl;
			if (provided(body, "mcp_url")) {
				if (!mcpUrl) {
					throw new ValidationError("An MCP URL is required.", "ACCESS_MCP_URL_INVALID");
				}
				url = await assertSafeMcpUrl(mcpUrl, "mcp_url");
				if (url.origin !== presetUrl.origin) {
					throw overrideInvalid();
				}
			}
			const urlHost = hostOf(url.hostname);
			if (host && hostOf(host) !== urlHost) {
				throw overrideInvalid("Host must match the MCP URL host.");
			}
			if (!preset.oauth_authorize_url || !preset.oauth_token_url) {
				throw new ValidationError("OAuth authorize and token URLs are required.", "ACCESS_INTEGRATION_INVALID");
			}
			const requiresClient = presetRequiresOAuthClient(preset);
			if (requiresClient) {
				if (!oauthClientId || clientSecret.length < 1) {
					throw new ValidationError("An OAuth client id and secret are required.", "ACCESS_INTEGRATION_INVALID");
				}
			} else if (clientSecret.length > 0) {
				throw new ValidationError("This connector does not accept a client secret.", "ACCESS_AUTH_CONFLICT");
			}
			if (secret.length > 0) {
				throw new ValidationError("This connector does not accept a secret.", "ACCESS_AUTH_CONFLICT");
			}
			return {
				name: resolvedName,
				kind: "mcp",
				host: urlHost,
				header_name: headerName ?? "Authorization",
				header_prefix: headerPrefix ?? "Bearer ",
				query_param: null,
				env_name: null,
				path_prefix: pathPrefix,
				mcp_url: url.toString(),
				mcp_transport: mcpTransport ?? "streamable-http",
				static_headers: staticHeaders,
				secret_headers: secretHeaders,
				catalog_id: catalogId,
				catalog_version: catalogVersionStamp,
				oauth_authorize_url: preset.oauth_authorize_url,
				oauth_token_url: preset.oauth_token_url,
				oauth_scopes: (preset.oauth_scopes ?? "").slice(0, 2000),
				oauth_client_id: requiresClient ? oauthClientId : null,
				oauth_config: preset.oauth_config ?? {},
				secret: "",
				clientSecret: requiresClient ? clientSecret : "",
				authNone: false,
			};
		}
		if (authorizeUrl || tokenUrl || clientSecret || oauthClientId) {
			throw new ValidationError("OAuth fields cannot be used with an MCP connector.", "ACCESS_AUTH_CONFLICT");
		}
		if (!mcpUrl) {
			throw new ValidationError("An MCP URL is required.", "ACCESS_MCP_URL_INVALID");
		}
		const url = await assertSafeMcpUrl(mcpUrl, "mcp_url");
		const urlHost = hostOf(url.hostname);
		if (host && hostOf(host) !== urlHost) {
			throw overrideInvalid("Host must match the MCP URL host.");
		}
		host = urlHost;
		mcpTransport = mcpTransport ?? "streamable-http";
		const hasHeader = Boolean(headerName);
		const hasQuery = Boolean(queryParam);
		if (hasHeader && hasQuery) {
			throw new ValidationError(
				"MCP auth must be exactly one of Bearer, custom header, query parameter, or none.",
				"ACCESS_AUTH_CONFLICT",
			);
		}
		const authNone = authScheme === "none" || (!hasHeader && !hasQuery);
		if (authNone) {
			if (secret.length > 0 || hasHeader || hasQuery) {
				throw new ValidationError("This connector does not accept a secret.", "ACCESS_AUTH_CONFLICT");
			}
		} else if (secret.length < 1) {
			throw new ValidationError("A secret is required.", "ACCESS_INTEGRATION_INVALID");
		}
		return {
			name: resolvedName,
			kind: "mcp",
			host,
			header_name: authNone ? null : headerName,
			header_prefix: authNone ? null : headerPrefix,
			query_param: authNone ? null : queryParam,
			env_name: envName,
			path_prefix: pathPrefix,
			mcp_url: url.toString(),
			mcp_transport: mcpTransport,
			static_headers: staticHeaders,
			secret_headers: secretHeaders,
			catalog_id: catalogId,
			catalog_version: catalogVersionStamp,
			oauth_authorize_url: null,
			oauth_token_url: null,
			oauth_scopes: "",
			oauth_client_id: null,
			oauth_config: null,
			secret: authNone ? "" : secret,
			clientSecret: "",
			authNone,
		};
	}

	if (!host) {
		throw new ValidationError("Name, host, and kind are required.", "ACCESS_INTEGRATION_INVALID");
	}
	if (mcpUrlInput || transportInput) {
		throw new ValidationError("MCP fields cannot be used with an API connector.", "ACCESS_AUTH_CONFLICT");
	}
	if (resolvedKind !== "oauth" && secret.length < 1) {
		throw new ValidationError("A secret is required.", "ACCESS_INTEGRATION_INVALID");
	}
	if (resolvedKind === "oauth" && clientSecret.length < 1) {
		throw new ValidationError("An OAuth client secret is required.", "ACCESS_INTEGRATION_INVALID");
	}
	if (resolvedKind === "oauth" && (!authorizeUrl || !tokenUrl)) {
		throw new ValidationError("OAuth authorize and token URLs are required.", "ACCESS_INTEGRATION_INVALID");
	}

	return {
		name: resolvedName,
		kind: resolvedKind,
		host: hostOf(host),
		header_name: headerName,
		header_prefix: headerPrefix,
		query_param: queryParam,
		env_name: envName,
		path_prefix: pathPrefix,
		mcp_url: null,
		mcp_transport: null,
		static_headers: staticHeaders,
		secret_headers: secretHeaders,
		catalog_id: catalogId,
		catalog_version: catalogVersionStamp,
		oauth_authorize_url: authorizeUrl,
		oauth_token_url: tokenUrl,
		oauth_scopes: oauthScopes,
		oauth_client_id: oauthClientId,
		oauth_config: null,
		secret,
		clientSecret,
		authNone: false,
	};
}
