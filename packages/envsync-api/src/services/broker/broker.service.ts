import { createHash, randomBytes, randomUUID } from "node:crypto";

import { DB } from "@/libs/db";
import type { BrokerAuthType, BrokerServiceKind, BrokerServiceRow } from "@/types/db";
import type { Selectable } from "kysely";

import { brokerKey, openBrokerSecret, sealBrokerSecret } from "./crypto";
import {
	accessReason,
	addUsd,
	buildUpstreamUrl,
	costUnits,
	credentialHeaders,
	credentialHint,
	methodAllowed,
	modelAllowed,
	normalizePrice,
	readModelUsage,
	scrubSecret,
	stepUpFresh,
	unitsToUsd,
	type UsageCall,
	groupCallSessions,
} from "./policy";

const SESSION_PREFIX = "evb_";
const MAX_SERVICES = 50;
const MAX_BODY = 1_000_000;
const UPSTREAM_TIMEOUT_MS = 20_000;
const STEP_UP_WINDOW_MS = 5 * 60 * 1000;

export type BrokerFailure = { ok: false; status: 400 | 403 | 404 | 409; error: string; code: string };

type ServiceRow = Selectable<BrokerServiceRow>;

export type BrokerFetch = (url: string, init: RequestInit) => Promise<Response>;

let brokerFetchImpl: BrokerFetch = (url, init) => fetch(url, init);

export function setBrokerFetchForTests(next: BrokerFetch | null) {
	brokerFetchImpl = next ?? ((url, init) => fetch(url, init));
}

function hashToken(token: string) {
	return createHash("sha256").update(token).digest("hex");
}

function cleanName(value: unknown, max = 80) {
	if (typeof value !== "string") return null;
	const name = value.trim();
	if (!name || name.length > max || /[\u0000-\u001f]/.test(name)) return null;
	return name;
}

function asRecord(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	return value as Record<string, unknown>;
}

function publicService(row: ServiceRow) {
	return {
		id: row.id,
		name: row.name,
		kind: row.kind,
		base_url: row.base_url,
		auth_type: row.auth_type,
		header_name: row.header_name,
		header_prefix: row.header_prefix,
		credential_hint: row.credential_hint,
		path_prefix: row.path_prefix,
		allowed_methods: row.allowed_methods,
		allowed_models: row.allowed_models.split(",").map(item => item.trim()).filter(Boolean),
		price_in_per_million: row.price_in_per_million,
		price_out_per_million: row.price_out_per_million,
		auth_group: row.auth_group,
		step_up_required: row.step_up_required,
		enabled: row.enabled,
		created_at: row.created_at.toISOString(),
	};
}

function listField(value: unknown): string | null {
	if (Array.isArray(value)) {
		const items = value.filter((item): item is string => typeof item === "string").map(item => item.trim()).filter(Boolean);
		if (items.join(",").length > 2000) return null;
		return items.join(",");
	}
	if (typeof value === "string") {
		if (value.length > 2000) return null;
		return value.split(",").map(item => item.trim()).filter(Boolean).join(",");
	}
	if (value === undefined) return "";
	return null;
}

function parseBaseUrl(value: unknown): string | null {
	if (typeof value !== "string") return null;
	try {
		const url = new URL(value.trim());
		if (url.username || url.password) return null;
		if (url.protocol !== "http:" && url.protocol !== "https:") return null;
		return url.toString().replace(/\/$/, "");
	} catch {
		return null;
	}
}

