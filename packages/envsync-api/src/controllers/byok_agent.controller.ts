import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { ByokAgentService, type ByokAgentCaller } from "@/services/byok-agent.service";

function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function callerOf(c: Context): ByokAgentCaller | null {
	const userId = text(c.get("user_id"));
	const orgId = text(c.get("org_id"));
	const roleId = text(c.get("role_id"));
	if (!userId || !orgId || !roleId) return null;
	return { userId, orgId, roleId };
}

async function bodyOf(c: Context): Promise<Record<string, unknown>> {
	const body = await c.req.json().catch(() => null);
	if (!body || typeof body !== "object" || Array.isArray(body)) return {};
	return body as Record<string, unknown>;
}

export class ByokAgentController {
	public static readonly probe = async (c: Context) => {
		const caller = callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		const body = await bodyOf(c);
		const result = await ByokAgentService.probe(caller, { gateway_id: body.gateway_id });
		return c.json(result.body, result.status as ContentfulStatusCode);
	};

	public static readonly context = async (c: Context) => {
		const caller = callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		return c.json(await ByokAgentService.context(caller));
	};

	public static readonly listConversations = async (c: Context) => {
		const caller = callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		return c.json({ conversations: await ByokAgentService.listConversations(caller) });
	};

	public static readonly createConversation = async (c: Context) => {
		const caller = callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		const body = await bodyOf(c);
		const conversation = await ByokAgentService.createConversation(caller, {
			title: body.title,
			gateway_id: body.gateway_id,
			project_id: body.project_id,
		});
		return c.json({ conversation }, 201);
	};
}
