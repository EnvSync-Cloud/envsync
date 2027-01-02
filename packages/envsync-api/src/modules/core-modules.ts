import type { ApiModule } from "./types";
import {
	MCP_PREFIX_MOUNT,
	MCP_ROOT_MOUNT,
	TOKEN_VAULT_MCP_MOUNT,
	TOKEN_VAULT_MCP_PREFIX_MOUNT,
} from "./mcp-host";

async function createMainMcpRouter() {
	return (await import("@/routes/mcp.route")).default;
}

async function createTokenVaultMcpRouter() {
	return (await import("@/routes/token_vault_mcp.route")).createTokenVaultMcpRouter();
}

/**
 * Mounts for the MCP root host process (not the `/api` alias surface).
 * Main MCP is at `/` and `/mcp`, including Token Vault tools when the token
 * scope allows them. `/token_vault` and `/token_vault/mcp` are legacy aliases.
 */
export const mcpRootHostModules: ApiModule[] = [
	{
		name: "mcp",
		mountPath: MCP_ROOT_MOUNT,
		createRouter: createMainMcpRouter,
	},
	{
		name: "mcp_prefix",
		mountPath: MCP_PREFIX_MOUNT,
		createRouter: createMainMcpRouter,
	},
	{
		name: "token_vault_mcp",
		mountPath: TOKEN_VAULT_MCP_MOUNT,
		createRouter: createTokenVaultMcpRouter,
	},
	{
		name: "token_vault_mcp_prefix",
		mountPath: TOKEN_VAULT_MCP_PREFIX_MOUNT,
		createRouter: createTokenVaultMcpRouter,
	},
];

