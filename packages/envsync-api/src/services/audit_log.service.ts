import { v4 as uuidv4 } from "uuid";

import { DB } from "@/libs/db";
import { prepareAuditEmission } from "envsync-analytics";
import { z } from "zod";

import {
	auditOutboxRunsInline,
	dispatchAuditSideEffects,
	drainAuditOrg,
	enqueueAuditOutbox,
	submitAuditOutbox,
	writeAuditLogInline,
	type AuditOutboxPayload,
} from "./audit-outbox";

export { AUDIT_GENESIS_HASH, computeAuditEntryHash } from "./audit-chain";

export const ActionCategories = z.enum([
	'app*',
	'audit_log*',
	'env*',
	'env_store*',
	'secret_store*',
	'onboarding*',
	'org*',
	'role*',
	'user*',
	'api_key*',
	'webhook*',
	'cli*',
	'gpg_key*',
	'cert*',
	'enterprise*',
	'service_token*',
]);

export type ActionCtgs = z.infer<typeof ActionCategories>;

export const ActionPastTimeOptions = z.enum([
	"last_3_hours",
	"last_24_hours",
	"last_7_days",
	"last_30_days",
	"last_90_days",
	"last_180_days",
	"last_1_year",
	"all_time"
]);

export type ActionPastTimes = z.infer<typeof ActionPastTimeOptions>;

function toSqlLikePattern(filter: string): string {
	return filter
		.replaceAll("\\", "\\\\")
		.replaceAll("%", "\\%")
		.replaceAll("_", "\\_")
		.replaceAll("*", "%");
}

function escapeIlikeContains(query: string): string {
	return `%${query
		.replaceAll("\\", "\\\\")
		.replaceAll("%", "\\%")
		.replaceAll("_", "\\_")}%`;
}

export class AuditLogService {
	public static notifyAuditSystem = async ({
		action,
		org_id,
		user_id,
		details,
		message,
	}: {
		details: Record<string, unknown>;
		action: AuditActions;
		org_id: string;
		user_id: string;
		message: string;
	}) => {
		const emission = prepareAuditEmission({ action, org_id, user_id, message, details });
		const now = new Date();
		const payload: AuditOutboxPayload = {
			action,
			org_id,
			user_id,
			details_json: emission.detailsJson,
			message: emission.message,
			webhook_message: emission.webhookMessage,
			app_id: typeof emission.details.app_id === "string" ? emission.details.app_id : undefined,
			timestamp: now.toISOString(),
			forwarded: emission.forwarded,
			analytics_details: emission.details,
		};
		const inline = auditOutboxRunsInline();
		// The API process starts the poller from core-modules. Starting it here
		// also arms it inside one-shot CLI commands such as bootstrap-ui-harness.
		// Each poll checks out a pg client and resets idleTimeoutMillis, so the
		// CLI never goes idle and UI E2E waits until the job timeout.

		let missingTable = false;
		await submitAuditOutbox({
			inline,
			insert: async () => {
				const queued = await enqueueAuditOutbox({
					id: uuidv4(),
					orgId: org_id,
					payload,
					createdAt: now,
				});
				missingTable = queued === "missing_table";
			},
			drain: async () => {
				if (missingTable) return;
				await drainAuditOrg(org_id);
			},
		});

		if (!missingTable) return;

		await writeAuditLogInline({
			action,
			orgId: org_id,
			userId: user_id,
			details: emission.detailsJson,
			message: emission.message,
			createdAt: now,
			timestamp: now.toISOString(),
		});
		void dispatchAuditSideEffects(payload).catch(() => {});
	};

	public static getAuditLogs = async (
		org_id: string,
		{
			page,
			per_page,
			filter_by_user,
			filter_by_category,
			filter_by_past_time,
			q,
			}: {
				page: number;
				per_page: number;
				filter_by_user?: string;
				filter_by_category?: ActionCtgs;
				filter_by_past_time?: ActionPastTimes;
				q?: string;
			},
	) => {
		const db = await DB.getInstance();

		let auditLogsQuery = db
			.selectFrom("audit_log")
			.selectAll()
			.where("org_id", "=", org_id)
			.orderBy("created_at", "desc")
			.limit(per_page)
			.offset((page - 1) * per_page)

		let totalCountQuery = db
			.selectFrom("audit_log")
			.select(db.fn.count<number>("id").as("count"))
			.where("org_id", "=", org_id)

		if (filter_by_user) {
			auditLogsQuery = auditLogsQuery.where("user_id", "=", filter_by_user);
			totalCountQuery = totalCountQuery.where("user_id", "=", filter_by_user);
		}

		if (filter_by_category) {
			const likePattern = toSqlLikePattern(filter_by_category);
			auditLogsQuery = auditLogsQuery.where("action", "like", likePattern);
			totalCountQuery = totalCountQuery.where("action", "like", likePattern);
		}

		if (q) {
			const searchPattern = escapeIlikeContains(q);
			auditLogsQuery = auditLogsQuery.where((eb) =>
				eb.or([
					eb("action", "ilike", searchPattern),
					eb("details", "ilike", searchPattern),
					eb("message", "ilike", searchPattern),
				]),
			);
			totalCountQuery = totalCountQuery.where((eb) =>
				eb.or([
					eb("action", "ilike", searchPattern),
					eb("details", "ilike", searchPattern),
					eb("message", "ilike", searchPattern),
				]),
			);
		}

		const { PlanService } = await import("@/services/plan.service");
		const plan = await PlanService.resolve(org_id);
		if (plan.limits.audit_retention_days !== null) {
			const retentionStart = new Date();
			retentionStart.setDate(retentionStart.getDate() - plan.limits.audit_retention_days);
			auditLogsQuery = auditLogsQuery.where("created_at", ">=", retentionStart);
			totalCountQuery = totalCountQuery.where("created_at", ">=", retentionStart);
		}

		if (filter_by_past_time) {
			const pastTime = new Date();
			switch (filter_by_past_time) {
				case "last_3_hours":
					pastTime.setHours(pastTime.getHours() - 3);
					break;
				case "last_24_hours":
					pastTime.setHours(pastTime.getHours() - 24);
					break;
				case "last_7_days":
					pastTime.setDate(pastTime.getDate() - 7);
					break;
				case "last_30_days":
					pastTime.setDate(pastTime.getDate() - 30);
					break;
				case "last_90_days":
					pastTime.setDate(pastTime.getDate() - 90);
					break;
				case "last_180_days":
					pastTime.setDate(pastTime.getDate() - 180);
					break;
				case "last_1_year":
					pastTime.setFullYear(pastTime.getFullYear() - 1);
					break;
				case "all_time":
					pastTime.setFullYear(0);
					break;
			}
			auditLogsQuery = auditLogsQuery.where("created_at", ">=", pastTime);
			totalCountQuery = totalCountQuery.where("created_at", ">=", pastTime);
		}

		const auditLogs = await auditLogsQuery.execute();
		const totalCount = await totalCountQuery.executeTakeFirstOrThrow();

		const totalPages = Math.ceil(totalCount.count / per_page);

		return {
			auditLogs,
			totalPages,
		};
	};
}
