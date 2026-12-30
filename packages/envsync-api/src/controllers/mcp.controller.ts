import type { Context } from "hono";

import { applyTraceAttribution } from "@/libs/telemetry";
import {
	activeAtriumMemberUserId,
	resolveAtriumMcpMembership,
	resolveLinkedEnvSyncOrgId,
} from "@/services/atrium-org-link.service";
import { AgentClientService, type AgentRecord } from "@/services/mcp/agent-client.service";
import {
	isCompactJwt,
	requestTargetsOtherOrg,
	verifyAtriumMcpAccessToken,
	type AtriumMcpAccessToken,
} from "@/services/mcp/atrium-access-token";
import { atriumAgentDcrAllows, atriumAgentDcrClientView, readBasicCredentials, registrarMatches } from "@/services/mcp/atrium-dcr";
import {
	dcrPolicyForConfig,
	registrationHasRfc7591Fields,
	reviewDcrRegistration,
	type DcrRateLimiter,
} from "@/services/mcp/dcr-policy";
import { listAgentChangeRefs } from "@/services/mcp/mcp-read.service";
import { applyMcpChange } from "@/services/mcp/mcp-apply.service";
import { config } from "@/utils/env";
import { agentGuideResources, readAgentGuide } from "@/services/mcp/mcp-guide";
import { tokenHasMcpScope } from "@/services/mcp/mcp-scopes";
import { callMcpTool, MCP_TOOLS, type McpGrant } from "@/services/mcp/mcp-tool.service";
import { tokenVaultScopeDenied } from "@/services/mcp/oauth-discovery";
import {
	isJsonRpcNotification,
	jsonRpcMethodNotFound,
	jsonRpcResult,
	mcpInitializeResult,
} from "@/services/mcp/streamable-http";
import { RoleService } from "@/services/role.service";
import { TOKEN_VAULT_OAUTH_SCOPE } from "@/services/token-vault.contract";
import {
	handleTokenVaultMcp,
	isTokenVaultToolName,
	tokenVaultCallerForAtriumMember,
	tokenVaultListedTools,
} from "@/services/token-vault.mcp";
import { TokenVaultService } from "@/services/token-vault.service";

type VerifiedAtrium = Extract<AtriumMcpAccessToken, { ok: true }>;

function jsonError(
	c: Context,
	status: number,
	error: string,
	code: string,
	extra?: Record<string, unknown>,
) {
	return c.json(
		{ error, code, ...extra },
		status as 400 | 401 | 403 | 404 | 409 | 422 | 429,
	);
}

/** Trusted Atrium registrar is already authenticated; IP buckets stay for public RFC 7591. */
const registrarDcrLimiter: DcrRateLimiter = {
	take: () => ({ ok: true }),
	reset() {},
};

async function readObject(c: Context) {
	try {
		const body = await c.req.json();
		if (!body || typeof body !== "object" || Array.isArray(body)) return null;
		return body as Record<string, unknown>;
	} catch {
		return null;
	}
}

function rejectsStaticCredential(c: Context) {
	const authorization = c.req.header("Authorization") ?? "";
	return Boolean(c.req.header("X-API-Key") || /^Bearer\s+/i.test(authorization));
}

function requireRegistrar(c: Context) {
	if (rejectsStaticCredential(c)) {
		return jsonError(c, 401, "Agent registration does not accept this credential", "AGENT_DCR_AUTH_REJECTED");
	}
	if (!registrarMatches(readBasicCredentials(c.req.header("Authorization")))) {
		return jsonError(c, 401, "Agent registration authentication failed", "AGENT_DCR_AUTH_REJECTED");
	}
	return null;
}

/**
 * One MCP server. Main tool names stay as they are. Token Vault names are
 * appended only when the Atrium access token includes token_vault and the
 * org gate is open. An opaque mcp_agent_token has no scope claim, so its
 * list stays the main tools. A direct Token Vault tools/call without the
 * scope is HTTP 403 on this streamable HTTP transport.
 */
function elevatedUntilFrom(token: string) {
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	try {
		const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { elevated_until?: unknown };
		return typeof payload.elevated_until === "number" ? new Date(payload.elevated_until * 1000) : null;
	} catch {
		return null;
	}
}

function mainToolsFor(scopes: readonly string[]) {
	if (!tokenHasMcpScope(scopes)) return MCP_TOOLS;
	return MCP_TOOLS.filter(tool => "scope" in tool && scopes.includes(String(tool.scope)));
}

