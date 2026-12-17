import { randomUUID } from "node:crypto";

import { pinnedProviderFetch, safeProviderFetch, type ProviderFetchInit } from "@/helpers/provider-url";
import { DB } from "@/libs/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import {
	AiGatewayService,
	assertGatewayBaseUrlAllowed,
	callerCanUseAiGateway,
	type AiGatewayPublic,
} from "@/services/ai-gateway.service";
import { RoleService } from "@/services/role.service";

/**
 * Member workspace for a bring-your-own-key model.
 *
 * The provider key is the sealed AI gateway key. This service reads it only to
 * authorize the probe request and the reply stream. No result object, error
 * message, log line, or SSE frame receives the key. Responses carry key_hint
 * only on the probe. Stream frames carry text and message rows only.
 */

export type ByokAgentCaller = {
	userId: string;
	orgId: string;
	roleId: string;
};

export type ByokGatewayCard = {
	id: string;
	name: string;
	key_hint: string | null;
	model: string | null;
};

export type ByokProjectCard = {
	id: string;
	name: string;
};

export type ByokProbeResult = {
	status: 200 | 403 | 409 | 422 | 429 | 502;
	body: Record<string, unknown>;
};

export type ByokConversationPublic = {
	id: string;
	org_id: string;
	member_id: string;
	gateway_id: string;
	project_id: string | null;
	title: string;
	created_at: string;
	updated_at: string;
};

export type ByokMessageRole = "user" | "assistant";
export type ByokMessageStatus = "complete" | "incomplete";

export type ByokMessagePublic = {
	id: string;
	conversation_id: string;
	role: ByokMessageRole;
	body: string;
	tool_call: null;
	status: ByokMessageStatus;
	created_at: string;
};

export type ByokStreamEvent =
	| { event: "token"; text: string }
	| { event: "done"; message: ByokMessagePublic }
	| { event: "invalid_key" }
	| { event: "rate_limited" }
	| { event: "error"; code: string };

type OwnedConversation = {
	id: string;
	org_id: string;
	member_id: string;
	gateway_id: string;
	project_id: string | null;
	title: string;
	created_at: Date;
	updated_at: Date;
};

type FetchImpl = (url: string, init: ProviderFetchInit) => Promise<Response>;

let fetchImpl: FetchImpl | null = null;

/** Tests replace the upstream probe. Production uses global fetch. */
export function setByokAgentFetchForTests(next: FetchImpl | null) {
	fetchImpl = next;
}

function currentFetch(): FetchImpl {
	return fetchImpl ?? ((url, init) => fetch(url, init));
}

function toCard(gateway: AiGatewayPublic): ByokGatewayCard {
	return {
		id: gateway.id,
		name: gateway.name,
		key_hint: gateway.key_hint,
		model: gateway.allowed_models[0] ?? null,
	};
}

function forbiddenBody(): ByokProbeResult {
	return {
		status: 403,
		body: {
			error: "You do not have permission to use the AI gateway.",
			code: "ai_agent_forbidden",
		},
	};
}

function noKeyBody(
	canManage: boolean,
	gateways: ByokGatewayCard[],
	projects: ByokProjectCard[],
): ByokProbeResult {
	return {
		status: 409,
		body: {
			error: "No provider key is connected.",
			code: "no_key",
			can_manage: canManage,
			gateways,
			projects,
		},
	};
}

/** Drop a body that still contains the provider key. An empty secret is not a needle. */
function withoutSecret(result: ByokProbeResult, secret: string): ByokProbeResult {
	if (secret.length === 0) return result;
	let encoded = "";
	try {
		encoded = JSON.stringify(result.body);
	} catch {
		return {
			status: 502,
			body: { error: "The workspace could not be loaded.", code: "probe_failed" },
		};
	}
	if (!encoded.includes(secret)) return result;
	const code = typeof result.body.code === "string" ? result.body.code : "probe_failed";
	return {
		status: result.status === 200 ? 502 : result.status,
		body: { error: "The provider response could not be shown.", code },
	};
}

