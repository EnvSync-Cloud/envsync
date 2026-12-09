import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { DB } from "@/libs/db";
import { RoleService } from "@/services/role.service";
import { BrokerService } from "@/services/broker/broker.service";

function actor(c: Context) {
	const orgId = c.get("org_id");
	const roleId = c.get("role_id");
	const userId = c.get("user_id");
	if (typeof orgId !== "string" || typeof roleId !== "string" || typeof userId !== "string") return null;
	return { orgId, roleId, userId };
}

async function canManage(roleId: string) {
	try {
		return await RoleService.checkPermission(roleId, "can_manage_agent_dcr");
	} catch {
		return false;
	}
}

async function canOpenSession(roleId: string) {
	try {
		return await RoleService.checkPermission(roleId, "can_edit")
			|| await RoleService.checkPermission(roleId, "can_manage_agent_dcr");
	} catch {
		return false;
	}
}

async function readBody(c: Context) {
	try {
		const body = await c.req.json();
		if (!body || typeof body !== "object" || Array.isArray(body)) return {};
		return body as Record<string, unknown>;
	} catch {
		return {};
	}
}

function bearer(c: Context) {
	const match = /^Bearer\s+(\S+)/i.exec(c.req.header("Authorization") ?? "");
	return match?.[1] ?? "";
}

export class AiController {
	public static readonly createProvider = async (c: Context) => {
		const current = actor(c);
		if (!current) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		if (!await canManage(current.roleId)) {
			return c.json({ error: "Only a manager can connect a provider", code: "AI_PROVIDER_FORBIDDEN" }, 403);
		}
		const body = await readBody(c);
		body.kind = "ai";
		const created = await BrokerService.createService({
			orgId: current.orgId,
			userId: current.userId,
			body,
		});
		if (!created.ok) return c.json({ error: created.error, code: created.code }, created.status);
		return c.json(created.service, 201);
	};

	public static readonly listProviders = async (c: Context) => {
		const current = actor(c);
		if (!current) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		return c.json({ providers: await BrokerService.listServices(current.orgId, "ai") });
	};

	public static readonly createSession = async (c: Context) => {
		const current = actor(c);
		if (!current) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		if (!await canOpenSession(current.roleId)) {
			return c.json({ error: "You cannot open a gateway session", code: "AI_SESSION_FORBIDDEN" }, 403);
		}
		const db = await DB.getInstance();
		const user = await db.selectFrom("users").select(["full_name", "email"]).where("id", "=", current.userId).executeTakeFirst();
		const created = await BrokerService.createSession({
			orgId: current.orgId,
			userId: current.userId,
			actorLabel: user?.full_name || user?.email || "member",
			body: await readBody(c),
		});
		if (!created.ok) return c.json({ error: created.error, code: created.code }, created.status);
		return c.json({
			...created,
			gateway: "/api/ai/v1/chat/completions",
		}, 201);
	};

	public static readonly usage = async (c: Context) => {
		const current = actor(c);
		if (!current) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		return c.json(await BrokerService.usage(current.orgId, "ai"));
	};

	public static readonly accessLogs = async (c: Context) => {
		const current = actor(c);
		if (!current) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		if (c.req.query("view") === "sessions") {
			return c.json({ view: "sessions", sessions: await BrokerService.sessions(current.orgId, "ai") });
		}
		return c.json({ view: "requests", requests: await BrokerService.listCalls(current.orgId, 100, "ai") });
	};

	public static readonly chat = async (c: Context) => {
		const body = await readBody(c);
		const provider = c.req.header("x-envsync-provider") ?? "";
		const model = typeof body.model === "string" ? body.model : "";
		const result = await BrokerService.call({
			token: bearer(c),
			kind: "ai",
			pathOverride: "/chat/completions",
			model,
			body: {
				provider,
				service_id: provider,
				body,
			},
		});
		if (result.status === 200) {
			const payload = result.body as { upstream_status?: number; body?: unknown };
			const status = (payload.upstream_status ?? 200) as ContentfulStatusCode;
			return c.json(payload.body ?? {}, status);
		}
		return c.json(result.body, result.status);
	};
}
