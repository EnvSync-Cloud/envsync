import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { DB } from "@/libs/db";
import { ForbiddenError } from "@/libs/errors";
import {
	AiGatewayService,
	providerCatalog,
	type AiGatewayCaller,
} from "@/services/ai-gateway.service";
import {
	AiProxyService,
	isAiChatRaw,
	isAiChatStream,
	type AiChatCaller,
	type AiProxyAuthMode,
} from "@/services/ai-proxy.service";
import { AiPolicyService } from "@/services/ai-policy.service";
import { AiUsageService, type AiUsageGroupBy } from "@/services/ai-usage.service";
import { stepUpAuthorizeUrl } from "@/services/access-tree.service";
import type { AiGatewayIdentityType } from "@/types/db";

function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function verifiedClaims(c: Context): Record<string, unknown> | null {
	const payload = c.get("verified_jwt");
	if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
	return payload as Record<string, unknown>;
}

function elevatedUntilOf(c: Context): Date | null {
	const payload = verifiedClaims(c);
	if (payload && typeof payload.elevated_until === "number") {
		return new Date(payload.elevated_until * 1000);
	}
	return null;
}

async function identityLabel(c: Context, authType: string): Promise<string | null> {
	if (authType === "service_token") {
		const token = c.get("service_token") as { name?: string } | undefined;
		return typeof token?.name === "string" && token.name ? token.name : null;
	}
	const userId = text(c.get("user_id"));
	if (!userId) return null;
	try {
		const db = await DB.getInstance();
		const user = await db
			.selectFrom("users")
			.select(["full_name", "email"])
			.where("id", "=", userId)
			.executeTakeFirst();
		return user?.full_name || user?.email || null;
	} catch {
		return null;
	}
}

/**
 * Callers are EnvSync identities: service tokens are machine identities (with
 * a project scope), browser and CLI sessions are user identities. Item 1a
 * Agent Vault identities plug in at this layer.
 */
async function callerOf(c: Context): Promise<AiChatCaller | null> {
	const userId = text(c.get("user_id"));
	const orgId = text(c.get("org_id"));
	const roleId = text(c.get("role_id"));
	const roleName = text(c.get("role_name"));
	if (!userId || !orgId || !roleId) return null;

	const authType = text(c.get("auth_type"));
	let identityType: AiGatewayIdentityType = "user";
	let identityId = userId;
	let identityAppId: string | null = null;
	let identityEnvTypeId: string | null = null;

	if (authType === "service_token") {
		const token = c.get("service_token") as
			| { id?: string; app_id?: string | null; env_type_id?: string | null }
			| undefined;
		identityType = "machine";
		identityId = typeof token?.id === "string" && token.id ? token.id : userId;
		identityAppId = token?.app_id ?? null;
		identityEnvTypeId = token?.env_type_id ?? null;
	} else if (authType === "api_key") {
		identityType = "machine";
	}

	return {
		userId,
		orgId,
		roleId,
		elevatedUntil: elevatedUntilOf(c),
		roleName,
		identity: {
			type: identityType,
			id: identityId,
			label: await identityLabel(c, authType),
			appId: identityAppId,
			envTypeId: identityEnvTypeId,
			roleId,
		},
	};
}

async function bodyOf(c: Context): Promise<Record<string, unknown>> {
	const body = await c.req.json().catch(() => null);
	if (!body || typeof body !== "object" || Array.isArray(body)) return {};
	return body as Record<string, unknown>;
}

/** Prefer the zValidator cache so the JSON body is not read twice. */
function jsonBody(c: Context): Record<string, unknown> | null {
	try {
		const valid = c.req.valid("json" as never) as unknown;
		if (valid && typeof valid === "object" && !Array.isArray(valid)) {
			return valid as Record<string, unknown>;
		}
	} catch {
		// Route did not run zValidator.
	}
	return null;
}

function remainingProxyPath(pathname: string, marker: "/anthropic" | "/model"): string | null {
	const needle = `/ai${marker}`;
	const idx = pathname.indexOf(needle);
	if (idx === -1) return null;
	const rest = pathname.slice(idx + needle.length);
	if (rest.includes("..") || rest.includes("\\") || rest.includes("://")) return null;
	if (!rest) return "/";
	return rest.startsWith("/") ? rest : `/${rest}`;
}