async function canManageGateway(roleId: string): Promise<boolean> {
	try {
		return await RoleService.checkPermission(roleId, "manage_ai_gateway");
	} catch {
		return false;
	}
}

async function listProjects(orgId: string): Promise<ByokProjectCard[]> {
	const db = await DB.getInstance();
	const rows = await db
		.selectFrom("app")
		.select(["id", "name"])
		.where("org_id", "=", orgId)
		.orderBy("name", "asc")
		.execute();
	return rows.map(row => ({ id: row.id, name: row.name }));
}

function requestedId(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

async function requireUse(caller: ByokAgentCaller): Promise<void> {
	if (await callerCanUseAiGateway(caller)) return;
	throw new ForbiddenError(
		"You do not have permission to use the AI gateway.",
		"ai_agent_forbidden",
	);
}

async function chooseGateway(orgId: string, gatewayId: unknown): Promise<AiGatewayPublic> {
	const gateways = await AiGatewayService.list(orgId);
	const requested = requestedId(gatewayId);
	if (gateways.length === 0) {
		throw new ConflictError("No provider key is connected.", "no_key");
	}
	if (requested) {
		const found = gateways.find(gateway => gateway.id === requested);
		if (!found) throw new ConflictError("No provider key is connected.", "no_key");
		return found;
	}
	if (gateways.length === 1) {
		const only = gateways[0];
		if (!only) throw new ConflictError("No provider key is connected.", "no_key");
		return only;
	}
	throw new ValidationError("gateway_id is required.", "gateway_required");
}

function titleOf(value: unknown): string {
	if (typeof value !== "string") return "New conversation";
	const text = value.trim();
	if (!text) return "New conversation";
	return text.length > 200 ? text.slice(0, 200) : text;
}

async function projectIdOf(orgId: string, value: unknown): Promise<string | null> {
	if (value === undefined || value === null || value === "") return null;
	if (typeof value !== "string") {
		throw new ValidationError("project_id is not a project of this organization.");
	}
	const db = await DB.getInstance();
	const app = await db
		.selectFrom("app")
		.select("id")
		.where("id", "=", value)
		.where("org_id", "=", orgId)
		.executeTakeFirst();
	if (!app) throw new ValidationError("project_id is not a project of this organization.");
	return app.id;
}

function modelsUrl(baseUrl: string): string {
	const trimmed = baseUrl.trim().replace(/\/+$/, "");
	return `${trimmed}/models`;
}

async function probeUpstream(orgId: string, baseUrl: string, secret: string): Promise<Response> {
	const target = await assertGatewayBaseUrlAllowed(orgId, baseUrl);
	const url = modelsUrl(target.toString());
	const hosts = await AiGatewayService.listAllowlistHosts(orgId);
	const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, "");
	const init: RequestInit = {
		method: "GET",
		headers: {
			accept: "application/json",
			authorization: `Bearer ${secret}`,
		},
		redirect: "manual",
	};
	const fetchProbe = currentFetch();
	if (hosts.includes(hostname)) {
		return pinnedProviderFetch(fetchProbe, url, init, "base URL");
	}
	return safeProviderFetch(fetchProbe, url, init, "base URL");
}

function iso(value: Date): string {
	return value.toISOString();
}

function toConversation(row: OwnedConversation): ByokConversationPublic {
	return {
		id: row.id,
		org_id: row.org_id,
		member_id: row.member_id,
		gateway_id: row.gateway_id,
		project_id: row.project_id,
		title: row.title,
		created_at: iso(row.created_at),
		updated_at: iso(row.updated_at),
	};
}

const MESSAGE_LIMIT = 16_000;
const CHAT_TAIL = "/chat/completions";

function messageText(input: Record<string, unknown>): string {
	const raw = typeof input.body === "string"
		? input.body
		: typeof input.content === "string"
			? input.content
			: "";
	const text = raw.trim();
	if (!text) throw new ValidationError("A message is required.", "message_required");
	if (text.length > MESSAGE_LIMIT) throw new ValidationError("Message is too long.", "message_too_long");
	return text;
}