export class BrokerService {
	public static async createService(input: {
		orgId: string;
		userId: string;
		body: Record<string, unknown>;
	}): Promise<{ ok: true; service: ReturnType<typeof publicService> } | BrokerFailure> {
		const name = cleanName(input.body.name);
		const kind = input.body.kind === "ai" || input.body.kind === "http" ? input.body.kind : null;
		const baseUrl = parseBaseUrl(input.body.base_url);
		const authType = ["bearer", "header", "basic", "none"].includes(String(input.body.auth_type))
			? (input.body.auth_type as BrokerAuthType)
			: null;
		if (!name || !kind || !baseUrl || !authType) {
			return { ok: false, status: 400, error: "Name, kind, base URL, and auth type are required", code: "BROKER_SERVICE_INVALID" };
		}
		const credential = typeof input.body.credential === "string" ? input.body.credential : "";
		if (authType !== "none" && (credential.length < 1 || credential.length > 8192)) {
			return { ok: false, status: 400, error: "A credential is required for this auth type", code: "BROKER_CREDENTIAL_REQUIRED" };
		}
		const priceIn = normalizePrice(input.body.price_in_per_million);
		const priceOut = normalizePrice(input.body.price_out_per_million);
		const models = listField(input.body.allowed_models);
		if (!priceIn || !priceOut || models === null) {
			return { ok: false, status: 400, error: "Prices or models are invalid", code: "BROKER_SERVICE_INVALID" };
		}
		const methods = listField(input.body.allowed_methods ?? "GET,POST,PUT,PATCH,DELETE");
		if (methods === null || methods.length === 0) {
			return { ok: false, status: 400, error: "Allowed methods are invalid", code: "BROKER_SERVICE_INVALID" };
		}
		const db = await DB.getInstance();
		const existing = await db
			.selectFrom("broker_service")
			.select(({ fn }) => fn.count<string>("id").as("count"))
			.where("org_id", "=", input.orgId)
			.executeTakeFirstOrThrow();
		if (Number(existing.count) >= MAX_SERVICES) {
			return { ok: false, status: 409, error: "Service limit reached", code: "BROKER_SERVICE_LIMIT" };
		}
		const key = await brokerKey();
		const now = new Date();
		const id = randomUUID();
		await db
			.insertInto("broker_service")
			.values({
				id,
				org_id: input.orgId,
				name,
				kind: kind as BrokerServiceKind,
				base_url: baseUrl,
				auth_type: authType,
				header_name: cleanName(input.body.header_name, 80),
				header_prefix: typeof input.body.header_prefix === "string" ? input.body.header_prefix.slice(0, 40) : null,
				sealed_credential: credential ? sealBrokerSecret(credential, key) : null,
				credential_hint: credential ? credentialHint(credential) : null,
				path_prefix: "/",
				allowed_methods: methods,
				allowed_models: models,
				price_in_per_million: priceIn,
				price_out_per_million: priceOut,
				auth_group: cleanName(input.body.auth_group, 80) ?? "",
				step_up_required: input.body.step_up_required === true,
				enabled: input.body.enabled !== false,
				created_by: input.userId,
				created_at: now,
				updated_at: now,
			})
			.execute();
		const row = await db.selectFrom("broker_service").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
		return { ok: true, service: publicService(row) };
	}

	public static async listServices(orgId: string, kind?: BrokerServiceKind) {
		const db = await DB.getInstance();
		let query = db.selectFrom("broker_service").selectAll().where("org_id", "=", orgId);
		if (kind) query = query.where("kind", "=", kind);
		const rows = await query.orderBy("created_at", "desc").execute();
		return rows.map(publicService);
	}