function grantFor(scopes: readonly string[] | null, token: string): McpGrant {
	return { scopes, elevatedUntil: elevatedUntilFrom(token) };
}

async function toolsFor(orgId: string, scopes: readonly string[]) {
	const main = mainToolsFor(scopes);
	if (!scopes.includes(TOKEN_VAULT_OAUTH_SCOPE)) return main;
	const flags = await TokenVaultService.readFlags(orgId);
	if (!flags.enabled) return main;
	return [...main, ...tokenVaultListedTools()];
}

async function callTokenVaultTool(
	c: Context,
	agent: AgentRecord,
	atrium: VerifiedAtrium | null,
	body: Record<string, unknown>,
) {
	if (agent.approval_status === "revoked") {
		return jsonError(c, 403, "Agent access was revoked", "AGENT_REVOKED");
	}
	if (agent.approval_status !== "approved") {
		return jsonError(c, 403, "Approval required", "AGENT_NOT_APPROVED");
	}
	if (!atrium || !atrium.scopes?.includes(TOKEN_VAULT_OAUTH_SCOPE)) {
		return tokenVaultScopeDenied(c, "mcp");
	}
	const caller = await tokenVaultCallerForAtriumMember({
		orgId: agent.org_id,
		directoryUserId: atrium.sub,
		clientId: atrium.oauthClientId,
		scopes: atrium.scopes,
	});
	if (!caller) {
		return jsonError(c, 403, "You are not a member of this organization", "MCP_NOT_A_MEMBER");
	}
	await TokenVaultService.assertPrincipal(caller);
	await TokenVaultService.assertEnabled(caller.orgId);
	const result = await handleTokenVaultMcp(caller, body);
	return c.json(result);
}

async function mcpFlagDenied(c: Context, orgId: string) {
	try {
		const { EntitlementService } = await import("@/services/entitlement.service");
		await EntitlementService.assertOrgFeature(orgId, "mcp_server");
		return null;
	} catch (error) {
		const { ForbiddenError } = await import("@/libs/errors");
		if (error instanceof ForbiddenError) {
			return jsonError(c, 403, "EnvSync MCP is turned off for this organization", error.code);
		}
		throw error;
	}
}

function actor(c: Context) {
	const orgId = c.get("org_id");
	const roleId = c.get("role_id");
	const userId = c.get("user_id");
	if (typeof orgId !== "string" || typeof roleId !== "string" || typeof userId !== "string") return null;
	return { orgId, roleId, userId };
}

export class McpController {
	public static readonly register = async (c: Context) => {
		const rejected = requireRegistrar(c);
		if (rejected) return rejected;
		const body = await readObject(c);
		const policy = dcrPolicyForConfig({
			MCP_DCR_ENABLED: config.MCP_DCR_ENABLED === true,
			MCP_DCR_REDIRECT_ALLOWLIST:
				typeof config.MCP_DCR_REDIRECT_ALLOWLIST === "string"
					? config.MCP_DCR_REDIRECT_ALLOWLIST
					: undefined,
			MCP_DCR_RATE_LIMIT_MAX:
				typeof config.MCP_DCR_RATE_LIMIT_MAX === "string" ? config.MCP_DCR_RATE_LIMIT_MAX : undefined,
			MCP_DCR_RATE_LIMIT_WINDOW_MS:
				typeof config.MCP_DCR_RATE_LIMIT_WINDOW_MS === "string"
					? config.MCP_DCR_RATE_LIMIT_WINDOW_MS
					: undefined,
		});
		if (!policy.enabled) {
			return jsonError(
				c,
				403,
				"Dynamic client registration is disabled.",
				"registration_disabled",
			);
		}
		if (registrationHasRfc7591Fields(body)) {
			const review = reviewDcrRegistration(body, policy, registrarDcrLimiter, "registrar", Date.now());
			if (!review.ok) {
				if (review.status === 429) {
					c.header("Retry-After", String(review.retry_after_seconds ?? 1));
				}
				return jsonError(c, review.status, review.error_description, review.error, {
					error_description: review.error_description,
					...(review.retry_after_seconds ? { retry_after_seconds: review.retry_after_seconds } : {}),
				});
			}
		}
		const created = await AgentClientService.register({
			orgId: typeof body?.org_id === "string" ? body.org_id : "",
			clientName: body?.client_name,
		});
		if (!created.ok) return jsonError(c, created.status, created.error, created.code);
		return c.json(
			{
				id: created.id,
				client_id: created.client_id,
				client_secret: created.client_secret,
				client_name: created.client_name,
				approval_status: created.approval_status,
				consent_required: true as const,
			},
			201,
		);
	};

