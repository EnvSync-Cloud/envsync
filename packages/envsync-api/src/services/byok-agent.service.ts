import { randomUUID } from "node:crypto";

import { sql } from "kysely";

import { pinnedProviderFetch, safeProviderFetch, type ProviderFetchInit } from "@/helpers/provider-url";
import { DB } from "@/libs/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import {
	AiGatewayService,
	assertGatewayBaseUrlAllowed,
	callerCanUseAiGateway,
	type AiGatewayPublic,
} from "@/services/ai-gateway.service";
import { AiUsageService, estimateCost } from "@/services/ai-usage.service";
import { RoleService } from "@/services/role.service";
import {
	absorbToolDeltas,
	publicToolCall,
	publicToolCallFromStored,
	READ_ONLY_TOOLS,
	runningToolCard,
	runReadOnlyTool,
	toolDeltasOf,
	type ByokToolCard,
	type ByokToolDelta,
} from "@/services/byok-agent-tools";

/**
 * Member workspace for a bring-your-own-key model.
 *
 * The provider key is the sealed AI gateway key. This service reads it only to
 * authorize the probe request and the reply stream. No result object, error
 * message, log line, or SSE frame receives the key. Responses carry key_hint
 * only on the probe. Stream frames carry text, read-only project cards, and
 * message rows. A project card has a name, an id, and environment names.
 */

export type ByokAgentCaller = {
	userId: string;
	orgId: string;
	roleId: string;
	/** Role name compared with the gateway auth group. Case is ignored. */
	roleName: string;
	/** Set when the verified token carries a live elevated_until claim. */
	elevatedUntil?: Date | null;
};

export type ByokGatewayCard = {
	id: string;
	name: string;
	key_hint: string | null;
	model: string | null;
	allowed_models: string[];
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
	gateway_id: string | null;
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
	tool_call: ByokToolCard | ByokToolCard[] | null;
	status: ByokMessageStatus;
	created_at: string;
};

export type ByokStreamEvent =
	| { event: "token"; text: string }
	| { event: "tool"; tool: ByokToolCard }
	| { event: "done"; message: ByokMessagePublic }
	| { event: "invalid_key" }
	| { event: "rate_limited" }
	| { event: "error"; code: string };

type OwnedConversation = {
	id: string;
	org_id: string;
	member_id: string;
	gateway_id: string | null;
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
		allowed_models: gateway.allowed_models,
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

/**
 * Longest suffix of `text` that is a proper prefix of `secret`.
 * A full match is not held; the caller strips complete copies first.
 */
function suffixPrefixLength(text: string, secret: string): number {
	const max = Math.min(secret.length - 1, text.length);
	for (let size = max; size > 0; size -= 1) {
		if (secret.startsWith(text.slice(text.length - size))) return size;
	}
	return 0;
}

/**
 * Redact the provider key across fragment boundaries.
 * Text that could still complete the key stays held until a later fragment or flush.
 */
function createSecretRedactor(secret: string) {
	let hold = "";
	return {
		push(chunk: string): string {
			if (secret.length === 0) return chunk;
			const combined = hold + chunk;
			const stripped = combined.includes(secret) ? combined.split(secret).join("") : combined;
			const keep = suffixPrefixLength(stripped, secret);
			hold = stripped.slice(stripped.length - keep);
			return stripped.slice(0, stripped.length - keep);
		},
		flush(): string {
			const out = hold;
			hold = "";
			return out;
		},
	};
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
	| {
		kind: "token";
		text: string;
		finished: boolean;
		usage: { input: number; output: number } | null;
		tools: ByokToolDelta[];
	}
	| { kind: "done" };

/** Pending SSE input larger than this is rejected instead of buffered without a bound. */
export const MAX_PENDING_SSE_CHARS = 64 * 1024;

/** Assembled assistant text. The proxy drops upstream bodies past this size. */
export const MAX_ASSEMBLED_CHARS = 1024 * 1024;

/**
 * Charge when the provider never sends a usage object.
 * Mirrors the non-streaming proxy: an unreadable body bills the daily cap,
 * and an unreadable cap bills the numeric(18, 6) maximum.
 */
function costWhenUsageMissing(capRaw: string | number | null | undefined): string {
	const capNumber = Number(capRaw);
	if (Number.isFinite(capNumber) && capNumber > 0) return capNumber.toFixed(6);
	return "999999999999.000000";
}

function takeAssembled(current: string, extra: string): { next: string; accepted: string; capped: boolean } {
	if (extra.length === 0) return { next: current, accepted: "", capped: false };
	const room = MAX_ASSEMBLED_CHARS - current.length;
	if (room <= 0) return { next: current, accepted: "", capped: true };
	if (extra.length <= room) return { next: current + extra, accepted: extra, capped: false };
	const accepted = extra.slice(0, room);
	return { next: current + accepted, accepted, capped: true };
}

function usageOf(payload: unknown): { input: number; output: number } | null {
	if (!payload || typeof payload !== "object") return null;
	const usage = (payload as { usage?: unknown }).usage;
	if (!usage || typeof usage !== "object") return null;
	const row = usage as { prompt_tokens?: unknown; input_tokens?: unknown; completion_tokens?: unknown; output_tokens?: unknown };
	const input = Number(row.prompt_tokens ?? row.input_tokens ?? 0);
	const output = Number(row.completion_tokens ?? row.output_tokens ?? 0);
	return {
		input: Number.isFinite(input) && input > 0 ? input : 0,
		output: Number.isFinite(output) && output > 0 ? output : 0,
	};
}

function pieceFrom(raw: string): StreamPiece | null {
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
			text: contentOf(json),
			finished: finishedOf(json),
			usage: usageOf(json),
			tools: toolDeltasOf(json),
		};
	} catch {
		return null;
	}
}