	public static async createSession(input: {
		orgId: string;
		userId: string;
		actorLabel: string;
		body: Record<string, unknown>;
	}): Promise<
		| { ok: true; session_id: string; token: string; expires_at: string; bundle_id: string }
		| BrokerFailure
	> {
		const rawIds = Array.isArray(input.body.service_ids) ? input.body.service_ids : [];
		const serviceIds = [...new Set(rawIds.filter((id): id is string => typeof id === "string" && id.length > 0))];
		if (serviceIds.length === 0 || serviceIds.length > 20) {
			return { ok: false, status: 400, error: "service_ids is required", code: "BROKER_SESSION_INVALID" };
		}
		const ttl = typeof input.body.ttl_seconds === "number" ? input.body.ttl_seconds : 3600;
		if (!Number.isInteger(ttl) || ttl < 60 || ttl > 86_400) {
			return { ok: false, status: 400, error: "ttl_seconds must be from 60 to 86400", code: "BROKER_SESSION_INVALID" };
		}
		const db = await DB.getInstance();
		const services = await db
			.selectFrom("broker_service")
			.select(["id", "enabled"])
			.where("org_id", "=", input.orgId)
			.where("id", "in", serviceIds)
			.execute();
		if (services.length !== serviceIds.length || services.some(service => !service.enabled)) {
			return { ok: false, status: 404, error: "Service was not found", code: "BROKER_SERVICE_NOT_FOUND" };
		}
		const bundleId = randomUUID();
		const sessionId = randomUUID();
		const token = `${SESSION_PREFIX}${randomBytes(32).toString("base64url")}`;
		const now = new Date();
		const expiresAt = new Date(now.getTime() + ttl * 1000);
		await db.insertInto("broker_bundle").values({
			id: bundleId,
			org_id: input.orgId,
			name: cleanName(input.body.label, 80) ?? "session",
			created_by: input.userId,
			created_at: now,
		}).execute();
		await db.insertInto("broker_bundle_service").values(
			serviceIds.map(serviceId => ({ bundle_id: bundleId, service_id: serviceId })),
		).execute();
		await db.insertInto("broker_session").values({
			id: sessionId,
			org_id: input.orgId,
			bundle_id: bundleId,
			token_hash: hashToken(token),
			label: input.actorLabel.slice(0, 120),
			subject_user_id: input.userId,
			subject_agent_id: typeof input.body.agent_id === "string" ? input.body.agent_id.slice(0, 200) : null,
			expires_at: expiresAt,
			step_up_until: null,
			revoked_at: null,
			created_at: now,
		}).execute();
		return {
			ok: true,
			session_id: sessionId,
			token,
			expires_at: expiresAt.toISOString(),
			bundle_id: bundleId,
		};
	}

	public static async confirmStepUp(input: {
		orgId: string;
		sessionId: string;
	}): Promise<{ ok: true; step_up_until: string } | BrokerFailure> {
		const db = await DB.getInstance();
		const session = await db
			.selectFrom("broker_session")
			.select(["id", "expires_at", "revoked_at"])
			.where("id", "=", input.sessionId)
			.where("org_id", "=", input.orgId)
			.executeTakeFirst();
		if (!session || session.revoked_at) {
			return { ok: false, status: 404, error: "Session was not found", code: "BROKER_SESSION_NOT_FOUND" };
		}
		if (session.expires_at.getTime() <= Date.now()) {
			return { ok: false, status: 403, error: "Session has expired", code: "BROKER_SESSION_EXPIRED" };
		}
		const until = new Date(Date.now() + STEP_UP_WINDOW_MS);
		await db
			.updateTable("broker_session")
			.set({ step_up_until: until })
			.where("id", "=", session.id)
			.execute();
		return { ok: true, step_up_until: until.toISOString() };
	}

