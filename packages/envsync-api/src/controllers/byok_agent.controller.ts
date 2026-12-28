import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { ForbiddenError } from "@/libs/errors";
import { stepUpAuthorizeUrl } from "@/services/access-tree.service";
import { ByokAgentService, type ByokAgentCaller, type ByokStreamEvent } from "@/services/byok-agent.service";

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

function callerOf(c: Context): ByokAgentCaller | null {
	const userId = text(c.get("user_id"));
	const orgId = text(c.get("org_id"));
	const roleId = text(c.get("role_id"));
	if (!userId || !orgId || !roleId) return null;
	return {
		userId,
		orgId,
		roleId,
		roleName: text(c.get("role_name")),
		elevatedUntil: elevatedUntilOf(c),
	};
}

async function bodyOf(c: Context): Promise<Record<string, unknown>> {
	try {
		const valid = c.req.valid("json" as never) as unknown;
		if (valid && typeof valid === "object" && !Array.isArray(valid)) {
			return valid as Record<string, unknown>;
		}
	} catch {
		// Route did not run zValidator.
	}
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

	public static readonly getConversation = async (c: Context) => {
		const caller = callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		const detail = await ByokAgentService.getConversation(caller, c.req.param("id"));
		return c.json(detail);
	};

	public static readonly deleteConversation = async (c: Context) => {
		const caller = callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		await ByokAgentService.removeConversation(caller, c.req.param("id"));
		return c.body(null, 204);
	};

	public static readonly pinProject = async (c: Context) => {
		const caller = callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		const body = await bodyOf(c);
		const conversation = await ByokAgentService.pinProject(caller, c.req.param("id"), {
			project_id: body.project_id,
		});
		return c.json({ conversation });
	};

	public static readonly postMessage = async (c: Context) => {
		const caller = callerOf(c);
		if (!caller) return c.json({ error: "Authentication failed", code: "AUTH_INVALID" }, 401);
		const body = await bodyOf(c);
		const abort = new AbortController();
		let events: AsyncGenerator<ByokStreamEvent, void, void>;
		try {
			events = await ByokAgentService.openStream(caller, c.req.param("id"), body, abort.signal);
		} catch (error) {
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
		const encoder = new TextEncoder();
		const stream = new ReadableStream<Uint8Array>({
			async start(controller) {
				try {
					for await (const event of events) {
						try {
							controller.enqueue(encoder.encode(encodeSse(event)));
						} catch {
							// The client is gone. Keep pulling so the generator can store the partial reply.
							abort.abort();
						}
					}
				} catch {
					abort.abort();
					try {
						controller.enqueue(encoder.encode(encodeSse({ event: "error", code: "stream_failed" })));
					} catch {
						// The response is already closed.
					}
				} finally {
					try {
						controller.close();
					} catch {
						// The consumer already closed the stream.
					}
				}
			},
			cancel() {
				abort.abort();
			},
		});
		return c.body(stream, 200, {
			"content-type": "text/event-stream; charset=utf-8",
			"cache-control": "no-cache, no-transform",
			"x-accel-buffering": "no",
		});
	};
}

function encodeSse(event: ByokStreamEvent): string {
	let data: Record<string, unknown>;
	if (event.event === "token") data = { text: event.text };
	else if (event.event === "tool") data = { tool: event.tool };
	else if (event.event === "done") data = { message: event.message };
	else if (event.event === "error") data = { code: event.code };
	else data = { code: event.event };
	return `event: ${event.event}\ndata: ${JSON.stringify(data)}\n\n`;
}