export const coreApiModules: ApiModule[] = [
	{
		name: "access",
		mountPath: "/access",
		createRouter: async () => (await import("@/routes/access.route")).default,
	},
	{
		name: "app",
		mountPath: "/app",
		createRouter: async () => (await import("@/routes/app.route")).default,
	},
	{
		name: "api_key",
		mountPath: "/api_key",
		createRouter: async () => (await import("@/routes/api_key.route")).default,
	},
	{
		name: "audit_log",
		mountPath: "/audit_log",
		createRouter: async () => (await import("@/routes/audit_log.route")).default,
		registerBackgroundHandlers: async () => {
			const { startAuditOutboxWorker } = await import("@/services/audit-outbox");
			startAuditOutboxWorker();
		},
	},
	{
		// Hosted device approval. Mounted before the membership-bound auth
		// router so the browser card can look up and decide without an API
		// access-token cookie. The Atrium user id stays on the server.
		name: "auth_device",
		mountPath: "/auth",
		createRouter: async () => (await import("@/routes/device-auth.route")).default,
	},
	{
		// Social sign-in tail (unauthenticated). Mounted before the membership-
		// bound `auth` router so `/api/auth/social/*` is not blocked by the
		// authMiddleware. Routes: POST /social/continue, /social/onboard,
		// /social/select — all driven by Atrium ticket + continue_token.
		name: "auth_social",
		mountPath: "/auth",
		createRouter: async () => (await import("@/routes/social-auth.route")).default,
	},
	{
		// Hosted MCP OAuth login and consent. The landing /auth?mode=oauth card
		// posts here. Atrium still owns the authorization request.
		name: "auth_mcp_oauth",
		mountPath: "/auth",
		createRouter: async () => (await import("@/routes/mcp-oauth-ui.route")).default,
	},
	{
		name: "auth",
		mountPath: "/auth",
		createRouter: async () => (await import("@/routes/auth.route")).default,
	},
	{
		name: "env_type",
		mountPath: "/env_type",
		createRouter: async () => (await import("@/routes/env_type.route")).default,
	},
	{
		name: "env",
		mountPath: "/env",
		createRouter: async () => (await import("@/routes/env.route")).default,
	},
	{
		// Self-hosted Flagsmith feature flags and A/B evaluation. Sits beside
		// plan/entitlement gating and never replaces it.
		name: "feature_flag",
		mountPath: "/feature_flag",
		createRouter: async () => (await import("@/routes/feature_flag.route")).default,
	},
	{
		name: "role",
		mountPath: "/role",
		createRouter: async () => (await import("@/routes/role.route")).default,
	},
	{
		name: "org",
		mountPath: "/org",
		createRouter: async () => (await import("@/routes/org.route")).default,
	},
	{
		name: "onboarding",
		mountPath: "/onboarding",
		createRouter: async () => (await import("@/routes/onboarding.route")).default,
	},
	{
		name: "onboard",
		mountPath: "/onboard",
		createRouter: async () => (await import("@/routes/onboard.route")).default,
		registerBackgroundHandlers: async () => {
			const { startOnboardJanitor } = await import("@/services/onboard.worker");
			startOnboardJanitor();
		},
	},
	{
		name: "secret",
		mountPath: "/secret",
		createRouter: async () => (await import("@/routes/secret.route")).default,
	},
	{
		name: "upload",
		mountPath: "/upload",
		createRouter: async () => (await import("@/routes/upload.route")).default,
	},
	{
		name: "user",
		mountPath: "/user",
		createRouter: async () => (await import("@/routes/user.route")).default,
	},
	{
		name: "product_tour",
		mountPath: "/product_tour",
		createRouter: async () => (await import("@/routes/product_tour.route")).default,
	},
	{
		name: "team",
		mountPath: "/team",
		createRouter: async () => (await import("@/routes/team.route")).default,
	},
	{
		name: "permission",
		mountPath: "/permission",
		createRouter: async () => (await import("@/routes/permission.route")).default,
	},
	{
		name: "webhook",
		mountPath: "/webhook",
		createRouter: async () => (await import("@/routes/webhook.route")).default,
	},
	{
		name: "gpg_key",
		mountPath: "/gpg_key",
		createRouter: async () => (await import("@/routes/gpg_key.route")).default,
	},
	{
		name: "certificate",
		mountPath: "/certificate",
		createRouter: async () => (await import("@/routes/certificate.route")).default,
		registerBackgroundHandlers: async () => {
			const { startCertificateLifecycleWorker } = await import(
				"@/services/certificate-lifecycle.worker"
			);
			startCertificateLifecycleWorker();
		},
	},
	{
		name: "change_request",
		mountPath: "/change_request",
		createRouter: async () => (await import("@/routes/change_request.route")).default,
	},
	{
		name: "service_token",
		mountPath: "/service_token",
		createRouter: async () => (await import("@/routes/service_token.route")).default,
	},
	{
		name: "machine_vault",
		mountPath: "/machine_vault",
		createRouter: async () => (await import("@/routes/agent_vault.route")).default,
	},
	{
		name: "token_vault",
		mountPath: "/token_vault",
		createRouter: async () => (await import("@/routes/token_vault.route")).default,
	},
	{
		name: "ai",
		mountPath: "/ai",
		createRouter: async () => (await import("@/routes/ai.route")).default,
	},
	{
		// Member BYOK workspace. Mounted beside /ai so ai.route.ts stays untouched.
		name: "byok_agent",
		mountPath: "/ai/agent",
		createRouter: async () => (await import("@/routes/byok-agent.route")).default,
	},
	{
		name: "system",
		mountPath: "/system",
		createRouter: async () => (await import("@/routes/system.route")).default,
	},
	{
		// Operator self-host org create (Phase 1b). Auth: X-EnvSync-Setup-Token only.
		name: "setup",
		mountPath: "/setup",
		createRouter: async () => (await import("@/routes/setup.route")).default,
	},
	{
		// Hosted SuperAdmin / billing. Auth: X-EnvSync-Platform-Token only.
		name: "platform",
		mountPath: "/platform",
		createRouter: async () => (await import("@/routes/platform.route")).default,
	},
	{
		name: "mcp",
		mountPath: "/mcp",
		createRouter: async () => (await import("@/routes/mcp.route")).default,
		registerBackgroundHandlers: async () => {
			const { startAtriumOrgLinkWorker } = await import("@/services/atrium-org-link.worker");
			startAtriumOrgLinkWorker();
		},
	},
];