	public static async call(input: {
		token: string;
		body: Record<string, unknown>;
		kind: "http" | "ai";
		pathOverride?: string;
		model?: string;
	}) {
		const presented = input.token.trim();
		if (!presented.startsWith(SESSION_PREFIX)) {
			return { status: 401 as const, body: { error: "Broker session is required", code: "BROKER_SESSION_REQUIRED" } };
		}
		const db = await DB.getInstance();
		const session = await db
			.selectFrom("broker_session")
			.selectAll()
			.where("token_hash", "=", hashToken(presented))
			.executeTakeFirst();
		if (!session || session.revoked_at) {
			return { status: 401 as const, body: { error: "Broker session is required", code: "BROKER_SESSION_REQUIRED" } };
		}
		if (session.expires_at.getTime() <= Date.now()) {
			return { status: 403 as const, body: { error: "Session has expired", code: "BROKER_SESSION_EXPIRED" } };
		}

		const requestedId = typeof input.body.service_id === "string" ? input.body.service_id.trim() : "";
		const providerName = typeof input.body.provider === "string" ? input.body.provider.trim() : "";
		let serviceQuery = db
			.selectFrom("broker_service")
			.innerJoin("broker_bundle_service", "broker_bundle_service.service_id", "broker_service.id")
			.selectAll("broker_service")
			.where("broker_bundle_service.bundle_id", "=", session.bundle_id)
			.where("broker_service.org_id", "=", session.org_id)
			.where("broker_service.enabled", "=", true);
		if (input.kind === "ai") serviceQuery = serviceQuery.where("broker_service.kind", "=", "ai");
		const services = await serviceQuery.execute();
		const needle = requestedId || providerName;
		const service = needle
			? services.find(item => item.id === needle || item.name === needle)
			: services.length === 1
				? services[0]
				: undefined;
		if (!service) {
			const callId = await logCall(db, {
				orgId: session.org_id,
				sessionId: session.id,
				service: null,
				actorLabel: session.label,
				decision: "denied",
				reason: "service was not found",
				kind: input.kind,
				method: "POST",
				path: input.pathOverride ?? "/",
				statusCode: 404,
				model: input.model ?? "",
				tokensIn: 0,
				tokensOut: 0,
				durationMs: 0,
			});
			return { status: 404 as const, body: { error: "Service was not found", code: "BROKER_SERVICE_NOT_FOUND", call_id: callId } };
		}

		const method = input.kind === "ai" ? "POST" : String(input.body.method ?? "GET").toUpperCase();
		const path = input.pathOverride ?? (typeof input.body.path === "string" ? input.body.path : "/");
		if (!methodAllowed(service.allowed_methods, method)) {
			const callId = await logCall(db, {
				orgId: session.org_id,
				sessionId: session.id,
				service,
				actorLabel: session.label,
				decision: "denied",
				reason: "method is not allowed",
				kind: input.kind,
				method,
				path,
				statusCode: 403,
				model: input.model ?? "",
				tokensIn: 0,
				tokensOut: 0,
				durationMs: 0,
			});
			return { status: 403 as const, body: { error: "Method is not allowed", code: "BROKER_METHOD_DENIED", call_id: callId } };
		}
		if (input.model && !modelAllowed(service.allowed_models, input.model)) {
			const callId = await logCall(db, {
				orgId: session.org_id,
				sessionId: session.id,
				service,
				actorLabel: session.label,
				decision: "denied",
				reason: "model is not allowed",
				kind: input.kind,
				method,
				path,
				statusCode: 403,
				model: input.model,
				tokensIn: 0,
				tokensOut: 0,
				durationMs: 0,
			});
			return { status: 403 as const, body: { error: "Model is not allowed", code: "BROKER_MODEL_DENIED", call_id: callId } };
		}
		if (service.step_up_required && !stepUpFresh(true, session.step_up_until, new Date())) {
			const callId = await logCall(db, {
				orgId: session.org_id,
				sessionId: session.id,
				service,
				actorLabel: session.label,
				decision: "denied",
				reason: "step-up required",
				kind: input.kind,
				method,
				path,
				statusCode: 403,
				model: input.model ?? "",
				tokensIn: 0,
				tokensOut: 0,
				durationMs: 0,
			});
			return {
				status: 403 as const,
				body: {
					error: "Step-up authentication is required",
					code: "STEP_UP_REQUIRED",
					session_id: session.id,
					call_id: callId,
				},
			};
		}

		const query = asRecord(input.body.query);
		const queryStrings: Record<string, string> = {};
		for (const [key, value] of Object.entries(query)) {
			if (typeof value === "string") queryStrings[key] = value;
		}
		const upstream = buildUpstreamUrl(service.base_url, path, queryStrings);
		if (!upstream.ok) {
			const callId = await logCall(db, {
				orgId: session.org_id,
				sessionId: session.id,
				service,
				actorLabel: session.label,
				decision: "denied",
				reason: upstream.error,
				kind: input.kind,
				method,
				path,
				statusCode: 400,
				model: input.model ?? "",
				tokensIn: 0,
				tokensOut: 0,
				durationMs: 0,
			});
			return { status: 400 as const, body: { error: upstream.error, code: "BROKER_PATH_DENIED", call_id: callId } };
		}

		let secret: string | null = null;
		try {
			if (service.sealed_credential) {
				secret = openBrokerSecret(service.sealed_credential, await brokerKey());
			}
		} catch {
			return { status: 500 as const, body: { error: "Credential could not be opened", code: "BROKER_CREDENTIAL_UNREADABLE" } };
		}

		const started = Date.now();
		const headers = new Headers(credentialHeaders({
			authType: service.auth_type,
			headerName: service.header_name,
			headerPrefix: service.header_prefix,
			secret,
		}));
		let bodyText: string | undefined;
		if (input.body.body !== undefined && method !== "GET" && method !== "HEAD") {
			bodyText = typeof input.body.body === "string" ? input.body.body : JSON.stringify(input.body.body);
			if (bodyText.length > MAX_BODY) {
				return { status: 400 as const, body: { error: "Body is too large", code: "BROKER_BODY_TOO_LARGE" } };
			}
			headers.set("content-type", "application/json");
		}
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
		try {
			const response = await brokerFetchImpl(upstream.url.toString(), {
				method,
				headers,
				body: bodyText,
				redirect: "manual",
				signal: controller.signal,
			});
			const raw = await response.text();
			const clipped = raw.length > MAX_BODY ? raw.slice(0, MAX_BODY) : raw;
			const safeBody = scrubSecret(clipped, secret);
			let parsed: unknown = safeBody;
			try {
				parsed = JSON.parse(safeBody);
			} catch {
				parsed = safeBody;
			}
			const usage = input.kind === "ai" ? readModelUsage(parsed) : { model: input.model ?? "", tokensIn: 0, tokensOut: 0 };
			const model = usage.model || input.model || "";
			const cost = unitsToUsd(costUnits(
				usage.tokensIn,
				usage.tokensOut,
				service.price_in_per_million,
				service.price_out_per_million,
			));
			const callId = await logCall(db, {
				orgId: session.org_id,
				sessionId: session.id,
				service,
				actorLabel: session.label,
				decision: "allowed",
				reason: accessReason({
					decision: "allowed",
					authGroup: service.auth_group,
					providerName: service.name,
				}),
				kind: input.kind,
				method,
				path,
				statusCode: response.status,
				model,
				tokensIn: usage.tokensIn,
				tokensOut: usage.tokensOut,
				costUsd: cost,
				durationMs: Date.now() - started,
			});
			return {
				status: 200 as const,
				body: {
					call_id: callId,
					upstream_status: response.status,
					truncated: raw.length > MAX_BODY,
					body: parsed,
					usage: input.kind === "ai"
						? { model, tokens_in: usage.tokensIn, tokens_out: usage.tokensOut, cost_usd: cost }
						: undefined,
				},
			};
		} catch {
			const callId = await logCall(db, {
				orgId: session.org_id,
				sessionId: session.id,
				service,
				actorLabel: session.label,
				decision: "denied",
				reason: "upstream request failed",
				kind: input.kind,
				method,
				path,
				statusCode: 502,
				model: input.model ?? "",
				tokensIn: 0,
				tokensOut: 0,
				durationMs: Date.now() - started,
			});
			return { status: 502 as const, body: { error: "Upstream request failed", code: "BROKER_UPSTREAM_FAILED", call_id: callId } };
		} finally {
			clearTimeout(timer);
		}
	}