	public static readonly token = async (c: Context) => {
		if (rejectsStaticCredential(c)) {
			return jsonError(c, 401, "MCP client authentication failed", "AGENT_AUTH_REJECTED");
		}
		const body = await readObject(c);
		if (!body || body.grant_type !== "client_credentials") {
			return jsonError(c, 401, "MCP client authentication failed", "AGENT_AUTH_REJECTED");
		}
		if (typeof body.client_id !== "string" || typeof body.client_secret !== "string") {
			return jsonError(c, 401, "MCP client authentication failed", "AGENT_AUTH_REJECTED");
		}
		const issued = await AgentClientService.issueToken({
			clientId: body.client_id,
			clientSecret: body.client_secret,
		});
		if (!issued.ok) return jsonError(c, issued.status, issued.error, issued.code);
		return c.json({ access_token: issued.access_token, token_type: issued.token_type });
	};

	public static readonly execute = async (c: Context) => {
		const rejected = requireRegistrar(c);
		if (rejected) return rejected;
		const body = await readObject(c);
		const operation = typeof body?.operation === "string" ? body.operation : "";
		if (!atriumAgentDcrAllows(operation)) {
			return jsonError(c, 403, "OAuth client is not granted this operation", "ATRIUM_GRANT_DENIED");
		}
		return c.json({ allowed: true, grants: atriumAgentDcrClientView().grants });
	};

	public static readonly client = async (c: Context) => {
		const rejected = requireRegistrar(c);
		if (rejected) return rejected;
		return c.json(atriumAgentDcrClientView());
	};

