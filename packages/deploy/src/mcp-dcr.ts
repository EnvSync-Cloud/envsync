import {
	mcpDcrEnabledFromEnv,
	redirectAllowlistConfigIssue,
	redirectAllowlistFromConfig,
} from "../../envsync-api/src/services/mcp/dcr-policy";

/**
 * Defaults written into the API and MCP runtime env, and into Atrium
 * registration.* by renderAtriumConfig. Both sides read MCP_DCR_*.
 *
 * MCP_DCR_ENABLED defaults on. Unset matches Atrium: an omitted
 * registration.dcr_enabled stays true. A present value is on only for the
 * exact string "true". "false" turns discovery and Atrium registration off
 * together. Rate-limit ranges match Atrium: max 1–10000, window 1000–86400000
 * milliseconds (not a duration).
 */
export const MCP_DCR_ENABLED_DEFAULT = "true";
export const MCP_DCR_REDIRECT_ALLOWLIST_DEFAULT = "";
export const MCP_DCR_RATE_LIMIT_MAX_DEFAULT = "10";
export const MCP_DCR_RATE_LIMIT_WINDOW_MS_DEFAULT = "60000";

export type McpDcrRegistration = {
	enabled: boolean;
	redirectAllowlist: string[];
	rateLimitMax: number;
	rateLimitWindowMs: number;
};

export type McpDcrRuntimeEnv = {
	MCP_DCR_ENABLED?: string;
	MCP_DCR_REDIRECT_ALLOWLIST?: string;
	MCP_DCR_RATE_LIMIT_MAX?: string;
	MCP_DCR_RATE_LIMIT_WINDOW_MS?: string;
};

const RATE_LIMIT_MAX_PATTERN = /^(?:[1-9]\d{0,3}|10000)$/;

function parseRateLimitMax(raw: string | undefined): number {
	if (raw === undefined) return Number(MCP_DCR_RATE_LIMIT_MAX_DEFAULT);
	if (!RATE_LIMIT_MAX_PATTERN.test(raw)) {
		throw new Error("MCP_DCR_RATE_LIMIT_MAX must be a whole number from 1 to 10000");
	}
	return Number(raw);
}

function parseRateLimitWindow(raw: string | undefined): number {
	if (raw === undefined) return Number(MCP_DCR_RATE_LIMIT_WINDOW_MS_DEFAULT);
	if (!/^\d+$/.test(raw)) {
		throw new Error("MCP_DCR_RATE_LIMIT_WINDOW_MS must be milliseconds from 1000 to 86400000");
	}
	const value = Number(raw);
	if (value < 1000 || value > 86_400_000) {
		throw new Error("MCP_DCR_RATE_LIMIT_WINDOW_MS must be milliseconds from 1000 to 86400000");
	}
	return value;
}

/**
 * Resolve the four MCP_DCR_* values into the registration block Atrium loads.
 * Invalid allow-list entries and rate limits throw. Missing rate limits use
 * the defaults. The allow-list is the canonical form the API policy stores.
 */
export function resolveMcpDcrRegistration(runtimeEnv: McpDcrRuntimeEnv): McpDcrRegistration {
	const allowlistRaw = runtimeEnv.MCP_DCR_REDIRECT_ALLOWLIST ?? MCP_DCR_REDIRECT_ALLOWLIST_DEFAULT;
	const allowlistIssue = redirectAllowlistConfigIssue(allowlistRaw);
	if (allowlistIssue) throw new Error(allowlistIssue);
	return {
		enabled: mcpDcrEnabledFromEnv(runtimeEnv.MCP_DCR_ENABLED),
		redirectAllowlist: redirectAllowlistFromConfig(allowlistRaw),
		rateLimitMax: parseRateLimitMax(runtimeEnv.MCP_DCR_RATE_LIMIT_MAX),
		rateLimitWindowMs: parseRateLimitWindow(runtimeEnv.MCP_DCR_RATE_LIMIT_WINDOW_MS),
	};
}