	public static async listCalls(orgId: string, limit = 100, kind?: "http" | "ai"): Promise<UsageCall[]> {
		const db = await DB.getInstance();
		let query = db
			.selectFrom("broker_call_log")
			.selectAll()
			.where("org_id", "=", orgId)
			.orderBy("created_at", "desc")
			.limit(Math.min(Math.max(limit, 1), 200));
		if (kind) query = query.where("kind", "=", kind);
		const rows = await query.execute();
		return rows.map(row => ({
			id: row.id,
			session_id: row.session_id,
			created_at: row.created_at.toISOString(),
			actor_label: row.actor_label,
			auth_group: row.auth_group,
			provider_name: row.provider_name,
			model: row.model,
			tokens_in: row.tokens_in,
			tokens_out: row.tokens_out,
			cost_usd: row.cost_usd,
			decision: row.decision,
			reason: row.reason,
			status_code: row.status_code,
			method: row.method,
			path: row.path,
			duration_ms: row.duration_ms,
			kind: row.kind,
		}));
	}

	public static async usage(orgId: string, kind?: "http" | "ai") {
		const calls = await BrokerService.listCalls(orgId, 200, kind);
		const allowed = calls.filter(call => call.decision === "allowed");
		const byProvider = new Map<string, UsageCall[]>();
		for (const call of allowed) {
			const key = call.provider_name || "unknown";
			const list = byProvider.get(key) ?? [];
			list.push(call);
			byProvider.set(key, list);
		}
		return {
			totals: {
				requests: allowed.length,
				tokens_in: allowed.reduce((sum, call) => sum + call.tokens_in, 0),
				tokens_out: allowed.reduce((sum, call) => sum + call.tokens_out, 0),
				cost_usd: addUsd(allowed.map(call => call.cost_usd)),
			},
			by_provider: [...byProvider.entries()].map(([provider, rows]) => ({
				provider,
				requests: rows.length,
				tokens_in: rows.reduce((sum, call) => sum + call.tokens_in, 0),
				tokens_out: rows.reduce((sum, call) => sum + call.tokens_out, 0),
				cost_usd: addUsd(rows.map(call => call.cost_usd)),
			})),
		};
	}

