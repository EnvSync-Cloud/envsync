import { randomUUID } from "node:crypto";

import { pinnedProviderFetch, safeProviderFetch, type ProviderFetchInit } from "@/helpers/provider-url";
import { DB } from "@/libs/db";
import { ConflictError, ForbiddenError, ValidationError } from "@/libs/errors";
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
 * authorize the probe request. No result object, error message, or log line
 * receives the key. Responses carry key_hint only.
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
		return rows.map(row => ({
			id: row.id,
			org_id: row.org_id,
			member_id: row.member_id,
			gateway_id: row.gateway_id,
			project_id: row.project_id,
			title: row.title,
			created_at: iso(row.created_at),
			updated_at: iso(row.updated_at),
		}));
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