/** Remove the provider key. An empty secret is not a needle. */
function stripSecret(text: string, secret: string): string {
	if (secret.length === 0 || !text.includes(secret)) return text;
	return text.split(secret).join("");
}

function completionsUrl(baseUrl: string): string {
	const trimmed = baseUrl.trim().replace(/\/+$/, "");
	if (trimmed.endsWith(CHAT_TAIL)) return trimmed;
	return `${trimmed}${CHAT_TAIL}`;
}

function roleOf(value: string): ByokMessageRole {
	return value === "assistant" ? "assistant" : "user";
}

function statusOf(value: string): ByokMessageStatus {
	return value === "incomplete" ? "incomplete" : "complete";
}

function contentOf(payload: unknown): string {
	if (!payload || typeof payload !== "object") return "";
	const choices = (payload as { choices?: unknown }).choices;
	if (!Array.isArray(choices)) return "";
	let text = "";
	for (const choice of choices) {
		if (!choice || typeof choice !== "object") continue;
		const row = choice as { delta?: { content?: unknown }; message?: { content?: unknown } };
		const content = row.delta?.content ?? row.message?.content;
		if (typeof content === "string") text += content;
	}
	return text;
}

function finishedOf(payload: unknown): boolean {
	if (!payload || typeof payload !== "object") return false;
	const choices = (payload as { choices?: unknown }).choices;
	if (!Array.isArray(choices)) return false;
	return choices.some(choice => {
		if (!choice || typeof choice !== "object") return false;
		const reason = (choice as { finish_reason?: unknown }).finish_reason;
		return typeof reason === "string" && reason.length > 0;
	});
}

type StreamPiece =
	| { kind: "token"; text: string; finished: boolean }
	| { kind: "done" };

function pieceFrom(raw: string, secret: string): StreamPiece | null {
	const data: string[] = [];
	for (const line of raw.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith(":")) continue;
		if (trimmed.startsWith("data:")) data.push(trimmed.slice("data:".length).trim());
	}
	if (data.length === 0) return null;
	const payload = data.join("\n");
	if (payload === "[DONE]") return { kind: "done" };
	try {
		const json: unknown = JSON.parse(payload);
		return {
			kind: "token",
			text: stripSecret(contentOf(json), secret),
			finished: finishedOf(json),
		};
	} catch {
		return null;
	}
}

function takePieces(buffer: string, secret: string): { pieces: StreamPiece[]; rest: string } {
	const normalized = buffer.replace(/\r\n/g, "\n");
	const pieces: StreamPiece[] = [];
	let rest = normalized;
	let mark = rest.indexOf("\n\n");
	while (mark !== -1) {
		const raw = rest.slice(0, mark);
		rest = rest.slice(mark + 2);
		const piece = pieceFrom(raw, secret);
		if (piece) pieces.push(piece);
		mark = rest.indexOf("\n\n");
	}
	return { pieces, rest };
}

async function* readPieces(response: Response, secret: string): AsyncGenerator<StreamPiece | { kind: "drop" }> {
	const body = response.body;
	if (!body) {
		yield { kind: "drop" };
		return;
	}
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	try {
		for (;;) {
			let next: Awaited<ReturnType<typeof reader.read>>;
			try {
				next = await reader.read();
			} catch {
				const pending = takePieces(buffer, secret);
				for (const piece of pending.pieces) yield piece;
				yield { kind: "drop" };
				return;
			}
			if (next.done) {
				buffer += decoder.decode();
				const pending = takePieces(buffer, secret);
				for (const piece of pending.pieces) yield piece;
				if (pending.rest.trim()) {
					const tail = pieceFrom(pending.rest, secret);
					if (tail) yield tail;
					else yield { kind: "drop" };
				}
				return;
			}
			buffer += decoder.decode(next.value, { stream: true });
			const pending = takePieces(buffer, secret);
			buffer = pending.rest;
			for (const piece of pending.pieces) yield piece;
		}
	} finally {
		try {
			reader.releaseLock();
		} catch {
			// cancel() may already have released the reader.
		}
	}
}

