import type { Context, MiddlewareHandler } from "hono";

import { DB } from "@/libs/db";
import { ForbiddenError } from "@/libs/errors";
import { applyTraceAttribution } from "@/libs/telemetry";
import {
	resolveAtriumMcpMembership,
	resolveLinkedEnvSyncOrgId,
} from "@/services/atrium-org-link.service";
import {
	isCompactJwt,
	requestTargetsOtherOrg,
	verifyAtriumMcpAccessToken,
	type AtriumMcpAccessToken,
} from "@/services/mcp/atrium-access-token";
import { AgentClientService } from "@/services/mcp/agent-client.service";
import { tokenVaultScopeDenied } from "@/services/mcp/oauth-discovery";
import { TOKEN_VAULT_OAUTH_SCOPE } from "@/services/token-vault.contract";
import {
	handleTokenVaultMcp,
	tokenVaultCallerForAtriumMember,
} from "@/services/token-vault.mcp";
import { TokenVaultService, type TokenVaultCaller } from "@/services/token-vault.service";

type VerifiedAtrium = Extract<AtriumMcpAccessToken, { ok: true }>;

function jsonError(c: Context, status: 400 | 403, error: string, code: string) {
	return c.json({ error, code }, status);
}

function readObject(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	return value as Record<string, unknown>;
}

function rpcId(value: unknown): string | number | null {
	if (typeof value === "string" || typeof value === "number" || value === null) return value;
	return null;
}

/**
 * Atrium access tokens on the legacy Token Vault alias use the same scope
 * rule as the main MCP server. A failed verify falls through so session
 * JWTs and opaque mcp_agent_token values keep the existing alias path.
 */
export async function tryAtriumTokenVaultAlias(c: Context): Promise<Response | null> {
	if (c.req.method !== "POST") return null;
	const match = /^Bearer\s+(\S+)/i.exec(c.req.header("Authorization") ?? "");
	if (!match || !isCompactJwt(match[1])) return null;
	const atrium = await verifyAtriumMcpAccessToken(match[1]);
	if (!atrium.ok) return null;
	return respondAtriumTokenVaultAlias(c, atrium);
}

export const atriumTokenVaultAlias: MiddlewareHandler = async (c, next) => {
	const handled = await tryAtriumTokenVaultAlias(c);
	if (handled) return handled;
	await next();
};

async function activeMemberUserId(orgId: string, authServiceId: string): Promise<string | null> {
	const db = await DB.getInstance();
	const user = await db
		.selectFrom("users")
		.select(["id"])
		.where("org_id", "=", orgId)
		.where("auth_service_id", "=", authServiceId)
		.where("is_active", "=", true)
		.executeTakeFirst();
	return user?.id ?? null;
}

async function respondAtriumTokenVaultAlias(c: Context, atrium: VerifiedAtrium): Promise<Response> {
	const linkedOrgId = await resolveLinkedEnvSyncOrgId(atrium.orgId);
	if (!linkedOrgId) {
		return jsonError(c, 403, "This organization is not linked to a tenant", "MCP_ORG_UNLINKED");
	}
	const membership = await resolveAtriumMcpMembership(linkedOrgId, atrium.sub);
	if (membership.status === "inactive") {
		return jsonError(c, 403, "Your access to this organization is turned off", "MCP_MEMBER_INACTIVE");
	}
	if (membership.status !== "active") {
		return jsonError(c, 403, "You are not a member of this organization", "MCP_NOT_A_MEMBER");
	}

	const body = readObject(await c.req.json().catch(() => null));
	if (!body || typeof body.method !== "string") {
		return jsonError(c, 400, "A method is required.", "VALIDATION_ERROR");
	}
	if (requestTargetsOtherOrg(linkedOrgId, c.req.header("X-EnvSync-Org-Id"), body)) {
		return jsonError(c, 403, "Token is bound to a different organization", "MCP_ORG_FORBIDDEN");
	}
	if (!atrium.oauthClientId) {
		return jsonError(c, 400, "Access token is missing a client_id or azp claim", "MCP_AUTHOR_CLIENT_REQUIRED");
	}
	const bound = await AgentClientService.bindAtriumClient({
		orgId: linkedOrgId,
		atriumClientId: atrium.oauthClientId,
		clientName: atrium.oauthClientName,
		logoUri: atrium.oauthClientLogoUri,
		clientUri: atrium.oauthClientUri,
	});
	if (bound.approval_status === "revoked") {
		return jsonError(c, 403, "Agent access was revoked", "AGENT_REVOKED");
	}
	if (bound.approval_status !== "approved") {
		return jsonError(c, 403, "Approval required", "AGENT_NOT_APPROVED");
	}

	const method = body.method;
	const hasScope = atrium.scopes?.includes(TOKEN_VAULT_OAUTH_SCOPE) === true;
	if ((method === "tools/list" || method === "tools/call") && !hasScope) {
		return tokenVaultScopeDenied(c, "token_vault");
	}

	if (hasScope && (method === "tools/list" || method === "tools/call")) {
		const flags = await TokenVaultService.readFlags(linkedOrgId);
		if (!flags.enabled) {
			if (method === "tools/list") {
				return c.json({ jsonrpc: "2.0", id: rpcId(body.id), result: { tools: [] } });
			}
			return c.json({ error: "Token vault is disabled.", code: "TOKEN_VAULT_DISABLED" }, 403);
		}
	}

	let caller: TokenVaultCaller | null = null;
	if (hasScope) {
		caller = await tokenVaultCallerForAtriumMember({
			orgId: linkedOrgId,
			directoryUserId: atrium.sub,
			clientId: atrium.oauthClientId,
			scopes: atrium.scopes ?? [],
		});
	} else {
		const userId = await activeMemberUserId(linkedOrgId, atrium.sub);
		if (userId) {
			caller = {
				userId,
				orgId: linkedOrgId,
				authType: "oidc",
				directoryUserId: atrium.sub,
				clientId: atrium.oauthClientId ?? undefined,
				scopes: atrium.scopes,
				consentSelected: false,
			};
		}
	}
	if (!caller) {
		return jsonError(c, 403, "You are not a member of this organization", "MCP_NOT_A_MEMBER");
	}

	applyTraceAttribution({
		actorType: "agent",
		agentId: bound.id,
		orgId: linkedOrgId,
		userId: caller.userId,
		enduserId: atrium.sub,
	});

	await TokenVaultService.assertPrincipal(caller);
	try {
		const result = await handleTokenVaultMcp(caller, body);
		return c.json(result);
	} catch (err) {
		if (err instanceof ForbiddenError && err.code === "TOKEN_VAULT_SCOPE_REQUIRED") {
			return tokenVaultScopeDenied(c, "token_vault");
		}
		throw err;
	}
}