	public static readonly rpc = async (c: Context) => {
		if (c.req.header("X-API-Key")) {
			return jsonError(c, 401, "MCP client authentication failed", "AGENT_AUTH_REJECTED");
		}
		const authorization = c.req.header("Authorization") ?? "";
		const match = /^Bearer\s+(\S+)/i.exec(authorization);
		if (!match) return jsonError(c, 401, "MCP client authentication failed", "AGENT_AUTH_REJECTED");
		const presented = match[1];
		const atrium = isCompactJwt(presented) ? await verifyAtriumMcpAccessToken(presented) : null;
		if (atrium && !atrium.ok) {
			return jsonError(c, 401, "MCP client authentication failed", "AGENT_AUTH_REJECTED");
		}
		let agent: AgentRecord | null = null;
		let linkedOrgId: string | null = null;
		let atriumMemberUserId: string | undefined;
		if (atrium?.ok) {
			linkedOrgId = await resolveLinkedEnvSyncOrgId(atrium.orgId);
			if (!linkedOrgId) {
				return jsonError(c, 403, "This organization is not linked to a tenant", "MCP_ORG_UNLINKED");
			}
			const membership = await resolveAtriumMcpMembership(linkedOrgId, atrium.sub);
			if (membership.status === "inactive") {
				return jsonError(
					c,
					403,
					"Your access to this organization is turned off",
					"MCP_MEMBER_INACTIVE",
				);
			}
			if (membership.status !== "active") {
				return jsonError(c, 403, "You are not a member of this organization", "MCP_NOT_A_MEMBER");
			}
			atriumMemberUserId = membership.userId;
			if (!atrium.oauthClientId) {
				return jsonError(
					c,
					400,
					"Access token is missing a client_id or azp claim",
					"MCP_AUTHOR_CLIENT_REQUIRED",
				);
			}
		} else {
			agent = await AgentClientService.findByAccessToken(presented);
		}
		const orgId = agent?.org_id ?? linkedOrgId;
		if (!orgId) return jsonError(c, 401, "MCP client authentication failed", "AGENT_AUTH_REJECTED");
		try {
			const { EntitlementService } = await import("@/services/entitlement.service");
			await EntitlementService.assertOrgFeature(orgId, "mcp_server");
		} catch (error) {
			const { ForbiddenError } = await import("@/libs/errors");
			if (error instanceof ForbiddenError) {
				return jsonError(c, 403, "EnvSync MCP is turned off for this organization", error.code);
			}
			throw error;
		}

		const body = await readObject(c);
		if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
			return jsonError(c, 400, "MCP request is invalid", "MCP_INVALID");
		}
		const id = "id" in body ? body.id : null;
		if (atrium?.ok && requestTargetsOtherOrg(orgId, c.req.header("X-EnvSync-Org-Id"), body)) {
			return jsonError(c, 403, "Token is bound to a different organization", "MCP_ORG_FORBIDDEN");
		}
		if (atrium?.ok && linkedOrgId && atrium.oauthClientId) {
			const bound = await AgentClientService.bindAtriumClient({
				orgId: linkedOrgId,
				atriumClientId: atrium.oauthClientId,
				clientName: atrium.oauthClientName,
				logoUri: atrium.oauthClientLogoUri,
				clientUri: atrium.oauthClientUri,
			});
			agent = {
				id: bound.id,
				org_id: linkedOrgId,
				client_id: bound.client_id,
				client_name: bound.client_name,
				approval_status:
					bound.approval_status === "approved" || bound.approval_status === "revoked"
						? bound.approval_status
						: "pending",
				atrium: {
					sub: atrium.sub,
					oauthClientId: atrium.oauthClientId,
					oauthClientName: atrium.oauthClientName,
					oauthClientLogoUri: atrium.oauthClientLogoUri,
					oauthClientUri: atrium.oauthClientUri,
				},
			};
		}
		if (!agent) return jsonError(c, 401, "MCP client authentication failed", "AGENT_AUTH_REJECTED");
		if (agent.approval_status === "revoked") {
			return jsonError(c, 403, "Agent access was revoked", "AGENT_REVOKED");
		}
		let agentUserId = atriumMemberUserId;
		if (!agentUserId && agent.atrium?.sub) {
			try {
				agentUserId = await activeAtriumMemberUserId(agent.org_id, agent.atrium.sub);
			} catch {
				// Attribution-only. Authenticated RPC continues without userId.
			}
		}
		applyTraceAttribution({
			actorType: "agent",
			agentId: agent.id,
			orgId: agent.org_id,
			userId: agentUserId,
			enduserId: agent.atrium?.sub ?? agentUserId ?? agent.id,
		});
		if (isJsonRpcNotification(body)) {
			return c.newResponse(null, 202);
		}
		if (
			body.method === "initialize" ||
			body.method === "ping" ||
			body.method === "resources/list" ||
			body.method === "resources/read" ||
			body.method === "prompts/list" ||
			body.method === "tools/list"
		) {
			if (agent.approval_status !== "approved") {
				return jsonError(c, 403, "Approval required", "AGENT_NOT_APPROVED");
			}
		}
		if (body.method === "initialize") {
			return c.json(mcpInitializeResult(id, body.params, "envsync-mcp"));
		}
		if (body.method === "ping") {
			return c.json(jsonRpcResult(id, {}));
		}
		if (body.method === "resources/list") {
			return c.json(jsonRpcResult(id, { resources: agentGuideResources(MCP_TOOLS) }));
		}
		if (body.method === "resources/read") {
			const params =
				body.params && typeof body.params === "object" && !Array.isArray(body.params)
					? (body.params as Record<string, unknown>)
					: {};
			const uri = typeof params.uri === "string" ? params.uri : "";
			const page = readAgentGuide(MCP_TOOLS, uri);
			if (!page) return c.json(jsonRpcMethodNotFound(id));
			return c.json(jsonRpcResult(id, {
				contents: [{ uri, mimeType: "application/json", text: JSON.stringify(page) }],
			}));
		}
		if (body.method === "prompts/list") {
			return c.json(jsonRpcResult(id, { prompts: [] }));
		}

		if (body.method === "tools/call") {
			const params =
				body.params && typeof body.params === "object" && !Array.isArray(body.params)
					? (body.params as Record<string, unknown>)
					: {};
			const name = typeof params.name === "string" ? params.name : "";
			if (isTokenVaultToolName(name)) {
				return callTokenVaultTool(c, agent, atrium?.ok ? atrium : null, body);
			}
			const args =
				params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
					? (params.arguments as Record<string, unknown>)
					: {};
			const scopes = atrium?.ok ? atrium.scopes : [];
			const result = await callMcpTool(agent, name, args, grantFor(scopes, presented));
			if (result.status !== 200) return c.json(result.body, result.status);
			return c.json({ jsonrpc: "2.0", id, result: result.body });
		}