function takePieces(buffer: string): { pieces: StreamPiece[]; rest: string; overflow: boolean } {
	const normalized = buffer.replace(/\r\n/g, "\n");
	const pieces: StreamPiece[] = [];
	let rest = normalized;
	let mark = rest.indexOf("\n\n");
	while (mark !== -1) {
		const raw = rest.slice(0, mark);
		if (raw.length > MAX_PENDING_SSE_CHARS) return { pieces, rest, overflow: true };
		rest = rest.slice(mark + 2);
		const piece = pieceFrom(raw);
		if (piece) pieces.push(piece);
		mark = rest.indexOf("\n\n");
	}
	if (rest.length > MAX_PENDING_SSE_CHARS) return { pieces, rest, overflow: true };
	return { pieces, rest, overflow: false };
}

/**
 * Pull complete frames out of `chunk` without appending an unterminated frame
 * past {@link MAX_PENDING_SSE_CHARS}. A socket read bigger than that cap is
 * accepted only while its frames finish inside the cap.
 */
function absorbSse(buffer: string, chunk: string): { pieces: StreamPiece[]; rest: string; overflow: boolean } {
	const pieces: StreamPiece[] = [];
	let pending = buffer;
	let incoming = chunk;
	while (incoming.length > 0) {
		if (pending.length > MAX_PENDING_SSE_CHARS) {
			return { pieces, rest: "", overflow: true };
		}
		const room = MAX_PENDING_SSE_CHARS - pending.length;
		if (room >= incoming.length) {
			const parsed = takePieces(pending + incoming);
			return {
				pieces: pieces.concat(parsed.pieces),
				rest: parsed.overflow ? "" : parsed.rest,
				overflow: parsed.overflow,
			};
		}
		// Four extra characters cover a `\r\n\r\n` delimiter that finishes a
		// legal frame sitting exactly on the cap. Content past the cap is not kept.
		const take = Math.min(incoming.length, room + 4);
		if (take <= 0) return { pieces, rest: "", overflow: true };
		const window = pending + incoming.slice(0, take);
		const parsed = takePieces(window);
		if (parsed.overflow) {
			return { pieces: pieces.concat(parsed.pieces), rest: "", overflow: true };
		}
		const consumed = window.length - pending.length;
		if (consumed <= 0) {
			return { pieces, rest: "", overflow: true };
		}
		// Comment frames finish without a token. Keep going as long as the
		// unterminated tail still fits; only a tail past the cap is a drop.
		pieces.push(...parsed.pieces);
		pending = parsed.rest;
		incoming = incoming.slice(consumed);
	}
	const parsed = takePieces(pending);
	return {
		pieces: pieces.concat(parsed.pieces),
		rest: parsed.overflow ? "" : parsed.rest,
		overflow: parsed.overflow,
	};
}

