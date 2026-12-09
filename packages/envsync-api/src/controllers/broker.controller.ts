import type { Context } from "hono";

import { RoleService } from "@/services/role.service";
import { BrokerService } from "@/services/broker/broker.service";
import { DB } from "@/libs/db";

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
	const header = c.req.header("Authorization") ?? "";
	const match = /^Bearer\s+(\S+)/i.exec(header);
	return match?.[1] ?? "";
}

export class BrokerController {
	public static readonly createService = async (c: Context) => {
		const current = actor(c);
		if (!current) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		if (!await canManage(current.roleId)) {
			return c.json({ error: "Only a manager can add a service", code: "BROKER_FORBIDDEN" }, 403);
		}
		const created = await BrokerService.createService({
			orgId: current.orgId,
			userId: current.userId,
			body: await readBody(c),
		});
		if (!created.ok) return c.json({ error: created.error, code: created.code }, created.status);
		return c.json(created.service, 201);
	};

	public static readonly listServices = async (c: Context) => {
		const current = actor(c);
		if (!current) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		const kind = c.req.query("kind");
		const services = await BrokerService.listServices(
			current.orgId,
			kind === "ai" || kind === "http" ? kind : undefined,
		);
		return c.json({ services });
	};

	public static readonly createSession = async (c: Context) => {
		const current = actor(c);
		if (!current) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		if (!await canOpenSession(current.roleId)) {
			return c.json({ error: "You cannot open a broker session", code: "BROKER_FORBIDDEN" }, 403);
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
			call: "/api/broker/call",
			gateway: "/api/ai/v1/chat/completions",
		}, 201);
	};

	public static readonly confirmStepUp = async (c: Context) => {
		const current = actor(c);
		if (!current) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		if (!await canManage(current.roleId)) {
			return c.json({ error: "Only a manager can confirm step-up", code: "BROKER_FORBIDDEN" }, 403);
		}
		const confirmed = await BrokerService.confirmStepUp({
			orgId: current.orgId,
			sessionId: c.req.param("id"),
		});
		if (!confirmed.ok) return c.json({ error: confirmed.error, code: confirmed.code }, confirmed.status);
		return c.json(confirmed);
	};

	public static readonly call = async (c: Context) => {
		const result = await BrokerService.call({
			token: bearer(c),
			body: await readBody(c),
			kind: "http",
		});
		return c.json(result.body, result.status);
	};
}
