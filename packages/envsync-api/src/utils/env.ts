import { z, type ZodObject, type ZodRawShape } from "zod";

import { minikmsTlsIssues } from "@/libs/kms/tls-policy";
import { mcpDcrEnabledFromEnv, redirectAllowlistConfigIssue } from "@/services/mcp/dcr-policy";
import { collectEnvSchemaExtensions } from "@/modules/load-modules";

import { loadRootEnv } from "./load-root-env";

loadRootEnv();

export const BaseEnvSchema = z.object({
	NODE_ENV: z.enum(["development", "production"]).default("development"),
	PORT: z.string(),
	DB_LOGGING: z.string().default("false"),
	DB_AUTO_MIGRATE: z.string().default("false"),
	DATABASE_SSL: z.string().default("false"),
	// Database configuration
	DATABASE_HOST: z.string(),
	DATABASE_PORT: z.string(),
	DATABASE_USER: z.string(),
	DATABASE_PASSWORD: z.string(),
	DATABASE_NAME: z.string(),
	// S3 configuration
	S3_BUCKET: z.string(),
	S3_REGION: z.string(),
	S3_ACCESS_KEY: z.string(),
	S3_SECRET_KEY: z.string(),
	S3_BUCKET_URL: z.string(),
	S3_ENDPOINT: z.string(),
	// Redis configuration
	CACHE_ENV: z.string().optional(),
	REDIS_URL: z.string().optional(),
	// SMTP configuration
	SMTP_HOST: z.string(),
	SMTP_PORT: z.string().default("587"),
	SMTP_SECURE: z.string().default("false"),
	SMTP_USER: z.string().optional(),
	SMTP_PASS: z.string().optional(),
	SMTP_FROM: z.string(),
	// Atrium directory. Issuer is the site root, with no /realms path.
	ATRIUM_INTERNAL_URL: z.string(),
	ATRIUM_PUBLIC_URL: z.string(),
	ATRIUM_ISSUER: z.string(),
	ATRIUM_MANAGEMENT_CLIENT_ID: z.string(),
	ATRIUM_MANAGEMENT_CLIENT_SECRET: z.string(),
	ATRIUM_WEB_CLIENT_ID: z.string(),
	ATRIUM_WEB_CLIENT_SECRET: z.string(),
	ATRIUM_CLI_CLIENT_ID: z.string(),
	ATRIUM_API_CLIENT_ID: z.string(),
	ATRIUM_API_CLIENT_SECRET: z.string(),
	ATRIUM_E2E_CLIENT_ID: z.string().optional(),
	ATRIUM_E2E_CLIENT_SECRET: z.string().optional(),
	// Registrar that may only create agent DCR clients. Not a user or admin client.
	ATRIUM_AGENT_DCR_CLIENT_ID: z.string().default("envsync-agent-dcr"),
	ATRIUM_AGENT_DCR_CLIENT_SECRET: z.string().default("dev-agent-dcr-secret"),
	// Shared with Atrium security.hosted_oauth_ui.api_secret. Empty keeps the
	// hosted MCP OAuth proxy off, which is the self-hosted default.
	ATRIUM_HOSTED_OAUTH_API_SECRET: z.string().optional().default(""),
	ATRIUM_WEB_REDIRECT_URI: z.string(),
	ATRIUM_WEB_CALLBACK_URL: z.string(),
	ATRIUM_API_REDIRECT_URI: z.string(),
	// Landing page configuration
	LANDING_PAGE_URL: z.string(),
	DASHBOARD_URL: z.string(),
	API_URL: z.string().optional(),
	// Public origin for MCP OAuth discovery. Defaults to API_URL.
	// Set this when MCP is published on its own host. Resource paths are separate.
	MCP_PUBLIC_BASE_URL: z.string().optional(),
	// "/" is the origin root. The default is the current API mount.
	MCP_RESOURCE_PATH: z.string().optional(),
	MCP_TOKEN_VAULT_RESOURCE_PATH: z.string().optional(),
	// Process gate for Token Vault. Unset, blank, and any value other than on/true/1 stay off.
	// tokenVaultProcessEnabled reads process.env at call time so tests can toggle it.
	TOKEN_VAULT: z.string().optional(),
	// Caller-supplied token_vault_exec on the API host. Unset stays off even when TOKEN_VAULT is on.
	// Same on/true/1 values. tokenVaultExecEnabled reads process.env at call time.
	TOKEN_VAULT_EXEC: z.string().optional(),
	// Session lockout. Same on/true/1 values. Unset stays off.
	TOKEN_VAULT_REQUIRE_SCOPE: z.string().optional(),
	// Alias of the product API origin + /api/v1/manage (same process; not a second host).
	MANAGEMENT_API_URL: z.string().default("http://localhost:4000/api/v1/manage"),
	// Keep /api/mcp and /api/token_vault/mcp on the API process. Set false or 0 to remove them.
	// The MCP root host (entrypoint.mcp.ts) does not use this flag.
	MCP_API_ALIASES: z.string().default("true"),
	// Listen port for the MCP process. Unset uses PORT.
	MCP_PORT: z.string().optional(),
	// JWT claim that carries the one Atrium org bound to an MCP access token.
	// The claim value is the Atrium org id. atrium_org_link maps it to the EnvSync tenant.
	MCP_ATRIUM_ORG_CLAIM: z.string().default("org_id"),
	// Milliseconds to remember a failed Atrium JWKS fetch before trying again.
	MCP_JWKS_FAILURE_BACKOFF_MS: z.string().default("5000"),
	// Comma-separated browser origins added to the loopback and MCP Inspector defaults.
	// Empty keeps those defaults. The MCP host and the API aliases read this value.
	MCP_ALLOWED_ORIGINS: z.string().optional(),
	// Open registration. Unset defaults on, matching Atrium registration.dcr_enabled.
	// A present value is on only for the exact string "true".
	// Discovery includes registration_endpoint only while it is on.
	MCP_DCR_ENABLED: z
		.string()
		.optional()
		.transform(value => mcpDcrEnabledFromEnv(value)),
	// Comma-separated exact https callbacks. Loopback http(s) does not need an entry.
	MCP_DCR_REDIRECT_ALLOWLIST: z.string().default(""),
	// Registration attempts allowed per address in one window. Default 10.
	MCP_DCR_RATE_LIMIT_MAX: z.string().default("10"),
	// Window length in milliseconds. Default 60000.
	MCP_DCR_RATE_LIMIT_WINDOW_MS: z.string().default("60000"),
	// Required. Docker/deploy/.env.example must set oss or enterprise — no silent default.
	ENVSYNC_EDITION: z.enum(["oss", "enterprise"]),
	// Optional: when unset, EditionPolicyService maps OSS→selfhosted, enterprise→hosted.
	// Self-host enterprise installs MUST set selfhosted (see CONTRIBUTING footguns).
	ENVSYNC_DEPLOYMENT_MODE: z.enum(["hosted", "selfhosted"]).optional(),
	// Phase 7: max_orgs comes from entitlement claims. ENVSYNC_MAX_ORGS is ignored unless
	// ENVSYNC_MAX_ORGS_SUPPORT_OVERRIDE=true (stranded multi-org support installs only).
	ENVSYNC_MAX_ORGS: z.string().optional(),
	ENVSYNC_MAX_ORGS_SUPPORT_OVERRIDE: z.string().optional(),
	// Operator setup token for self-host org create (Phase 1b). Not an end-user session.
	ENVSYNC_SETUP_TOKEN: z.string().optional(),
	// Hosted platform/billing token for org feature grants (and later break-glass).
	ENVSYNC_PLATFORM_ADMIN_TOKEN: z.string().optional(),
	// Install-level plan for OSS self-host (developer | plus). Hosted uses org_feature_grant.plan.
	ENVSYNC_PLAN: z.enum(["developer", "plus", "enterprise"]).optional(),
	// Hosted orgs with no grant row: grandfather enterprise until backfill, then set developer.
	ENVSYNC_HOSTED_DEFAULT_PLAN: z.enum(["developer", "plus", "enterprise"]).optional(),
	ENVSYNC_OBSERVABILITY_ENABLED: z.string().default("true"),
	ENVSYNC_MANAGEMENT_ENABLED: z.string().optional(),
	ENVSYNC_SINGLE_ORG_MODE: z.string().default("false"),
	// Legacy env. CLI device approval is the org setting `cli_devices_require_approval`.
	ENFORCE_BETA_DEVICE: z
		.string()
		.optional()
		.transform(value => value === "true"),
	ENVSYNC_LANDING_ENABLED: z.string().optional(),
	ENVSYNC_LICENSE_ENFORCEMENT: z.string().default("false"),
	ENVSYNC_LICENSE_MODE: z.enum(["none", "lease", "certificate", "entitlement"]).default("certificate"),
	ENVSYNC_LICENSE_BUNDLE_PATH: z.string().optional(),
	ENVSYNC_LICENSE_CERT_PATH: z.string().optional(),
	ENVSYNC_LICENSE_KEY_PATH: z.string().optional(),
	ENVSYNC_LICENSE_ROOT_CA_CERT_PATH: z.string().optional(),
	ENVSYNC_LICENSE_ROOT_CA_CERT_PEM: z.string().optional(),
	ENVSYNC_LICENSE_SERVER_URL: z.string().optional(),
	ENVSYNC_LICENSE_KEY: z.string().optional(),
	ENVSYNC_INSTALL_FINGERPRINT: z.string().optional(),
	ENVSYNC_LICENSE_LEASE_TTL_SECONDS: z.string().default("300"),
	// Entitlement JWTs are verified with trusted public keys selected by kid.
	// Generate the signing key offline and configure only the public key.
	ENVSYNC_ENTITLEMENT_JWT: z.string().optional(),
	ENVSYNC_ENTITLEMENT_JWT_PATH: z.string().optional(),
	ENVSYNC_ENTITLEMENT_GRACE_SECONDS: z.string().optional(),
	ENVSYNC_LICENSE_PUBLIC_KEY_KID: z.string().optional(),
	ENVSYNC_LICENSE_PUBLIC_KEY_PEM: z.string().optional(),
	ENVSYNC_LICENSE_PUBLIC_KEY_PATH: z.string().optional(),
	// JSON object mapping kid to an Ed25519 SPKI public key PEM.
	ENVSYNC_LICENSE_TRUSTED_KEYS: z.string().optional(),
	ENVSYNC_STACK_NAME: z.string().optional(),
	ENVSYNC_RELEASE_VERSION: z.string().optional(),
	// OpenFGA configuration
	OPENFGA_API_URL: z.string().default("http://localhost:8090"),
	OPENFGA_STORE_ID: z.string().optional(),
	OPENFGA_MODEL_ID: z.string().optional(),
	// miniKMS configuration
	MINIKMS_GRPC_ADDR: z.string().default("localhost:50051"),
	// No default. Plaintext is refused unless development sets MINIKMS_TLS_INSECURE=true.
	MINIKMS_TLS_ENABLED: z.string().optional(),
	MINIKMS_TLS_INSECURE: z.string().optional(),
	MINIKMS_TLS_CA_CERT: z.string().optional(),
	MINIKMS_TLS_CA_CERT_FILE: z.string().optional(),
	MINIKMS_TLS_CLIENT_CERT: z.string().optional(),
	MINIKMS_TLS_CLIENT_CERT_FILE: z.string().optional(),
	MINIKMS_TLS_CLIENT_KEY: z.string().optional(),
	MINIKMS_TLS_CLIENT_KEY_FILE: z.string().optional(),
	// Sidecar DPoP floor copied onto the API so Flagsmith key open can
	// fall back to bootstrap Decrypt when the machine-session RPC is missing.
	MINIKMS_DPOP_MODE: z.enum(["off", "monitor", "enforce"]).catch("off").default("off"),
	// Self-hosted Flagsmith. The server key is sealed in miniKMS and referenced
	// here as an envelope (`enc:v1:<orgId>:<scopeId>:<keyVersionId>:<ciphertext>`),
	// never as the key itself.
	FLAGSMITH_API_URL: z.string().default("http://flagsmith:8000"),
	FLAGSMITH_ADMIN_URL: z.string().default(""),
	FLAGSMITH_SERVER_KEY_REF: z.string().default(""),
	// Master API key used by SuperAdmin to write organisation identities.
	// Never log this value. Customer requests do not read it.
	FLAGSMITH_ADMIN_API_KEY: z.string().optional(),
	// Fail safe: flags resolve to their defaults well inside two seconds.
	FLAGSMITH_TIMEOUT_MS: z.coerce.number().int().min(100).max(2000).default(1500),
	// OpenTelemetry configuration
	OTEL_EXPORTER_OTLP_ENDPOINT: z.string().default("http://localhost:14318"),
	OTEL_SERVICE_NAME: z.string().default("envsync-api"),
	OTEL_SDK_DISABLED: z.string().default("false"),
	POSTHOG_KEY: z.string().optional(),
	POSTHOG_HOST: z.string().default("https://eu.i.posthog.com"),
	POSTHOG_ASSETS_HOST: z.string().optional(),
	ENVSYNC_POSTHOG_DISABLED: z.string().optional(),
	OTEL_BROWSER_PROXY_TARGET: z.string().optional(),
	// Comma-separated peer IPs or CIDRs that may supply X-Forwarded-For and
	// CF-Connecting-IP. Empty means the socket peer is the client. Leave this
	// empty when the API port is published. Swarm sets the overlay ranges
	// because Traefik is the only caller there.
	ENVSYNC_TRUSTED_PROXIES: z.string().optional(),
	// Required in production to issue/verify SAML session cookies. Dev may fall back to a derived secret.
	SAML_SESSION_SECRET: z.string().optional(),
	SAML_SP_CERT: z.string().optional(),
	SAML_SP_KEY: z.string().optional(),
});