async function requireOwned(caller: ByokAgentCaller, conversationId: string): Promise<OwnedConversation> {
	const id = conversationId.trim();
	if (!id) throw new NotFoundError("Conversation");
	const db = await DB.getInstance();
	const row = await db
		.selectFrom("byok_conversation")
		.select(["id", "org_id", "member_id", "gateway_id", "project_id", "title", "created_at", "updated_at"])
		.where("id", "=", id)
		.where("org_id", "=", caller.orgId)
		.where("member_id", "=", caller.userId)
		.executeTakeFirst();
	if (!row) throw new NotFoundError("Conversation");
	return row;
}

async function insertMessage(input: {
	conversationId: string;
	role: ByokMessageRole;
	body: string;
	status: ByokMessageStatus;
}): Promise<ByokMessagePublic> {
	const db = await DB.getInstance();
	const now = new Date();
	const id = randomUUID();
	await db
		.insertInto("byok_message")
		.values({
			id,
			conversation_id: input.conversationId,
			role: input.role,
			body: input.body,
			tool_call: null,
			status: input.status,
			created_at: now,
		})
		.execute();
	await db
		.updateTable("byok_conversation")
		.set({ updated_at: now })
		.where("id", "=", input.conversationId)
		.execute();
	return {
		id,
		conversation_id: input.conversationId,
		role: input.role,
		body: input.body,
		tool_call: null,
		status: input.status,
		created_at: now.toISOString(),
	};
}

async function listMessages(conversationId: string): Promise<ByokMessagePublic[]> {
	const db = await DB.getInstance();
	const rows = await db
		.selectFrom("byok_message")
		.select(["id", "conversation_id", "role", "body", "status", "created_at"])
		.where("conversation_id", "=", conversationId)
		.orderBy("created_at", "asc")
		.orderBy("id", "asc")
		.execute();
	return rows.map(row => ({
		id: row.id,
		conversation_id: row.conversation_id,
		role: roleOf(row.role),
		body: row.body,
		tool_call: null,
		status: statusOf(row.status),
		created_at: iso(row.created_at),
	}));
}

async function postChat(orgId: string, baseUrl: string, secret: string, payload: unknown): Promise<Response> {
	const target = await assertGatewayBaseUrlAllowed(orgId, baseUrl);
	const url = completionsUrl(target.toString());
	const hosts = await AiGatewayService.listAllowlistHosts(orgId);
	const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, "");
	const init: RequestInit = {
		method: "POST",
		headers: {
			accept: "text/event-stream",
			"content-type": "application/json",
			authorization: `Bearer ${secret}`,
		},
		body: JSON.stringify(payload),
		redirect: "manual",
	};
	const fetchChat = currentFetch();
	if (hosts.includes(hostname)) {
		return pinnedProviderFetch(fetchChat, url, init, "base URL");
	}
	return safeProviderFetch(fetchChat, url, init, "base URL");
}

