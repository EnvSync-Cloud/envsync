import type { Context, MiddlewareHandler, Next } from "hono";

import { ServiceTokenService } from "@/services/service_token.service";

function collectKeys(body: Record<string, unknown>, paramKey?: string): string[] {
	const keys: string[] = [];
	if (paramKey) keys.push(paramKey);
	if (typeof body.key === "string") keys.push(body.key);

	if (Array.isArray(body.keys)) {
		for (const key of body.keys) {
			if (typeof key === "string") keys.push(key);
		}
	}

	for (const field of ["envs", "secrets"] as const) {
		const items = body[field];
		if (!Array.isArray(items)) continue;
		for (const item of items) {
			if (item && typeof item === "object" && typeof (item as { key?: unknown }).key === "string") {
				keys.push((item as { key: string }).key);
			}
		}
	}

	return keys;
}

const WRITE_METHODS = new Set(["PUT", "PATCH", "DELETE"]);
const RESOURCE_PREFIX = /^\/api\/(?:env|secret)(?=\/|$)/;
/** Machine identities call the AI gateway directly (Cut 14 Dec, Item 3). */
const AI_GATEWAY_COMPLETIONS = /^\/api\/ai\/v1\/chat\/completions$/;
const WRITE_TAILS = [/^\/single(?:\/|$)/, /^\/batch(?:\/|$)/, /^\/rollback(?:\/|$)/, /^\/delete(?:\/|$)/];
const KEYLESS_READ_TAILS = [/^\/history(?:\/|$)/, /^\/pit(?:\/|$)/, /^\/timestamp(?:\/|$)/, /^\/diff(?:\/|$)/];
const ALLOWED_TAILS = [
	/^\/?$/,
	/^\/export(?:\/|$)/,
	/^\/reveal(?:\/|$)/,
	/^\/i(?:\/|$)/,
	/^\/single(?:\/|$)/,
	/^\/batch(?:\/|$)/,
	/^\/history(?:\/|$)/,
	/^\/pit(?:\/|$)/,
	/^\/timestamp(?:\/|$)/,
	/^\/diff(?:\/|$)/,
	/^\/timeline(?:\/|$)/,
	/^\/rollback(?:\/|$)/,
];

function resourceTail(path: string): string {
	return path.replace(RESOURCE_PREFIX, "").split("?")[0] || "/";
}

export function classifyServiceTokenOp(method: string, path: string) {
	const tail = resourceTail(path);
	if (!RESOURCE_PREFIX.test(path) || !ALLOWED_TAILS.some(pattern => pattern.test(tail))) {
		return { permission: "unknown" as const, allowKeyless: false };
	}

	if (WRITE_METHODS.has(method.toUpperCase())) {
		return { permission: "write" as const, allowKeyless: false };
	}

	const write = WRITE_TAILS.some(pattern => pattern.test(tail));
	const keylessRead = KEYLESS_READ_TAILS.some(pattern => pattern.test(tail));
	return {
		permission: write ? ("write" as const) : ("read" as const),
		allowKeyless: !write && !keylessRead,
	};
}

export function isServiceTokenAllowedPath(path: string): boolean {
	if (AI_GATEWAY_COMPLETIONS.test(path.split("?")[0] || "")) return true;
	return classifyServiceTokenOp("GET", path).permission !== "unknown";
}

export const serviceTokenScopeMiddleware = (): MiddlewareHandler => {
	return async (ctx: Context, next: Next) => {
		const token = ctx.get("service_token") as
			| {
					app_id: string | null;
					env_type_id?: string | null;
					permissions: Record<string, boolean>;
					scopes?: unknown;
			  }
			| undefined;

		if (!token) {
			await next();
			return;
		}

		let body: Record<string, unknown> = {};
		try {
			const parsed = await ctx.req.raw.clone().json();
			if (parsed && typeof parsed === "object") {
				body = parsed as Record<string, unknown>;
			}
		} catch {
			// GET-style routes may have no JSON body
		}

		const appId = typeof body.app_id === "string" ? body.app_id : ctx.req.param("app_id");
		const envTypeId =
			typeof body.env_type_id === "string" ? body.env_type_id : ctx.req.param("env_type_id");
		const pathKeyMatch = ctx.req.path.match(/\/i\/(.+)$/);
		const pathKey = pathKeyMatch ? decodeURIComponent(pathKeyMatch[1]) : undefined;
		const keys = collectKeys(body, ctx.req.param("key") ?? pathKey);
		const op = classifyServiceTokenOp(ctx.req.method, ctx.req.path);
		if (op.permission === "unknown") {
			return ctx.json({ error: "Service tokens cannot access this route", code: "SERVICE_TOKEN_ROUTE_DENIED" }, 403);
		}

		const denied = ServiceTokenService.getScopeDenial(token, {
			appId,
			envTypeId,
			paths: keys,
			permission: op.permission,
			allowKeyless: op.allowKeyless,
		});

		if (denied) {
			return ctx.json({ error: denied, code: "SERVICE_TOKEN_SCOPE_DENIED" }, 403);
		}

		await next();
	};
};