export function composeEnvSchema(extensions: ZodRawShape[] = []): ZodObject<ZodRawShape> {
	const mergedShape: ZodRawShape = {
		...BaseEnvSchema.shape,
	};

	for (const extension of extensions) {
		Object.assign(mergedShape, extension);
	}

	return z.object(mergedShape);
}

function mcpResourcePathOk(value: string | undefined): boolean {
	if (value === undefined || value.trim() === "") return true;
	const path = value.trim().replace(/\/+$/, "") || "/";
	if (path === "/") return true;
	if (path.includes("..") || path.includes("//")) return false;
	return /^\/[A-Za-z0-9._~/-]+$/.test(path);
}

function absoluteHttpUrlOk(value: string | undefined): boolean {
	if (value === undefined || value.trim() === "") return true;
	try {
		const url = new URL(value.trim());
		return (
			(url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password
		);
	} catch {
		return false;
	}
}

export const env = composeEnvSchema(collectEnvSchemaExtensions()).superRefine((data, ctx) => {
	if (data.NODE_ENV === "production" && !data.API_URL) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			path: ["API_URL"],
			message: "API_URL is required in production",
		});
	}
	if (!absoluteHttpUrlOk(data.MCP_PUBLIC_BASE_URL)) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			path: ["MCP_PUBLIC_BASE_URL"],
			message: "MCP_PUBLIC_BASE_URL must be an absolute http(s) URL",
		});
	}
	if (!mcpResourcePathOk(data.MCP_RESOURCE_PATH)) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			path: ["MCP_RESOURCE_PATH"],
			message: "MCP_RESOURCE_PATH must be / or an absolute path",
		});
	}
	if (!mcpResourcePathOk(data.MCP_TOKEN_VAULT_RESOURCE_PATH)) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			path: ["MCP_TOKEN_VAULT_RESOURCE_PATH"],
			message: "MCP_TOKEN_VAULT_RESOURCE_PATH must be / or an absolute path",
		});
	}
	if (
		!/^[A-Za-z0-9_.:-]{1,64}$/.test(data.MCP_ATRIUM_ORG_CLAIM) ||
		data.MCP_ATRIUM_ORG_CLAIM === "__proto__" ||
		data.MCP_ATRIUM_ORG_CLAIM === "prototype" ||
		data.MCP_ATRIUM_ORG_CLAIM === "constructor"
	) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			path: ["MCP_ATRIUM_ORG_CLAIM"],
			message: "MCP_ATRIUM_ORG_CLAIM must be one JWT claim name",
		});
	}
	if (!/^\d{1,7}$/.test(data.MCP_JWKS_FAILURE_BACKOFF_MS)) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			path: ["MCP_JWKS_FAILURE_BACKOFF_MS"],
			message: "MCP_JWKS_FAILURE_BACKOFF_MS must be milliseconds from 0 to 9999999",
		});
	}
	const allowlistIssue = redirectAllowlistConfigIssue(data.MCP_DCR_REDIRECT_ALLOWLIST);
	if (allowlistIssue) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			path: ["MCP_DCR_REDIRECT_ALLOWLIST"],
			message: allowlistIssue,
		});
	}
	if (!/^(?:[1-9]\d{0,3}|10000)$/.test(data.MCP_DCR_RATE_LIMIT_MAX)) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			path: ["MCP_DCR_RATE_LIMIT_MAX"],
			message: "MCP_DCR_RATE_LIMIT_MAX must be a whole number from 1 to 10000",
		});
	}
	if (!/^\d+$/.test(data.MCP_DCR_RATE_LIMIT_WINDOW_MS)) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			path: ["MCP_DCR_RATE_LIMIT_WINDOW_MS"],
			message: "MCP_DCR_RATE_LIMIT_WINDOW_MS must be milliseconds from 1000 to 86400000",
		});
	} else {
		const windowMs = Number(data.MCP_DCR_RATE_LIMIT_WINDOW_MS);
		if (windowMs < 1000 || windowMs > 86_400_000) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["MCP_DCR_RATE_LIMIT_WINDOW_MS"],
				message: "MCP_DCR_RATE_LIMIT_WINDOW_MS must be milliseconds from 1000 to 86400000",
			});
		}
	}
	for (const issue of minikmsTlsIssues({
		NODE_ENV: data.NODE_ENV,
		MINIKMS_TLS_ENABLED: data.MINIKMS_TLS_ENABLED,
		MINIKMS_TLS_INSECURE: data.MINIKMS_TLS_INSECURE,
		MINIKMS_TLS_CA_CERT: data.MINIKMS_TLS_CA_CERT,
		MINIKMS_TLS_CA_CERT_FILE: data.MINIKMS_TLS_CA_CERT_FILE,
		MINIKMS_TLS_CLIENT_CERT: data.MINIKMS_TLS_CLIENT_CERT,
		MINIKMS_TLS_CLIENT_CERT_FILE: data.MINIKMS_TLS_CLIENT_CERT_FILE,
		MINIKMS_TLS_CLIENT_KEY: data.MINIKMS_TLS_CLIENT_KEY,
		MINIKMS_TLS_CLIENT_KEY_FILE: data.MINIKMS_TLS_CLIENT_KEY_FILE,
	})) {
		ctx.addIssue({
			code: z.ZodIssueCode.custom,
			path: [issue.path],
			message: issue.message,
		});
	}
});

export type Env = z.infer<typeof env>;

/**
 * Get parsed the environment variables
 */
export const config = env.parse(process.env);