async function* streamReply(input: {
	orgId: string;
	baseUrl: string;
	secret: string;
	model: string;
	messages: Array<{ role: ByokMessageRole; content: string }>;
	conversationId: string;
}): AsyncGenerator<ByokStreamEvent> {
	const secret = input.secret;
	let response: Response;
	try {
		response = await postChat(input.orgId, input.baseUrl, secret, {
			model: input.model,
			stream: true,
			messages: input.messages,
		});
	} catch {
		yield { event: "error", code: "stream_failed" };
		return;
	}

	const status = response.status;
	if (status === 401 || status === 429 || status < 200 || status >= 300) {
		await response.body?.cancel().catch(() => undefined);
		if (status === 401) yield { event: "invalid_key" };
		else if (status === 429) yield { event: "rate_limited" };
		else yield { event: "error", code: "stream_failed" };
		return;
	}

	let assembled = "";
	let finished = false;
	try {
		for await (const piece of readPieces(response, secret)) {
			if (piece.kind === "drop") break;
			if (piece.kind === "done") {
				finished = true;
				break;
			}
			const text = stripSecret(piece.text, secret);
			if (text) {
				assembled += text;
				yield { event: "token", text };
			}
			if (piece.finished) finished = true;
		}
	} catch {
		// A failed read keeps whatever text already arrived. No error text is forwarded.
	}

	if (!finished) {
		if (assembled.length > 0) {
			await insertMessage({
				conversationId: input.conversationId,
				role: "assistant",
				body: stripSecret(assembled, secret),
				status: "incomplete",
			});
			yield { event: "error", code: "incomplete" };
			return;
		}
		yield { event: "error", code: "stream_failed" };
		return;
	}

	const message = await insertMessage({
		conversationId: input.conversationId,
		role: "assistant",
		body: stripSecret(assembled, secret),
		status: "complete",
	});
	yield { event: "done", message };
}

export class ByokAgentService {
	public static async probe(caller: ByokAgentCaller, input: { gateway_id?: unknown }): Promise<ByokProbeResult> {
		try {
			return await this.probeChecked(caller, input.gateway_id);
		} catch {
			// Never forward error.message: a decrypt failure can mention key material.
			return {
				status: 502,
				body: { error: "The workspace could not be loaded.", code: "probe_failed" },
			};
		}
	}

	private static async probeChecked(caller: ByokAgentCaller, gatewayId: unknown): Promise<ByokProbeResult> {
		// Permission before any key read and before any upstream call.
		if (!(await callerCanUseAiGateway(caller))) return forbiddenBody();

		const manageable = await canManageGateway(caller.roleId);
		const projects = await listProjects(caller.orgId);
		const gateways = await AiGatewayService.list(caller.orgId);
		const cards = gateways.map(toCard);
		const requested = requestedId(gatewayId);

		let chosen: AiGatewayPublic | undefined;
		if (requested) {
			chosen = gateways.find(gateway => gateway.id === requested);
			if (!chosen) return noKeyBody(manageable, cards, projects);
		} else if (gateways.length === 1) {
			chosen = gateways[0];
		} else if (gateways.length === 0) {
			return noKeyBody(manageable, cards, projects);
		} else {
			return {
				status: 200,
				body: {
					ok: false,
					code: "select_gateway",
					can_manage: manageable,
					gateways: cards,
					projects,
				},
			};
		}
		if (!chosen) return noKeyBody(manageable, cards, projects);

		let secret = "";
		try {
			secret = await AiGatewayService.readProviderKey(caller.orgId, chosen.id);
		} catch {
			return noKeyBody(manageable, cards, projects);
		}
		if (!secret.trim()) return noKeyBody(manageable, cards, projects);

		const response = await probeUpstream(caller.orgId, chosen.base_url ?? "", secret);
		const status = response.status;
		await response.body?.cancel().catch(() => undefined);

		const card = toCard(chosen);
		let result: ByokProbeResult;
		if (status === 401) {
			result = {
				status: 422,
				body: {
					error: "The provider key was rejected.",
					code: "invalid_key",
					can_manage: manageable,
					gateway: card,
					gateways: cards,
					projects,
				},
			};
		} else if (status === 429) {
			result = {
				status: 429,
				body: {
					error: "The provider is rate limiting requests.",
					code: "rate_limited",
					can_manage: manageable,
					gateway: card,
					gateways: cards,
					projects,
				},
			};
		} else if (status >= 200 && status < 300) {
			result = {
				status: 200,
				body: {
					ok: true,
					code: "ok",
					can_manage: manageable,
					gateway: card,
					gateways: cards,
					projects,
				},
			};
		} else {
			result = {
				status: 502,
				body: {
					error: "The workspace could not be loaded.",
					code: "probe_failed",
					can_manage: manageable,
					gateways: cards,
					projects,
				},
			};
		}
		return withoutSecret(result, secret);
	}