async function proxyPath(c: Context, marker: "/anthropic" | "/model", auth: AiProxyAuthMode) {
	const caller = await callerOf(c);
	if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
	const url = new URL(c.req.url);
	const remaining = remainingProxyPath(url.pathname, marker);
	if (remaining === null) {
		return c.json({ error: "The proxy path is not valid.", code: "invalid_proxy_path" }, 400);
	}

	const method = c.req.method.toUpperCase();
	let rawBody: ArrayBuffer | null = null;
	if (method !== "GET" && method !== "HEAD") {
		rawBody = await c.req.arrayBuffer();
	}
	let jsonBodyValue: Record<string, unknown> | null = null;
	if (rawBody && rawBody.byteLength > 0) {
		try {
			const parsed: unknown = JSON.parse(new TextDecoder().decode(rawBody));
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				jsonBodyValue = parsed as Record<string, unknown>;
			}
		} catch {
			jsonBodyValue = null;
		}
	}
	const ref = c.req.header("x-envsync-gateway")
		?? (typeof jsonBodyValue?.gateway === "string" ? jsonBodyValue.gateway : null);
	const result = await AiProxyService.proxyRequest(caller, ref, {
		method,
		remainingPath: remaining,
		search: url.search,
		requestHeaders: c.req.raw.headers,
		rawBody,
		jsonBody: jsonBodyValue,
		auth,
	});
	if (isAiChatStream(result)) {
		return c.body(result.stream, result.status as ContentfulStatusCode, result.headers);
	}
	if (isAiChatRaw(result)) {
		return c.body(result.body, result.status as ContentfulStatusCode, result.headers);
	}
	return c.json(result.body, result.status as ContentfulStatusCode);
}

function errorResponse(c: Context, error: unknown) {
	if (error instanceof ForbiddenError && error.code === "STEP_UP_REQUIRED") {
		return c.json(
			{
				error: error.message,
				code: "STEP_UP_REQUIRED",
				authorize_url: stepUpAuthorizeUrl(),
			},
			403,
		);
	}
	throw error;
}

const GROUP_BY = new Set(["model", "identity", "project", "day"]);

export class AiController {
	public static readonly listProviders = async (c: Context) => {
		return c.json({ providers: providerCatalog() });
	};

	public static readonly createGateway = async (c: Context) => {
		try {
			const caller = await callerOf(c);
			if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
			const body = jsonBody(c) ?? await bodyOf(c);
			const gateway = await AiGatewayService.create(caller as AiGatewayCaller, {
				name: String(body.name ?? ""),
				provider: String(body.provider ?? ""),
				base_url: (body.base_url ?? null) as string | null,
				auth_group: (body.auth_group ?? null) as string | null,
				step_up_required: body.step_up_required === true,
				app_id: (body.app_id ?? null) as string | null,
				allowed_models: (body.allowed_models ?? []) as string[],
				provider_key: String(body.provider_key ?? ""),
				daily_spend_cap: body.daily_spend_cap as number | string,
				prices: (body.prices ?? []) as never,
				is_default: body.is_default === true,
			});
			return c.json({ gateway }, 201);
		} catch (error) {
			return errorResponse(c, error);
		}
	};

	public static readonly listGateways = async (c: Context) => {
		const caller = await callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		await AiGatewayService.assertCanUse(caller);
		return c.json({ gateways: await AiGatewayService.list(caller.orgId) });
	};

	public static readonly getGateway = async (c: Context) => {
		const caller = await callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		await AiGatewayService.assertCanUse(caller);
		return c.json({ gateway: await AiGatewayService.get(caller.orgId, c.req.param("id")) });
	};

	public static readonly updateGateway = async (c: Context) => {
		try {
			const caller = await callerOf(c);
			if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
			const body = jsonBody(c) ?? await bodyOf(c);
			const gateway = await AiGatewayService.update(
				caller as AiGatewayCaller,
				caller.orgId,
				c.req.param("id"),
				body as never,
			);
			return c.json({ gateway });
		} catch (error) {
			return errorResponse(c, error);
		}
	};

	public static readonly deleteGateway = async (c: Context) => {
		try {
			const caller = await callerOf(c);
			if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
			await AiGatewayService.remove(caller as AiGatewayCaller, caller.orgId, c.req.param("id"));
			return c.body(null, 204);
		} catch (error) {
			return errorResponse(c, error);
		}
	};