async function* readPieces(response: Response): AsyncGenerator<StreamPiece | { kind: "drop" }> {
	const body = response.body;
	if (!body) {
		yield { kind: "drop" };
		return;
	}
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";

	const apply = function* (chunk: string): Generator<StreamPiece | { kind: "drop" }> {
		if (chunk.length === 0) return;
		const absorbed = absorbSse(buffer, chunk);
		buffer = absorbed.overflow ? "" : absorbed.rest;
		for (const piece of absorbed.pieces) yield piece;
		if (absorbed.overflow) yield { kind: "drop" };
	};

	// Decode a socket chunk in bounded slices so the pending frame is measured
	// before the remainder is appended.
	const applyBytes = function* (bytes: Uint8Array): Generator<StreamPiece | { kind: "drop" }> {
		let offset = 0;
		while (offset < bytes.byteLength) {
			const room = MAX_PENDING_SSE_CHARS - buffer.length;
			const step = Math.min(bytes.byteLength - offset, Math.max(room, 0) + 4, 16 * 1024);
			const end = Math.min(bytes.byteLength, offset + Math.max(step, 1));
			const decoded = decoder.decode(bytes.subarray(offset, end), { stream: true });
			offset = end;
			for (const item of apply(decoded)) {
				yield item;
				if (item.kind === "drop") return;
			}
		}
	};

	try {
		for (;;) {
			let next: Awaited<ReturnType<typeof reader.read>>;
			try {
				next = await reader.read();
			} catch {
				const pending = takePieces(buffer);
				for (const piece of pending.pieces) yield piece;
				yield { kind: "drop" };
				return;
			}
			if (next.done) {
				for (const item of apply(decoder.decode())) {
					yield item;
					if (item.kind === "drop") return;
				}
				if (buffer.trim()) {
					if (buffer.length > MAX_PENDING_SSE_CHARS) {
						yield { kind: "drop" };
						return;
					}
					const tail = pieceFrom(buffer);
					if (tail) yield tail;
					else yield { kind: "drop" };
				}
				return;
			}
			if (!next.value || next.value.byteLength === 0) continue;
			for (const item of applyBytes(next.value)) {
				yield item;
				if (item.kind === "drop") return;
			}
		}
	} finally {
		try {
			await reader.cancel();
		} catch {
			// The reader may already be closed.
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
	toolCall?: ByokToolCard | ByokToolCard[] | null;
}): Promise<ByokMessagePublic> {
	const db = await DB.getInstance();
	const now = new Date();
	const id = randomUUID();
	const toolCall = input.toolCall ?? null;
	// pg encodes a JavaScript array as a Postgres array literal. jsonb rejects
	// that literal (22P02) and the assistant row is never stored. JSON text
	// cast to jsonb keeps one card an object and many cards an array.
	const storedToolCall = toolCall === null ? null : sql`${JSON.stringify(toolCall)}::jsonb`;
	await db
		.insertInto("byok_message")
		.values({
			id,
			conversation_id: input.conversationId,
			role: input.role,
			body: input.body,
			tool_call: storedToolCall,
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
		tool_call: toolCall,
		status: input.status,
		created_at: now.toISOString(),
	};
}

async function listMessages(conversationId: string): Promise<ByokMessagePublic[]> {
	const db = await DB.getInstance();
	const rows = await db
		.selectFrom("byok_message")
		.select(["id", "conversation_id", "role", "body", "tool_call", "status", "created_at"])
		.where("conversation_id", "=", conversationId)
		.orderBy("created_at", "asc")
		.orderBy("id", "asc")
		.execute();
	return rows.map(row => ({
		id: row.id,
		conversation_id: row.conversation_id,
		role: roleOf(row.role),
		body: row.body,
		tool_call: publicToolCallFromStored(row.tool_call),
		status: statusOf(row.status),
		created_at: iso(row.created_at),
	}));
}

async function postChat(
	orgId: string,
	baseUrl: string,
	secret: string,
	payload: unknown,
	signal: AbortSignal,
): Promise<Response> {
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
		signal,
	};
	const fetchChat = currentFetch();
	if (hosts.includes(hostname)) {
		return pinnedProviderFetch(fetchChat, url, init, "base URL");
	}
	return safeProviderFetch(fetchChat, url, init, "base URL");
}

type PriceRow = { model: string; input_per_million: string | number; output_per_million: string | number };

async function recordMemberUsage(input: {
	orgId: string;
	gatewayId: string;
	userId: string;
	provider: string;
	model: string;
	inputTokens: number;
	outputTokens: number;
	latencyMs: number;
	status: "ok" | "denied" | "error";
	decisionReason: string | null;
	estimatedCost: string;
}): Promise<void> {
	await AiUsageService.record({
		orgId: input.orgId,
		gatewayId: input.gatewayId,
		identity: { type: "user", id: input.userId, label: null },
		provider: input.provider,
		model: input.model || "unknown",
		inputTokens: input.inputTokens,
		outputTokens: input.outputTokens,
		latencyMs: input.latencyMs,
		status: input.status,
		decisionReason: input.decisionReason,
		estimatedCost: input.estimatedCost,
	});
}

/** Policy denial. Records a zero-cost usage row and never reads the provider key. */
async function denyInvocation(input: {
	caller: ByokAgentCaller;
	gateway: AiGatewayPublic;
	model: string;
	reason: string;
	code: string;
	message: string;
}): Promise<never> {
	await recordMemberUsage({
		orgId: input.caller.orgId,
		gatewayId: input.gateway.id,
		userId: input.caller.userId,
		provider: input.gateway.provider,
		model: input.model,
		inputTokens: 0,
		outputTokens: 0,
		latencyMs: 0,
		status: "denied",
		decisionReason: input.reason,
		estimatedCost: "0.000000",
	});
	throw new ForbiddenError(input.message, input.code);
}

/**
 * Same invocation policy as the AI proxy: auth group, then step-up.
 * Managing the gateway waives the auth group only, not step-up.
 */
async function assertMayInvoke(caller: ByokAgentCaller, gateway: AiGatewayPublic, model: string): Promise<void> {
	if (gateway.auth_group) {
		const manages = await canManageGateway(caller.roleId);
		const role = caller.roleName.trim().toLowerCase();
		const group = gateway.auth_group.trim().toLowerCase();
		if (!manages && role !== group) {
			await denyInvocation({
				caller,
				gateway,
				model,
				reason: "auth_group_denied",
				code: "ai_gateway_forbidden",
				message: "Your auth group may not use this gateway.",
			});
		}
	}
	if (gateway.step_up_required) {
		const elevated = Boolean(caller.elevatedUntil && caller.elevatedUntil.getTime() > Date.now());
		if (!elevated) {
			await denyInvocation({
				caller,
				gateway,
				model,
				reason: "step_up_required",
				code: "STEP_UP_REQUIRED",
				message: "Step-up authentication is required.",
			});
		}
	}
}

/** Price and daily cap, both before any outbound completion. */
async function assertSpendAllowed(caller: ByokAgentCaller, gateway: AiGatewayPublic, model: string): Promise<void> {
	if (!gateway.prices.some(price => price.model === model)) {
		await denyInvocation({
			caller,
			gateway,
			model,
			reason: "price_missing",
			code: "model_price_missing",
			message: "No price is configured for this model.",
		});
	}
	const capRaw = gateway.daily_spend_cap;
	if (capRaw === null || capRaw === undefined || capRaw === "") {
		await denyInvocation({
			caller,
			gateway,
			model,
			reason: "spend_cap_missing",
			code: "daily_spend_cap_required",
			message: "This gateway has no daily spend cap.",
		});
	}
	const spentToday = await AiUsageService.dailySpend(gateway.id, new Date());
	if (Number(spentToday) >= Number(capRaw)) {
		await denyInvocation({
			caller,
			gateway,
			model,
			reason: "spend_cap_exceeded",
			code: "daily_spend_cap_exceeded",
			message: "The daily spend cap has been reached.",
		});
	}
}

function toolResultContent(card: ByokToolCard): string {
	return JSON.stringify({
		name: card.name,
		status: card.status,
		code: card.code,
		project: card.project,
		projects: card.projects,
	});
}

async function* streamReply(input: {
	orgId: string;
	userId: string;
	gatewayId: string;
	provider: string;
	baseUrl: string;
	secret: string;
	model: string;
	prices: PriceRow[];
	/** Configured daily cap. Charged when a finished turn delivered text or tool cards without a usage object. */
	dailySpendCap: string | number | null;
	messages: Array<Record<string, unknown>>;
	conversationId: string;
	signal: AbortSignal;
	pinnedProjectId?: string | null;
}): AsyncGenerator<ByokStreamEvent> {
	const secret = input.secret;
	const redactor = createSecretRedactor(secret);
	const startedAt = Date.now();
	let assembled = "";
	let finished = false;
	let failureReason = "stream_failed";
	let usage = { input: 0, output: 0 };
	let sawUsage = false;
	let pendingTail = "";
	let storeInFlight: Promise<ByokMessagePublic | null> | null = null;
	let usageRecorded = false;
	let settledTools: ByokToolCard[] | null = null;
	const pendingTools = new Map<number, { id: string; name: string; arguments: string }>();

	const ensureStored = (): Promise<ByokMessagePublic | null> => {
		if (storeInFlight) return storeInFlight;
		const tail = redactor.flush();
		if (tail) {
			const taken = takeAssembled(assembled, tail);
			assembled = taken.next;
			pendingTail = taken.accepted;
			if (taken.capped) finished = false;
		}
		if (!finished && assembled.length === 0) {
			storeInFlight = Promise.resolve(null);
			return storeInFlight;
		}
		const status: ByokMessageStatus = finished ? "complete" : "incomplete";
		storeInFlight = insertMessage({
			conversationId: input.conversationId,
			role: "assistant",
			body: stripSecret(assembled, secret),
			status,
			toolCall: publicToolCall(settledTools),
		});
		return storeInFlight;
	};

	const recordStreamUsage = async () => {
		if (usageRecorded) return;
		usageRecorded = true;
		const delivered = assembled.length > 0 || (settledTools !== null && settledTools.length > 0);
		const reason = finished ? null : delivered ? "stream_incomplete" : failureReason;
		// Usage arrives on the last provider chunk. A disconnect, a dropped body,
		// or a provider that omits usage would otherwise record cost 0 after the
		// member already received assistant text or tool cards, and the next
		// spend check would still pass. Bill the configured cap in that case.
		const estimatedCost = !sawUsage && delivered
			? costWhenUsageMissing(input.dailySpendCap)
			: estimateCost(input.prices, input.model, usage.input, usage.output);
		const decisionReason = finished && !sawUsage && delivered ? "usage_missing" : reason;
		await recordMemberUsage({
			orgId: input.orgId,
			gatewayId: input.gatewayId,
			userId: input.userId,
			provider: input.provider,
			model: input.model,
			inputTokens: usage.input,
			outputTokens: usage.output,
			latencyMs: Math.max(0, Date.now() - startedAt),
			status: finished ? "ok" : "error",
			decisionReason,
			estimatedCost,
		});
	};

	try {
		let response: Response;
		try {
			response = await postChat(input.orgId, input.baseUrl, secret, {
				model: input.model,
				stream: true,
				stream_options: { include_usage: true },
				messages: input.messages,
				tools: READ_ONLY_TOOLS,
				tool_choice: "auto",
			}, input.signal);
		} catch {
			failureReason = "stream_failed";
			yield { event: "error", code: "stream_failed" };
			return;
		}

		const stopUpstream = () => {
			void response.body?.cancel().catch(() => undefined);
		};
		if (input.signal.aborted) stopUpstream();
		else input.signal.addEventListener("abort", stopUpstream, { once: true });

		const status = response.status;
		if (status === 401 || status === 429 || status < 200 || status >= 300) {
			await response.body?.cancel().catch(() => undefined);
			if (status === 401) {
				failureReason = "upstream_401";
				yield { event: "invalid_key" };
			} else if (status === 429) {
				failureReason = "upstream_429";
				yield { event: "rate_limited" };
			} else {
				failureReason = `upstream_${status}`;
				yield { event: "error", code: "stream_failed" };
			}
			return;
		}

		try {
			for await (const piece of readPieces(response)) {
				if (piece.kind === "drop") break;
				if (piece.kind === "done") {
					finished = true;
					break;
				}
				absorbToolDeltas(pendingTools, piece.tools, secret);
				if (piece.usage) {
					usage = piece.usage;
					sawUsage = true;
				}
				const text = redactor.push(piece.text);
				if (text) {
					const taken = takeAssembled(assembled, text);
					assembled = taken.next;
					if (taken.accepted) yield { event: "token", text: taken.accepted };
					if (taken.capped) {
						finished = false;
						break;
					}
				}
				if (piece.finished) finished = true;
			}
		} catch {
			// A failed read keeps whatever text already arrived. No error text is forwarded.
			failureReason = "stream_incomplete";
		}

		if (finished && pendingTools.size > 0) {
			const calls = [...pendingTools.entries()]
				.sort((left, right) => left[0] - right[0])
				.map(([, call]) => call)
				.filter(call => call.name.trim().length > 0);
			if (calls.length > 0) {
				const results: ByokToolCard[] = [];
				settledTools = results;
				for (const [index, call] of calls.entries()) {
					const running = runningToolCard(call.id, call.name, secret, `tool-${index}`);
					yield { event: "tool", tool: running };
					const result = await runReadOnlyTool({
						orgId: input.orgId,
						userId: input.userId,
						id: running.id,
						name: running.name,
						arguments: call.arguments,
						secret,
						pinnedProjectId: input.pinnedProjectId,
					});
					results.push(result);
					yield { event: "tool", tool: result };
				}
				const completed = results.some(card => card.status === "complete");
				if (completed) {
					pendingTools.clear();
					let follow: Response;
					try {
						follow = await postChat(input.orgId, input.baseUrl, secret, {
							model: input.model,
							stream: true,
							stream_options: { include_usage: true },
							messages: [
								...input.messages,
								{
									role: "assistant",
									content: assembled || null,
									tool_calls: calls.map((call, index) => ({
										id: results[index]?.id ?? call.id,
										type: "function",
										function: {
											name: results[index]?.name ?? call.name,
											arguments: call.arguments,
										},
									})),
								},
								...results.map(card => ({
									role: "tool",
									tool_call_id: card.id,
									content: toolResultContent(card),
								})),
							],
						}, input.signal);
					} catch {
						follow = new Response(null, { status: 502 });
					}
					if (follow.status >= 200 && follow.status < 300 && follow.body) {
						try {
							for await (const piece of readPieces(follow)) {
								if (piece.kind === "drop") {
									finished = false;
									break;
								}
								if (piece.kind === "done") {
									finished = true;
									break;
								}
								if (piece.usage) {
									usage = {
										input: usage.input + piece.usage.input,
										output: usage.output + piece.usage.output,
									};
									sawUsage = true;
								}
								const text = redactor.push(piece.text);
								if (text) {
									const taken = takeAssembled(assembled, text);
									assembled = taken.next;
									if (taken.accepted) yield { event: "token", text: taken.accepted };
									if (taken.capped) {
										finished = false;
										break;
									}
								}
								if (piece.finished) finished = true;
							}
						} catch {
							failureReason = "stream_incomplete";
						}
					} else {
						await follow.body?.cancel().catch(() => undefined);
					}
				}
			}
		}

		const message = await ensureStored();
		if (!finished) {
			if (message) {
				if (pendingTail) yield { event: "token", text: pendingTail };
				yield { event: "error", code: "incomplete" };
				return;
			}
			yield { event: "error", code: "stream_failed" };
			return;
		}
		if (!message) {
			yield { event: "error", code: "stream_failed" };
			return;
		}
		if (pendingTail) yield { event: "token", text: pendingTail };
		yield { event: "done", message };
	} finally {
		// return() from a disconnected consumer still lands here, so the partial row is kept.
		try {
			await ensureStored();
		} catch {
			// The insert error is already the caller's failure. Do not add the provider key to it.
		}
		await recordStreamUsage();
	}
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
	 * Own the conversation, apply the gateway invocation policy, store the user
	 * turn, then stream the reply. Policy denials happen before the key is
	 * opened and before a turn is stored. The generator attaches the provider
	 * key only on the upstream request.
	 */
	public static async openStream(
		caller: ByokAgentCaller,
		conversationId: string,
		input: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<AsyncGenerator<ByokStreamEvent, void, void>> {
		const conversation = await requireOwned(caller, conversationId);
		await requireUse(caller);
		const text = messageText(input);
		if (!conversation.gateway_id) {
			throw new ConflictError("No provider key is connected.", "no_key");
		}
		const snapshot = await AiGatewayService.readInvocation(caller.orgId, conversation.gateway_id);
		if (!snapshot) throw new ConflictError("No provider key is connected.", "no_key");
		const gateway = snapshot.gateway;
		const allowed = gateway.allowed_models.map(item => item.trim()).filter(item => item.length > 0);
		const requested = typeof input.model === "string" ? input.model.trim() : "";
		const model = requested || allowed[0] || "";
		// Auth group and step-up before model and spend, so a forbidden member
		// is refused even when the gateway has no usable model.
		await assertMayInvoke(caller, gateway, model || "unknown");
		if (!model) throw new ValidationError("No model is configured.", "model_required");
		if (requested && !allowed.includes(requested)) {
			await denyInvocation({
				caller,
				gateway,
				model: requested,
				reason: "model_not_allowed",
				code: "model_not_allowed",
				message: "The requested model is not allowed.",
			});
		}
		await assertSpendAllowed(caller, gateway, model);
		if (!gateway.base_url) throw new ConflictError("No provider key is connected.", "no_key");

		let secret = "";
		try {
			secret = await snapshot.openKey();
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
		const pin = conversation.project_id;
		const history = [...prior, user].slice(-40).map(message => ({
			role: message.role,
			content: stripSecret(message.body, secret),
		}));
		const messages: Array<Record<string, unknown>> = pin
			? [
				{
					role: "system",
					content:
						`The conversation is pinned to project ${pin}. `
						+ "list_projects returns only that project. get_project uses it when project_id is omitted.",
				},
				...history,
			]
			: history;
		return streamReply({
			orgId: caller.orgId,
			userId: caller.userId,
			gatewayId: gateway.id,
			provider: gateway.provider,
			baseUrl: gateway.base_url,
			secret,
			model,
			prices: gateway.prices,
			dailySpendCap: gateway.daily_spend_cap,
			messages,
			conversationId: conversation.id,
			signal: signal ?? new AbortController().signal,
			pinnedProjectId: pin,
		});
	}

	public static async removeConversation(caller: ByokAgentCaller, conversationId: string): Promise<void> {
		const conversation = await requireOwned(caller, conversationId);
		await requireUse(caller);
		const db = await DB.getInstance();
		await db.deleteFrom("byok_conversation").where("id", "=", conversation.id).execute();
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

	/**
	 * Store the conversation's project. Another member misses requireOwned and
	 * receives 404 before the row is updated.
	 */
	public static async pinProject(
		caller: ByokAgentCaller,
		conversationId: string,
		input: { project_id?: unknown },
	): Promise<ByokConversationPublic> {
		const conversation = await requireOwned(caller, conversationId);
		await requireUse(caller);
		const projectId = await projectIdOf(caller.orgId, input.project_id);
		const db = await DB.getInstance();
		const now = new Date();
		await db
			.updateTable("byok_conversation")
			.set({ project_id: projectId, updated_at: now })
			.where("id", "=", conversation.id)
			.where("org_id", "=", caller.orgId)
			.where("member_id", "=", caller.userId)
			.execute();
		return toConversation({ ...conversation, project_id: projectId, updated_at: now });
	}
}
