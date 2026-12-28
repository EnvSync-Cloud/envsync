import { randomUUID } from "node:crypto";

import { sql } from "kysely";

import { DB, JsonValue } from "@/libs/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import { AuditLogService } from "@/services/audit_log.service";
import {
	AiGatewayService,
	type AiGatewayCaller,
} from "@/services/ai-gateway.service";
import { RoleService } from "@/services/role.service";
import {
	boundCapture,
	PROMPT_CAPTURE_MAX_CHARS,
	redactPii,
} from "@/services/pii-redactor";
import type {
	AiGatewayPiiRedactionMode,
	AiGatewayPolicySourceScope,
} from "@/types/db";

export type PolicyMatchCaller = {
	roleId: string;
	identity: { id: string; type: string };
};

/**
 * Matching rule when several enabled policies apply to a call:
 * - A policy matches when `source_scope = all`, or the caller's role id
 *   (`roles`) / identity id (`agents`) is in `source_ids`.
 * - Limits are the most restrictive: each matching policy is evaluated on its
 *   own window, and the call is denied if any limit is exceeded. Numeric caps
 *   therefore behave as the minimum of the matching set.
 * - Guardrails are a union: PII redaction and prompt capture turn on if any
 *   matching policy enables them. `block` wins over `redact`. Model allowlists
 *   intersect (empty allowlist on a policy is unconstrained).
 */

const NAME_LIMIT = 200;
const DESC_LIMIT = 2000;
const IDS_MAX = 200;
const MODELS_MAX = 200;
const MODEL_LIMIT = 200;
const RESET_MIN = 1;
const RESET_MAX = 365;

export type AiPolicyPublic = {
	id: string;
	org_id: string;
	gateway_id: string;
	name: string;
	description: string | null;
	enabled: boolean;
	source_scope: AiGatewayPolicySourceScope;
	source_ids: string[];
	allowed_models: string[];
	group_budget_limit: string | null;
	individual_budget_limit: string | null;
	budget_reset_days: number;
	group_token_limit: number | null;
	individual_token_limit: number | null;
	token_reset_days: number;
	pii_redaction_enabled: boolean;
	pii_redaction_mode: AiGatewayPiiRedactionMode;
	prompt_capture_enabled: boolean;
	prompt_capture_retention_days: number;
	created_by: string;
	created_at: string;
	updated_at: string;
};

export type AiPolicyCreateInput = {
	gateway_id: string;
	name: string;
	description?: string | null;
	enabled?: boolean;
	source_scope?: AiGatewayPolicySourceScope;
	source_ids?: string[];
	allowed_models?: string[];
	group_budget_limit?: number | string | null;
	individual_budget_limit?: number | string | null;
	budget_reset_days?: number;
	group_token_limit?: number | string | null;
	individual_token_limit?: number | string | null;
	token_reset_days?: number;
	pii_redaction_enabled?: boolean;
	pii_redaction_mode?: AiGatewayPiiRedactionMode;
	prompt_capture_enabled?: boolean;
	prompt_capture_retention_days?: number;
};

export type AiPolicyUpdateInput = Partial<AiPolicyCreateInput>;

export type EffectiveGuardrails = {
	allowedModels: string[] | null;
	piiEnabled: boolean;
	piiMode: AiGatewayPiiRedactionMode;
	captureEnabled: boolean;
	captureRetentionDays: number;
	capturePolicyId: string | null;
	matching: AiPolicyPublic[];
};

export type AiPromptCapturePublic = {
	id: string;
	policy_id: string | null;
	gateway_id: string | null;
	identity_id: string | null;
	model: string;
	prompt_text: string;
	response_summary: string | null;
	created_at: string;
	expires_at: string;
};

function cleanName(value: unknown, field: string, limit = NAME_LIMIT): string {
	if (typeof value !== "string") throw new ValidationError(`${field} is required.`);
	const text = value.trim();
	if (!text || text.length > limit) {
		throw new ValidationError(`${field} must be between 1 and ${limit} characters.`);
	}
	return text;
}

function cleanOptionalText(value: unknown, field: string, limit: number): string | null {
	if (value === undefined || value === null || value === "") return null;
	if (typeof value !== "string") throw new ValidationError(`${field} must be a string.`);
	const text = value.trim();
	if (text.length > limit) throw new ValidationError(`${field} must be at most ${limit} characters.`);
	return text;
}