		if (agent.approval_status !== "approved") {
			return jsonError(c, 403, "Approval required", "AGENT_NOT_APPROVED");
		}
		if (body.method === "tools/list") {
			const tools = await toolsFor(agent.org_id, atrium?.ok ? atrium.scopes ?? [] : []);
			return c.json(jsonRpcResult(id, { tools }));
		}
		return c.json(jsonRpcMethodNotFound(id));
	};

	public static readonly listAgentAccess = async (c: Context) => {
		const current = actor(c);
		if (!current) return jsonError(c, 401, "Authentication failed", "AUTH_INVALID");
		const denied = await mcpFlagDenied(c, current.orgId);
		if (denied) return denied;
		const items = await AgentClientService.list(current.orgId);
		return c.json({ queue: "agent_access", items });
	};

	public static readonly approveAgent = async (c: Context) => {
		const current = actor(c);
		if (!current) return jsonError(c, 401, "Authentication failed", "AUTH_INVALID");
		const updated = await AgentClientService.approve({
			id: c.req.param("id"),
			orgId: current.orgId,
			roleId: current.roleId,
		});
		if (!updated.ok) return jsonError(c, updated.status, updated.error, updated.code);
		return c.json({ id: updated.id, approval_status: updated.approval_status, kind: updated.kind });
	};

	public static readonly revokeAgent = async (c: Context) => {
		const current = actor(c);
		if (!current) return jsonError(c, 401, "Authentication failed", "AUTH_INVALID");
		const updated = await AgentClientService.revoke({
			id: c.req.param("id"),
			orgId: current.orgId,
			roleId: current.roleId,
		});
		if (!updated.ok) return jsonError(c, updated.status, updated.error, updated.code);
		return c.json({ id: updated.id, approval_status: updated.approval_status, kind: updated.kind });
	};

	public static readonly getRegistration = async (c: Context) => {
		const current = actor(c);
		if (!current) return jsonError(c, 401, "Authentication failed", "AUTH_INVALID");
		const denied = await mcpFlagDenied(c, current.orgId);
		if (denied) return denied;
		const enabled = await AgentClientService.registrationFlag(current.orgId);
		return c.json({ agent_dcr_registration: enabled });
	};

	public static readonly setRegistration = async (c: Context) => {
		const current = actor(c);
		if (!current) return jsonError(c, 401, "Authentication failed", "AUTH_INVALID");
		const denied = await mcpFlagDenied(c, current.orgId);
		if (denied) return denied;
		const body = await readObject(c);
		const enabled =
			typeof body?.enabled === "boolean"
				? body.enabled
				: typeof body?.agent_dcr_registration === "boolean"
					? body.agent_dcr_registration
					: null;
		if (enabled === null) return jsonError(c, 400, "enabled is required", "AGENT_DCR_INVALID");
		const updated = await AgentClientService.setRegistrationFlag({
			orgId: current.orgId,
			roleId: current.roleId,
			userId: current.userId,
			enabled,
		});
		if (!updated.ok) return jsonError(c, updated.status, updated.error, updated.code);
		return c.json({ agent_dcr_registration: updated.agent_dcr_registration });
	};

	public static readonly listChanges = async (c: Context) => {
		const current = actor(c);
		if (!current) return jsonError(c, 401, "Authentication failed", "AUTH_INVALID");
		const denied = await mcpFlagDenied(c, current.orgId);
		if (denied) return denied;
		const listed = await listAgentChangeRefs(current.orgId);
		return c.json({ items: listed.agent_changes });
	};

	public static readonly approveChange = async (c: Context) => {
		const current = actor(c);
		if (!current) return jsonError(c, 401, "Authentication failed", "AUTH_INVALID");
		const allowed = await RoleService.checkPermission(current.roleId, "can_manage_agent_dcr");
		if (!allowed) {
			return jsonError(c, 403, "Only an admin or manager can approve this change", "AGENT_DCR_FORBIDDEN");
		}
		const body = await readObject(c);
		const value = typeof body?.value === "string" ? body.value : undefined;
		const applied = await applyMcpChange({
			id: c.req.param("id"),
			orgId: current.orgId,
			reviewerUserId: current.userId,
			value,
		});
		if (!applied.ok) return jsonError(c, applied.status, applied.error, applied.code);
		return c.json({
			id: applied.id,
			status: applied.status,
			reference: `change-request://${applied.id}`,
		});
	};
}
