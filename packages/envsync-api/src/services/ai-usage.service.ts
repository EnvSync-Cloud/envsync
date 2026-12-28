import { randomUUID } from "node:crypto";

import { DB } from "@/libs/db";
import type { AiGatewayIdentityType, AiGatewayUsageStatus } from "@/types/db";

/**
 * Model usage recording (Cut 14 Dec, Item 3).
 *
 * Every gateway call — allowed, denied or errored — records one metadata row:
 * org, project, environment, identity, provider, model, input/output tokens,
 * latency in ms, status and estimated cost from the per-model price table.
 * Metadata only: no prompt or response content is ever stored here.
 */

export type AiUsageIdentity = {
	type: AiGatewayIdentityType;
	id: string;
	label: string | null;
	appId?: string | null;
	envTypeId?: string | null;
	roleId?: string | null;
};

export type AiUsageRecordInput = {
	orgId: string;
	gatewayId: string | null;
	identity: AiUsageIdentity;
	provider: string;
	model: string;
	inputTokens: number;
	outputTokens: number;
	latencyMs: number;
	status: AiGatewayUsageStatus;
	decisionReason?: string | null;
	estimatedCost: string;
};

export type AiUsageGroupBy = "model" | "identity" | "project" | "day";

export type AiUsageGroup = {
	key: string;
	label: string;
	requests: number;
	input_tokens: number;
	output_tokens: number;
	estimated_cost: string;
	allowed: number;
	denied: number;
};

export type AiUsageTotals = {
	requests: number;
	input_tokens: number;
	output_tokens: number;
	estimated_cost: string;
	allowed: number;
	denied: number;
};

function money(value: number): string {
	if (!Number.isFinite(value) || value < 0) return "0.000000";
	return value.toFixed(6);
}

/**
 * Estimated cost from the admin-set per-model price table (per million tokens).
 * Unknown model → 0; cost is metadata, never a billing surface.
 */
export function estimateCost(
	prices: Array<{ model: string; input_per_million: string | number; output_per_million: string | number }>,
	model: string,
	inputTokens: number,
	outputTokens: number,
): string {
	const row = prices.find(price => price.model === model);
	if (!row) return "0.000000";
	const inputPrice = Number(row.input_per_million);
	const outputPrice = Number(row.output_per_million);
	return money(
		(Math.max(0, inputTokens) / 1_000_000) * (Number.isFinite(inputPrice) ? inputPrice : 0) +
			(Math.max(0, outputTokens) / 1_000_000) * (Number.isFinite(outputPrice) ? outputPrice : 0),
	);
}

export class AiUsageService {
	public static async record(input: AiUsageRecordInput): Promise<string> {
		const db = await DB.getInstance();
		const id = randomUUID();
		await db
			.insertInto("ai_gateway_usage")
			.values({
				id,
				org_id: input.orgId,
				gateway_id: input.gatewayId,
				app_id: input.identity.appId ?? null,
				env_type_id: input.identity.envTypeId ?? null,
				identity_type: input.identity.type,
				identity_id: input.identity.id,
				identity_label: input.identity.label,
				role_id: input.identity.roleId ?? null,
				provider: input.provider,
				model: input.model,
				input_tokens: Math.max(0, Math.round(input.inputTokens)),
				output_tokens: Math.max(0, Math.round(input.outputTokens)),
				latency_ms: Math.max(0, Math.round(input.latencyMs)),
				status: input.status,
				decision_reason: input.decisionReason ?? null,
				estimated_cost: money(Number(input.estimatedCost)),
				created_at: new Date(),
			})
			.execute();
		return id;
	}

	/**
	 * Sum of estimated_cost for one gateway on one UTC day. The spend ceiling
	 * is compared against this sum before any upstream call.
	 */
	public static async dailySpend(gatewayId: string, day: Date): Promise<string> {
		const start = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()));
		const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("ai_gateway_usage")
			.select(({ fn }) => fn.sum("estimated_cost").as("spent"))
			.where("gateway_id", "=", gatewayId)
			.where("created_at", ">=", start)
			.where("created_at", "<", end)
			.executeTakeFirst();
		const spent = Number(row?.spent ?? 0);
		return money(Number.isFinite(spent) && spent > 0 ? spent : 0);
	}

	public static async listRecords(
		orgId: string,
		limit = 200,
	): Promise<Array<Record<string, unknown>>> {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("ai_gateway_usage")
			.selectAll()
			.where("org_id", "=", orgId)
			.orderBy("created_at", "desc")
			.limit(Math.min(Math.max(limit, 1), 500))
			.execute();
		return rows.map(row => ({
			id: row.id,
			org_id: row.org_id,
			gateway_id: row.gateway_id,
			app_id: row.app_id,
			env_type_id: row.env_type_id,
			identity_type: row.identity_type,
			identity_id: row.identity_id,
			identity_label: row.identity_label,
			provider: row.provider,
			model: row.model,
			input_tokens: row.input_tokens,
			output_tokens: row.output_tokens,
			latency_ms: row.latency_ms,
			status: row.status,
			decision_reason: row.decision_reason,
			estimated_cost: String(row.estimated_cost),
			created_at: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
		}));
	}

	private static async rowsFor(orgId: string) {
		const db = await DB.getInstance();
		return db
			.selectFrom("ai_gateway_usage")
			.selectAll()
			.where("org_id", "=", orgId)
			.orderBy("created_at", "asc")
			.execute();
	}

	public static async totals(orgId: string): Promise<AiUsageTotals> {
		const rows = await this.rowsFor(orgId);
		return rows.reduce<AiUsageTotals>(
			(acc, row) => ({
				requests: acc.requests + 1,
				input_tokens: acc.input_tokens + Number(row.input_tokens),
				output_tokens: acc.output_tokens + Number(row.output_tokens),
				estimated_cost: money(Number(acc.estimated_cost) + Number(row.estimated_cost)),
				allowed: acc.allowed + (row.status === "ok" ? 1 : 0),
				denied: acc.denied + (row.status === "denied" ? 1 : 0),
			}),
			{ requests: 0, input_tokens: 0, output_tokens: 0, estimated_cost: "0.000000", allowed: 0, denied: 0 },
		);
	}

	/**
	 * Grouped report per model, per identity, per project or by day (UTC).
	 * Group sums are the sum of the raw rows by construction.
	 */
	public static async grouped(orgId: string, by: AiUsageGroupBy): Promise<AiUsageGroup[]> {
		const rows = await this.rowsFor(orgId);
		const groups = new Map<string, AiUsageGroup>();
		for (const row of rows) {
			const created = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
			let key: string;
			let label: string;
			switch (by) {
				case "model":
					key = row.model;
					label = row.model;
					break;
				case "identity":
					key = row.identity_id;
					label = row.identity_label || row.identity_id;
					break;
				case "project":
					key = row.app_id || "";
					label = row.app_id || "Org-wide";
					break;
				case "day":
				default:
					key = created.toISOString().slice(0, 10);
					label = key;
					break;
			}
			const group = groups.get(key) ?? {
				key,
				label,
				requests: 0,
				input_tokens: 0,
				output_tokens: 0,
				estimated_cost: "0.000000",
				allowed: 0,
				denied: 0,
			};
			group.requests += 1;
			group.input_tokens += Number(row.input_tokens);
			group.output_tokens += Number(row.output_tokens);
			group.estimated_cost = money(Number(group.estimated_cost) + Number(row.estimated_cost));
			if (row.status === "ok") group.allowed += 1;
			if (row.status === "denied") group.denied += 1;
			groups.set(key, group);
		}
		return [...groups.values()];
	}
}