	public static async context(caller: ByokAgentCaller): Promise<Record<string, unknown>> {
		await requireUse(caller);
		const [manageable, projects, gateways] = await Promise.all([
			canManageGateway(caller.roleId),
			listProjects(caller.orgId),
			AiGatewayService.list(caller.orgId),
		]);
		return {
			can_manage: manageable,
			gateways: gateways.map(toCard),
			projects,
		};
	}

	public static async listConversations(caller: ByokAgentCaller): Promise<ByokConversationPublic[]> {
		await requireUse(caller);
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("byok_conversation")
			.select(["id", "org_id", "member_id", "gateway_id", "project_id", "title", "created_at", "updated_at"])
			.where("org_id", "=", caller.orgId)
			.where("member_id", "=", caller.userId)
			.orderBy("updated_at", "desc")
			.execute();
		return rows.map(row => toConversation(row));
	}

	public static async getConversation(
		caller: ByokAgentCaller,
		conversationId: string,
	): Promise<{ conversation: ByokConversationPublic; messages: ByokMessagePublic[] }> {
		const conversation = await requireOwned(caller, conversationId);
		await requireUse(caller);
		return {
			conversation: toConversation(conversation),
			messages: await listMessages(conversation.id),
		};
	}

	/**
	 * Own the conversation, store the user turn, then stream the reply.
	 * The generator attaches the provider key only on the upstream request.
	 */
	public static async openStream(
		caller: ByokAgentCaller,
		conversationId: string,
		input: Record<string, unknown>,
	): Promise<AsyncGenerator<ByokStreamEvent, void, void>> {
		const conversation = await requireOwned(caller, conversationId);
		await requireUse(caller);
		const text = messageText(input);
		const gateways = await AiGatewayService.list(caller.orgId);
		const gateway = gateways.find(item => item.id === conversation.gateway_id);
		if (!gateway?.base_url) throw new ConflictError("No provider key is connected.", "no_key");
		const model = gateway.allowed_models.find(item => item.trim().length > 0) ?? "";
		if (!model) throw new ValidationError("No model is configured.", "model_required");

		let secret = "";
		try {
			secret = await AiGatewayService.readProviderKey(caller.orgId, gateway.id);
		} catch {
			throw new ConflictError("No provider key is connected.", "no_key");
		}
		if (!secret.trim()) throw new ConflictError("No provider key is connected.", "no_key");

		const prior = await listMessages(conversation.id);
		const user = await insertMessage({
			conversationId: conversation.id,
			role: "user",
			body: text,
			status: "complete",
		});
		const messages = [...prior, user].slice(-40).map(message => ({
			role: message.role,
			content: stripSecret(message.body, secret),
		}));
		return streamReply({
			orgId: caller.orgId,
			baseUrl: gateway.base_url,
			secret,
			model,
			messages,
			conversationId: conversation.id,
		});
	}

	public static async createConversation(
		caller: ByokAgentCaller,
		input: { title?: unknown; gateway_id?: unknown; project_id?: unknown },
	): Promise<ByokConversationPublic> {
		await requireUse(caller);
		const gateway = await chooseGateway(caller.orgId, input.gateway_id);
		const projectId = await projectIdOf(caller.orgId, input.project_id);
		const title = titleOf(input.title);
		const db = await DB.getInstance();
		const now = new Date();
		const id = randomUUID();
		await db
			.insertInto("byok_conversation")
			.values({
				id,
				org_id: caller.orgId,
				member_id: caller.userId,
				gateway_id: gateway.id,
				project_id: projectId,
				title,
				created_at: now,
				updated_at: now,
			})
			.execute();
		return {
			id,
			org_id: caller.orgId,
			member_id: caller.userId,
			gateway_id: gateway.id,
			project_id: projectId,
			title,
			created_at: now.toISOString(),
			updated_at: now.toISOString(),
		};
	}
}