function cleanStringList(value: unknown, field: string, allowEmpty = true): string[] {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value)) throw new ValidationError(`${field} must be an array.`);
	if (value.length > IDS_MAX) throw new ValidationError(`${field} is too long.`);
	const items = value.map(item => {
		if (typeof item !== "string") throw new ValidationError(`${field} entries must be strings.`);
		const text = item.trim();
		if (!text || text.length > MODEL_LIMIT) {
			throw new ValidationError(`${field} entries must be between 1 and ${MODEL_LIMIT} characters.`);
		}
		return text;
	});
	const unique = [...new Set(items)];
	if (!allowEmpty && unique.length === 0) {
		throw new ValidationError(`${field} must not be empty.`);
	}
	if (unique.length > MODELS_MAX) throw new ValidationError(`${field} is too long.`);
	return unique;
}

function asStringList(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
	if (typeof value === "string") {
		try {
			const parsed = JSON.parse(value);
			if (Array.isArray(parsed)) {
				return parsed.filter((item): item is string => typeof item === "string");
			}
		} catch {
			return [];
		}
	}
	return [];
}

function cleanResetDays(value: unknown, field: string, fallback: number): number {
	if (value === undefined || value === null || value === "") return fallback;
	const num = typeof value === "string" ? Number(value) : value;
	if (typeof num !== "number" || !Number.isInteger(num) || num < RESET_MIN || num > RESET_MAX) {
		throw new ValidationError(`${field} must be an integer between ${RESET_MIN} and ${RESET_MAX}.`);
	}
	return num;
}

function moneyOrNull(value: unknown, field: string): string | null {
	if (value === undefined || value === null || value === "") return null;
	const num = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
	if (typeof num !== "number" || !Number.isFinite(num) || num < 0) {
		throw new ValidationError(`${field} must be a non-negative number.`);
	}
	return num.toFixed(6);
}

function tokenOrNull(value: unknown, field: string): number | null {
	if (value === undefined || value === null || value === "") return null;
	const num = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
	if (typeof num !== "number" || !Number.isFinite(num) || num < 0 || !Number.isInteger(num)) {
		throw new ValidationError(`${field} must be a non-negative integer.`);
	}
	return num;
}

function asNullableNumber(value: unknown): number | null {
	if (value === null || value === undefined || value === "") return null;
	const num = typeof value === "string" ? Number(value) : Number(value);
	return Number.isFinite(num) ? num : null;
}

function asNullableMoney(value: unknown): string | null {
	if (value === null || value === undefined || value === "") return null;
	return String(value);
}

function cleanScope(value: unknown): AiGatewayPolicySourceScope {
	if (value === undefined || value === null || value === "") return "all";
	if (value === "all" || value === "roles" || value === "agents") return value;
	throw new ValidationError("source_scope must be all, roles, or agents.");
}

function cleanPiiMode(value: unknown): AiGatewayPiiRedactionMode {
	if (value === undefined || value === null || value === "") return "redact";
	if (value === "redact" || value === "block") return value;
	throw new ValidationError("pii_redaction_mode must be redact or block.");
}

