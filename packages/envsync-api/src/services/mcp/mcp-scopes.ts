import { config } from "@/utils/env";

/** OAuth scopes for the EnvSync MCP resource. `step_up` is the short-lived elevation. */
export const MCP_OAUTH_SCOPES = [
	"mcp:access.read",
	"mcp:guide.read",
	"mcp:projects.read",
	"mcp:projects.write",
	"mcp:projects.delete",
	"mcp:environments.read",
	"mcp:environments.write",
	"mcp:environments.delete",
	"mcp:secrets.read",
	"mcp:variables.read",
	"mcp:changes.write",
	"mcp:changes.read",
	"mcp:members.read",
	"mcp:audit.read",
	"mcp:agents.read",
	"step_up",
] as const;

export type McpOauthScope = (typeof MCP_OAUTH_SCOPES)[number];

/** `step_up` is the scope the Atrium re-login asks for. */
export const STEP_UP_SCOPE = "step_up";

/**
 * Scopes a minted token may carry outside the MCP namespace. `scope_consent`
 * is Atrium's consent marker: known, but it grants nothing here.
 */
const NON_MCP_OAUTH_SCOPES = [
	"openid",
	"profile",
	"email",
	"address",
	"phone",
	"offline_access",
	"token_vault",
	"scope_consent",
] as const;

const SCOPE_NAME = /^[A-Za-z0-9_.:-]{1,128}$/;

const KNOWN_SCOPES = new Set<string>([...MCP_OAUTH_SCOPES, ...NON_MCP_OAUTH_SCOPES]);

export function isKnownScope(value: unknown): value is string {
	return typeof value === "string" && KNOWN_SCOPES.has(value);
}

export function tokenHasMcpScope(scopes: readonly string[]) {
	return scopes.some(scope => scope.startsWith("mcp:"));
}

export type ScopeClaim =
	| { ok: true; scopes: string[] }
	| { ok: false; reason: "missing" | "unknown" | "malformed" };

/**
 * Fail-closed read of a token `scope` claim. A missing, unknown or non-string
 * scope is denied on every tool: nothing is granted from an unusable claim.
 */
export function readScopeClaim(value: unknown): ScopeClaim {
	const parts =
		Array.isArray(value)
			? value
			: typeof value === "string"
				? value.split(/[ \t]+/).filter(part => part !== "")
				: null;
	if (parts === null || parts.length === 0) return { ok: false, reason: "missing" };
	const scopes: string[] = [];
	for (const part of parts) {
		if (typeof part !== "string" || part === "" || !SCOPE_NAME.test(part)) {
			return { ok: false, reason: "malformed" };
		}
		if (!KNOWN_SCOPES.has(part)) return { ok: false, reason: "unknown" };
		if (part === "scope_consent") continue;
		scopes.push(part);
	}
	if (scopes.length === 0) return { ok: false, reason: "missing" };
	return { ok: true, scopes };
}

/** Atrium re-login URL that finishes step-up and returns an elevated token. */
export function stepUpAuthorizeUrl(): string {
	const issuer = (config.ATRIUM_PUBLIC_URL || config.ATRIUM_ISSUER || "").replace(/\/$/, "");
	return `${issuer}/oauth/authorize?prompt=login&max_age=0&scope=${STEP_UP_SCOPE}`;
}