	public static readonly listAllowlist = async (c: Context) => {
		const caller = await callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		await AiGatewayService.assertCanManage(caller);
		return c.json({ hosts: await AiGatewayService.listAllowlistHosts(caller.orgId) });
	};

	public static readonly addAllowlist = async (c: Context) => {
		try {
			const caller = await callerOf(c);
			if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
			const body = jsonBody(c) ?? await bodyOf(c);
			const done = await AiGatewayService.addAllowlistHost(
				caller as AiGatewayCaller,
				String(body.host ?? ""),
			);
			return c.json(done, 201);
		} catch (error) {
			return errorResponse(c, error);
		}
	};

	public static readonly removeAllowlist = async (c: Context) => {
		try {
			const caller = await callerOf(c);
			if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
			const host = c.req.query("host") ?? "";
			await AiGatewayService.removeAllowlistHost(caller as AiGatewayCaller, host);
			return c.body(null, 204);
		} catch (error) {
			return errorResponse(c, error);
		}
	};

	public static readonly usage = async (c: Context) => {
		const caller = await callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		await AiGatewayService.assertCanUse(caller);
		const totals = await AiUsageService.totals(caller.orgId);
		const rawGroupBy = c.req.query("group_by") ?? "";
		const groupBy = (GROUP_BY.has(rawGroupBy) ? rawGroupBy : "model") as AiUsageGroupBy;
		const groups = await AiUsageService.grouped(caller.orgId, groupBy);
		return c.json({ totals, group_by: groupBy, groups });
	};

	public static readonly usageRecords = async (c: Context) => {
		const caller = await callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		await AiGatewayService.assertCanUse(caller);
		const limit = Number(c.req.query("limit") ?? 200);
		return c.json({ records: await AiUsageService.listRecords(caller.orgId, limit) });
	};

	public static readonly chat = async (c: Context) => {
		const caller = await callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		const body = jsonBody(c) ?? await bodyOf(c);
		const ref = c.req.header("x-envsync-gateway") ?? (typeof body.gateway === "string" ? body.gateway : null);
		const result = await AiProxyService.chatCompletions(caller, ref, body);
		if (isAiChatStream(result)) {
			return c.body(result.stream, result.status as ContentfulStatusCode, result.headers);
		}
		return c.json(result.body, result.status as ContentfulStatusCode);
	};

	public static readonly anthropicProxy = async (c: Context) => {
		return proxyPath(c, "/anthropic", "anthropic");
	};

	public static readonly modelProxy = async (c: Context) => {
		return proxyPath(c, "/model", "auto");
	};

	public static readonly listPolicies = async (c: Context) => {
		const caller = await callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		await AiGatewayService.assertCanUse(caller);
		const gatewayId = c.req.query("gateway_id") ?? undefined;
		return c.json({ policies: await AiPolicyService.list(caller.orgId, gatewayId) });
	};

	public static readonly createPolicy = async (c: Context) => {
		try {
			const caller = await callerOf(c);
			if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
			const body = jsonBody(c) ?? await bodyOf(c);
			const policy = await AiPolicyService.create(caller as AiGatewayCaller, body as never);
			return c.json({ policy }, 201);
		} catch (error) {
			return errorResponse(c, error);
		}
	};

	public static readonly updatePolicy = async (c: Context) => {
		try {
			const caller = await callerOf(c);
			if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
			const body = jsonBody(c) ?? await bodyOf(c);
			const policy = await AiPolicyService.update(caller as AiGatewayCaller, c.req.param("id"), body as never);
			return c.json({ policy });
		} catch (error) {
			return errorResponse(c, error);
		}
	};

	public static readonly deletePolicy = async (c: Context) => {
		try {
			const caller = await callerOf(c);
			if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
			await AiPolicyService.remove(caller as AiGatewayCaller, c.req.param("id"));
			return c.body(null, 204);
		} catch (error) {
			return errorResponse(c, error);
		}
	};

	public static readonly listPolicyCaptures = async (c: Context) => {
		try {
			const caller = await callerOf(c);
			if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
			const limit = Number(c.req.query("limit") ?? 50);
			return c.json({
				captures: await AiPolicyService.listCaptures(caller as AiGatewayCaller, c.req.param("id"), limit),
			});
		} catch (error) {
			return errorResponse(c, error);
		}
	};
}