function iso(value: Date | string): string {
	return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toPublic(row: {
	id: string;
	org_id: string;
	gateway_id: string;
	name: string;
	description: string | null;
	enabled: boolean;
	source_scope: string;
	source_ids: unknown;
	allowed_models: unknown;
	group_budget_limit: string | null;
	individual_budget_limit: string | null;
	budget_reset_days: number;
	group_token_limit: number | string | null;
	individual_token_limit: number | string | null;
	token_reset_days: number;
	pii_redaction_enabled: boolean;
	pii_redaction_mode: string;
	prompt_capture_enabled: boolean;
	prompt_capture_retention_days: number;
	created_by: string;
	created_at: Date;
	updated_at: Date;
}): AiPolicyPublic {
	return {
		id: row.id,
		org_id: row.org_id,
		gateway_id: row.gateway_id,
		name: row.name,
		description: row.description,
		enabled: row.enabled === true,
		source_scope: (row.source_scope === "roles" || row.source_scope === "agents" ? row.source_scope : "all"),
		source_ids: asStringList(row.source_ids),
		allowed_models: asStringList(row.allowed_models),
		group_budget_limit: asNullableMoney(row.group_budget_limit),
		individual_budget_limit: asNullableMoney(row.individual_budget_limit),
		budget_reset_days: Number(row.budget_reset_days) || 30,
		group_token_limit: asNullableNumber(row.group_token_limit),
		individual_token_limit: asNullableNumber(row.individual_token_limit),
		token_reset_days: Number(row.token_reset_days) || 1,
		pii_redaction_enabled: row.pii_redaction_enabled === true,
		pii_redaction_mode: row.pii_redaction_mode === "block" ? "block" : "redact",
		prompt_capture_enabled: row.prompt_capture_enabled === true,
		prompt_capture_retention_days: Number(row.prompt_capture_retention_days) || 30,
		created_by: row.created_by,
		created_at: iso(row.created_at),
		updated_at: iso(row.updated_at),
	};
}

export function policyMatchesCaller(policy: AiPolicyPublic, caller: PolicyMatchCaller): boolean {
	if (!policy.enabled) return false;
	if (policy.source_scope === "all") return true;
	if (policy.source_scope === "roles") {
		return policy.source_ids.includes(caller.roleId);
	}
	if (policy.source_scope === "agents") {
		return policy.source_ids.includes(caller.identity.id);
	}
	return false;
}

export function mergeGuardrails(matching: AiPolicyPublic[]): EffectiveGuardrails {
	let allowedModels: string[] | null = null;
	let piiEnabled = false;
	let piiMode: AiGatewayPiiRedactionMode = "redact";
	let captureEnabled = false;
	let captureRetentionDays = 30;
	let capturePolicyId: string | null = null;

	for (const policy of matching) {
		if (policy.allowed_models.length > 0) {
			allowedModels = allowedModels === null
				? [...policy.allowed_models]
				: allowedModels.filter(model => policy.allowed_models.includes(model));
		}
		if (policy.pii_redaction_enabled) {
			piiEnabled = true;
			if (policy.pii_redaction_mode === "block") piiMode = "block";
		}
		if (policy.prompt_capture_enabled) {
			captureEnabled = true;
			capturePolicyId = capturePolicyId ?? policy.id;
			if (policy.prompt_capture_retention_days > captureRetentionDays) {
				captureRetentionDays = policy.prompt_capture_retention_days;
			}
		}
	}

	return {
		allowedModels,
		piiEnabled,
		piiMode,
		captureEnabled,
		captureRetentionDays,
		capturePolicyId,
		matching,
	};
}

function windowStart(days: number, now = new Date()): Date {
	const ms = Math.max(1, days) * 24 * 60 * 60 * 1000;
	return new Date(now.getTime() - ms);
}

export type UsageWindowFilter = {
	identityId?: string | null;
	identityIds?: string[];
	roleIds?: string[];
};

function applyUsageWindowFilter<T extends { where: (col: string, op: string, val: unknown) => T }>(
	query: T,
	filter?: UsageWindowFilter,
): T {
	let next = query;
	if (filter?.identityId) next = next.where("identity_id", "=", filter.identityId);
	if (filter?.identityIds && filter.identityIds.length > 0) {
		next = next.where("identity_id", "in", filter.identityIds);
	}
	if (filter?.roleIds && filter.roleIds.length > 0) {
		next = next.where("role_id", "in", filter.roleIds);
	}
	return next;
}

export function groupUsageFilter(policy: AiPolicyPublic): UsageWindowFilter {
	if (policy.source_scope === "roles") return { roleIds: policy.source_ids };
	if (policy.source_scope === "agents") return { identityIds: policy.source_ids };
	return {};
}

export class AiPolicyService {
	public static async create(
		caller: AiGatewayCaller,
		input: AiPolicyCreateInput,
	): Promise<AiPolicyPublic> {
		await AiGatewayService.assertCanManage(caller);
		const gatewayId = cleanName(input.gateway_id, "gateway_id", 200);
		await AiGatewayService.get(caller.orgId, gatewayId);

		const name = cleanName(input.name, "name");
		const description = cleanOptionalText(input.description, "description", DESC_LIMIT);
		const sourceScope = cleanScope(input.source_scope);
		const sourceIds = cleanStringList(input.source_ids, "source_ids");
		if (sourceScope !== "all" && sourceIds.length === 0) {
			throw new ValidationError("source_ids is required when source_scope is roles or agents.");
		}
		const allowedModels = cleanStringList(input.allowed_models, "allowed_models");
		const now = new Date();
		const id = randomUUID();

		const db = await DB.getInstance();
		await db
			.insertInto("ai_gateway_policy")
			.values({
				id,
				org_id: caller.orgId,
				gateway_id: gatewayId,
				name,
				description,
				enabled: input.enabled !== false,
				source_scope: sourceScope,
				source_ids: new JsonValue(sourceIds) as unknown as string[],
				allowed_models: new JsonValue(allowedModels) as unknown as string[],
				group_budget_limit: moneyOrNull(input.group_budget_limit, "group_budget_limit"),
				individual_budget_limit: moneyOrNull(input.individual_budget_limit, "individual_budget_limit"),
				budget_reset_days: cleanResetDays(input.budget_reset_days, "budget_reset_days", 30),
				group_token_limit: tokenOrNull(input.group_token_limit, "group_token_limit"),
				individual_token_limit: tokenOrNull(input.individual_token_limit, "individual_token_limit"),
				token_reset_days: cleanResetDays(input.token_reset_days, "token_reset_days", 1),
				pii_redaction_enabled: input.pii_redaction_enabled === true,
				pii_redaction_mode: cleanPiiMode(input.pii_redaction_mode),
				prompt_capture_enabled: input.prompt_capture_enabled === true,
				prompt_capture_retention_days: cleanResetDays(
					input.prompt_capture_retention_days,
					"prompt_capture_retention_days",
					30,
				),
				created_by: caller.userId,
				created_at: now,
				updated_at: now,
			})
			.execute();

		await AuditLogService.notifyAuditSystem({
			action: "ai_gateway_policy_created",
			org_id: caller.orgId,
			user_id: caller.userId,
			message: `AI gateway policy created: ${name}`,
			details: { policy_id: id, gateway_id: gatewayId, name },
		});

		return this.get(caller.orgId, id);
	}

	public static async list(orgId: string, gatewayId?: string | null): Promise<AiPolicyPublic[]> {
		const db = await DB.getInstance();
		let query = db
			.selectFrom("ai_gateway_policy")
			.selectAll()
			.where("org_id", "=", orgId);
		if (gatewayId) query = query.where("gateway_id", "=", gatewayId);
		const rows = await query.orderBy("created_at", "desc").execute();
		return rows.map(toPublic);
	}

	public static async get(orgId: string, id: string): Promise<AiPolicyPublic> {
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("ai_gateway_policy")
			.selectAll()
			.where("org_id", "=", orgId)
			.where("id", "=", id)
			.executeTakeFirst();
		if (!row) throw new NotFoundError("Policy not found.");
		return toPublic(row);
	}

	public static async update(
		caller: AiGatewayCaller,
		id: string,
		input: AiPolicyUpdateInput,
	): Promise<AiPolicyPublic> {
		await AiGatewayService.assertCanManage(caller);
		const current = await this.get(caller.orgId, id);
		const patch: Record<string, unknown> = { updated_at: new Date() };

		if (input.gateway_id !== undefined) {
			const gatewayId = cleanName(input.gateway_id, "gateway_id", 200);
			await AiGatewayService.get(caller.orgId, gatewayId);
			patch.gateway_id = gatewayId;
		}
		if (input.name !== undefined) patch.name = cleanName(input.name, "name");
		if (input.description !== undefined) {
			patch.description = cleanOptionalText(input.description, "description", DESC_LIMIT);
		}
		if (input.enabled !== undefined) patch.enabled = input.enabled === true;
		if (input.source_scope !== undefined) patch.source_scope = cleanScope(input.source_scope);
		if (input.source_ids !== undefined) {
			patch.source_ids = new JsonValue(cleanStringList(input.source_ids, "source_ids")) as unknown as string[];
		}
		const nextScope = (patch.source_scope as AiGatewayPolicySourceScope | undefined) ?? current.source_scope;
		const nextIds = input.source_ids !== undefined
			? cleanStringList(input.source_ids, "source_ids")
			: current.source_ids;
		if (nextScope !== "all" && nextIds.length === 0) {
			throw new ValidationError("source_ids is required when source_scope is roles or agents.");
		}
		if (input.allowed_models !== undefined) {
			patch.allowed_models = new JsonValue(
				cleanStringList(input.allowed_models, "allowed_models"),
			) as unknown as string[];
		}
		if (input.group_budget_limit !== undefined) {
			patch.group_budget_limit = moneyOrNull(input.group_budget_limit, "group_budget_limit");
		}
		if (input.individual_budget_limit !== undefined) {
			patch.individual_budget_limit = moneyOrNull(input.individual_budget_limit, "individual_budget_limit");
		}
		if (input.budget_reset_days !== undefined) {
			patch.budget_reset_days = cleanResetDays(input.budget_reset_days, "budget_reset_days", 30);
		}
		if (input.group_token_limit !== undefined) {
			patch.group_token_limit = tokenOrNull(input.group_token_limit, "group_token_limit");
		}
		if (input.individual_token_limit !== undefined) {
			patch.individual_token_limit = tokenOrNull(input.individual_token_limit, "individual_token_limit");
		}
		if (input.token_reset_days !== undefined) {
			patch.token_reset_days = cleanResetDays(input.token_reset_days, "token_reset_days", 1);
		}
		if (input.pii_redaction_enabled !== undefined) {
			patch.pii_redaction_enabled = input.pii_redaction_enabled === true;
		}
		if (input.pii_redaction_mode !== undefined) {
			patch.pii_redaction_mode = cleanPiiMode(input.pii_redaction_mode);
		}
		if (input.prompt_capture_enabled !== undefined) {
			patch.prompt_capture_enabled = input.prompt_capture_enabled === true;
		}
		if (input.prompt_capture_retention_days !== undefined) {
			patch.prompt_capture_retention_days = cleanResetDays(
				input.prompt_capture_retention_days,
				"prompt_capture_retention_days",
				30,
			);
		}

		const db = await DB.getInstance();
		await db
			.updateTable("ai_gateway_policy")
			.set(patch as never)
			.where("id", "=", id)
			.where("org_id", "=", caller.orgId)
			.execute();

		await AuditLogService.notifyAuditSystem({
			action: "ai_gateway_policy_updated",
			org_id: caller.orgId,
			user_id: caller.userId,
			message: `AI gateway policy updated: ${current.name}`,
			details: { policy_id: id, name: current.name },
		});

		return this.get(caller.orgId, id);
	}

	public static async remove(caller: AiGatewayCaller, id: string): Promise<void> {
		await AiGatewayService.assertCanManage(caller);
		const current = await this.get(caller.orgId, id);
		const db = await DB.getInstance();
		await db
			.deleteFrom("ai_gateway_policy")
			.where("id", "=", id)
			.where("org_id", "=", caller.orgId)
			.execute();
		await AuditLogService.notifyAuditSystem({
			action: "ai_gateway_policy_deleted",
			org_id: caller.orgId,
			user_id: caller.userId,
			message: `AI gateway policy deleted: ${current.name}`,
			details: { policy_id: id, name: current.name },
		});
	}

	public static async matchingForCall(
		orgId: string,
		gatewayId: string,
		caller: PolicyMatchCaller,
	): Promise<AiPolicyPublic[]> {
		const listed = await this.list(orgId, gatewayId);
		return listed.filter(policy => policyMatchesCaller(policy, caller));
	}

	public static async windowSpend(
		orgId: string,
		gatewayId: string,
		days: number,
		filter?: { identityId?: string | null; identityIds?: string[]; roleIds?: string[] },
	): Promise<number> {
		const db = await DB.getInstance();
		const since = windowStart(days);
		let query = db
			.selectFrom("ai_gateway_usage")
			.select(({ fn }) => fn.sum("estimated_cost").as("spent"))
			.where("org_id", "=", orgId)
			.where("gateway_id", "=", gatewayId)
			.where("created_at", ">=", since)
			.where("status", "=", "ok");
		query = applyUsageWindowFilter(query, filter);
		const row = await query.executeTakeFirst();
		const spent = Number(row?.spent ?? 0);
		return Number.isFinite(spent) && spent > 0 ? spent : 0;
	}

	public static async windowTokens(
		orgId: string,
		gatewayId: string,
		days: number,
		filter?: { identityId?: string | null; identityIds?: string[]; roleIds?: string[] },
	): Promise<number> {
		const db = await DB.getInstance();
		const since = windowStart(days);
		let query = db
			.selectFrom("ai_gateway_usage")
			.select([
				sql<string>`coalesce(sum(input_tokens), 0)`.as("input"),
				sql<string>`coalesce(sum(output_tokens), 0)`.as("output"),
			])
			.where("org_id", "=", orgId)
			.where("gateway_id", "=", gatewayId)
			.where("created_at", ">=", since)
			.where("status", "=", "ok");
		query = applyUsageWindowFilter(query, filter);
		const row = await query.executeTakeFirst();
		const input = Number(row?.input ?? 0);
		const output = Number(row?.output ?? 0);
		const total = (Number.isFinite(input) ? input : 0) + (Number.isFinite(output) ? output : 0);
		return total > 0 ? total : 0;
	}

	public static async assertCanReadCaptures(caller: AiGatewayCaller): Promise<void> {
		try {
			await AiGatewayService.assertCanManage(caller);
			return;
		} catch {
			// Manage is sufficient; otherwise require audit access on the role.
		}
		const allowed = await RoleService.checkPermission(caller.roleId, "have_audit_access").catch(
			() => false,
		);
		if (allowed) return;
		throw new ForbiddenError(
			"Only a manager or auditor can read prompt captures.",
			"AI_GATEWAY_FORBIDDEN",
		);
	}

	public static async listCaptures(
		caller: AiGatewayCaller,
		policyId: string,
		limit = 50,
	): Promise<AiPromptCapturePublic[]> {
		await this.assertCanReadCaptures(caller);
		const policy = await this.get(caller.orgId, policyId);
		const db = await DB.getInstance();
		const now = new Date();
		await db
			.deleteFrom("ai_gateway_prompt_capture")
			.where("org_id", "=", caller.orgId)
			.where("expires_at", "<", now)
			.execute();
		const rows = await db
			.selectFrom("ai_gateway_prompt_capture")
			.selectAll()
			.where("org_id", "=", caller.orgId)
			.where("policy_id", "=", policy.id)
			.where("expires_at", ">=", now)
			.orderBy("created_at", "desc")
			.limit(Math.min(Math.max(limit, 1), 200))
			.execute();
		return rows.map(row => ({
			id: row.id,
			policy_id: row.policy_id,
			gateway_id: row.gateway_id,
			identity_id: row.identity_id,
			model: row.model,
			prompt_text: row.prompt_text,
			response_summary: row.response_summary,
			created_at: iso(row.created_at),
			expires_at: iso(row.expires_at),
		}));
	}

	public static async capturePrompt(input: {
		orgId: string;
		gatewayId: string;
		policyId: string | null;
		usageId: string | null;
		identityId: string | null;
		model: string;
		promptText: string;
		responseSummary: string | null;
		retentionDays: number;
	}): Promise<void> {
		const prompt = boundCapture(redactPii(input.promptText).text);
		const response = input.responseSummary
			? boundCapture(redactPii(input.responseSummary).text, PROMPT_CAPTURE_MAX_CHARS)
			: null;
		if (!prompt && !response) return;
		const now = new Date();
		const expires = new Date(now.getTime() + Math.max(1, input.retentionDays) * 24 * 60 * 60 * 1000);
		const db = await DB.getInstance();
		await db
			.deleteFrom("ai_gateway_prompt_capture")
			.where("org_id", "=", input.orgId)
			.where("expires_at", "<", now)
			.execute()
			.catch(() => undefined);
		await db
			.insertInto("ai_gateway_prompt_capture")
			.values({
				id: randomUUID(),
				org_id: input.orgId,
				gateway_id: input.gatewayId,
				policy_id: input.policyId,
				usage_id: input.usageId,
				identity_id: input.identityId,
				model: input.model,
				prompt_text: prompt,
				response_summary: response,
				expires_at: expires,
				created_at: now,
			})
			.execute();
	}
}