	public static async sessions(orgId: string, kind?: "http" | "ai") {
		const calls = await BrokerService.listCalls(orgId, 200, kind);
		return groupCallSessions(calls);
	}
}

async function logCall(
	db: Awaited<ReturnType<typeof DB.getInstance>>,
	input: {
		orgId: string;
		sessionId: string;
		service: ServiceRow | null;
		actorLabel: string;
		decision: "allowed" | "denied";
		reason: string;
		kind: "http" | "ai";
		method: string;
		path: string;
		statusCode: number | null;
		model: string;
		tokensIn: number;
		tokensOut: number;
		costUsd?: string;
		durationMs: number;
	},
) {
	const id = randomUUID();
	const cost = input.costUsd ?? unitsToUsd(costUnits(
		input.tokensIn,
		input.tokensOut,
		input.service?.price_in_per_million ?? "0",
		input.service?.price_out_per_million ?? "0",
	));
	await db.insertInto("broker_call_log").values({
		id,
		org_id: input.orgId,
		session_id: input.sessionId,
		service_id: input.service?.id ?? null,
		actor_label: input.actorLabel,
		auth_group: input.service?.auth_group ?? "",
		kind: input.kind,
		method: input.method.slice(0, 16),
		path: input.path.slice(0, 500),
		status_code: input.statusCode,
		decision: input.decision,
		reason: input.reason.slice(0, 300),
		provider_name: input.service?.name ?? "",
		model: input.model.slice(0, 120),
		tokens_in: input.tokensIn,
		tokens_out: input.tokensOut,
		cost_usd: cost,
		duration_ms: input.durationMs,
		created_at: new Date(),
	}).execute();
	return id;
}
