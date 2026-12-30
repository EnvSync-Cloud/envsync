import { v4 as uuidv4 } from "uuid";
import { type Kysely, sql } from "kysely";

import { JsonValue, DB } from "@/libs/db";
import infoLogs, { LogTypes } from "@/libs/logger";
import type { Database } from "@/types/db";

import { AUDIT_GENESIS_HASH, createOrgSerialQueue, nextAuditLink } from "./audit-chain";
import { LogForwardingService } from "./log-forwarding.service";
import { WebhookService } from "./webhook.service";

const MAX_DELIVERY_ATTEMPTS = 5;
const DELIVERY_BACKOFF_MS = 2_000;
const POLL_INTERVAL_MS = 500;

export type AuditOutboxPayload = {
	action: string;
	org_id: string;
	user_id: string;
	details_json: string;
	message: string;
	webhook_message: string;
	app_id?: string;
	timestamp: string;
	forwarded: {
		action: string;
		org_id: string;
		user_id: string;
		message: string;
		details: Record<string, unknown>;
	};
	analytics_details: Record<string, unknown>;
};

export type AuditOutboxInsert = {
	id: string;
	orgId: string;
	payload: AuditOutboxPayload;
	createdAt: Date;
};

type AuditDelivery = {
	id: string;
	attempts: number;
	createdAt: Date;
	updatedAt: Date;
	payload: AuditOutboxPayload;
};

type HashStep =
	| { kind: "empty" }
	| { kind: "failed" }
	| { kind: "ready"; delivery: AuditDelivery };

/**
 * sync keeps the hash row visible before notifyAuditSystem returns (test suites).
 * production and development return after the outbox insert.
 */
export function auditOutboxRunsInline(
	nodeEnv: string | undefined = process.env.NODE_ENV,
	mode: string | null | undefined = process.env.AUDIT_OUTBOX_MODE,
): boolean {
	const normalized = mode?.trim().toLowerCase();
	if (normalized === "sync" || normalized === "inline" || normalized === "1" || normalized === "true") {
		return true;
	}
	if (normalized === "async" || normalized === "0" || normalized === "false") {
		return false;
	}
	return nodeEnv === "test";
}

/** Insert compiled by the request path. It is a plain INSERT, not a chain lock. */
export function buildAuditOutboxInsert(db: Kysely<Database>, row: AuditOutboxInsert) {
	return db.insertInto("audit_outbox").values({
		id: row.id,
		org_id: row.orgId,
		payload: new JsonValue(row.payload) as unknown as Record<string, unknown>,
		status: "pending",
		attempts: 0,
		created_at: row.createdAt,
		updated_at: row.createdAt,
	});
}

/** Chain-head lock. Only the worker query uses FOR UPDATE. */
export function buildAuditChainHeadQuery(db: Kysely<Database>, orgId: string) {
	return db
		.selectFrom("audit_log")
		.select(["entry_hash", "created_at"])
		.where("org_id", "=", orgId)
		.where("entry_hash", "is not", null)
		.orderBy("created_at", "desc")
		.limit(1)
		.forUpdate();
}

export async function submitAuditOutbox(input: {
	inline: boolean;
	insert: () => Promise<void>;
	drain: () => Promise<void>;
}): Promise<void> {
	await input.insert();
	if (input.inline) {
		await input.drain();
		return;
	}
	void input.drain().catch(error => {
		infoLogs(
			`Audit outbox drain rejected: ${errorText(error)}`,
			LogTypes.ERROR,
			"AuditOutbox",
		);
	});
}

const runExclusive = createOrgSerialQueue();
let pollTimer: ReturnType<typeof setInterval> | null = null;

export function auditOutboxWorkerIsRunning(): boolean {
	return pollTimer !== null;
}

/**
 * Background poller for the long-running API process only.
 * Call this from registerBackgroundHandlers, not from notifyAuditSystem.
 * The timer is unref'd, but each poll still checks out a pooled connection.
 * In a short-lived CLI that is enough to refresh idleTimeoutMillis forever.
 */
export function startAuditOutboxWorker(): void {
	if (auditOutboxRunsInline()) return;
	if (pollTimer) return;
	pollTimer = setInterval(() => {
		void pollAuditOutbox();
	}, POLL_INTERVAL_MS);
	if (typeof pollTimer.unref === "function") pollTimer.unref();
	void pollAuditOutbox();
}

export function stopAuditOutboxWorkerForTests(): void {
	if (!pollTimer) return;
	clearInterval(pollTimer);
	pollTimer = null;
}

export async function enqueueAuditOutbox(row: AuditOutboxInsert): Promise<"queued" | "missing_table"> {
	const db = await DB.getInstance();
	try {
		await buildAuditOutboxInsert(db, row).execute();
		return "queued";
	} catch (error) {
		if (isUndefinedTable(error)) return "missing_table";
		throw error;
	}
}

export function drainAuditOrg(orgId: string): Promise<void> {
	return runExclusive(orgId, () => drainAuditOrgBody(orgId));
}

export async function pollAuditOutbox(): Promise<void> {
	try {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("audit_outbox")
			.select("org_id")
			.distinct()
			.where("status", "in", ["pending", "dispatching"])
			.execute();
		for (const row of rows) {
			void drainAuditOrg(row.org_id).catch(error => {
				infoLogs(
					`Audit outbox poll failed for ${row.org_id}: ${errorText(error)}`,
					LogTypes.ERROR,
					"AuditOutbox",
				);
			});
		}
	} catch (error) {
		if (isUndefinedTable(error)) return;
		infoLogs(`Audit outbox poll failed: ${errorText(error)}`, LogTypes.ERROR, "AuditOutbox");
	}
}

async function drainAuditOrgBody(orgId: string): Promise<void> {
	const freshIds = new Set<string>();
	for (;;) {
		const step = await hashNextPendingAudit(orgId);
		if (step.kind === "empty") break;
		if (step.kind === "failed") continue;
		freshIds.add(step.delivery.id);
	}
	const rows = await loadDispatching(orgId);
	rows.sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime() || left.id.localeCompare(right.id));
	for (const row of rows) {
		const firstAttempt = freshIds.has(row.id);
		if (!firstAttempt && Date.now() - row.updatedAt.getTime() < DELIVERY_BACKOFF_MS) break;
		const delivered = await dispatchAndDelete(row);
		if (!delivered) break;
	}
}

async function hashNextPendingAudit(orgId: string): Promise<HashStep> {
	const db = await DB.getInstance();
	return db.transaction().execute(async trx => {
		await sql`select pg_advisory_xact_lock(hashtext('envsync-audit'), hashtext(${orgId}))`.execute(trx);
		const row = await trx
			.selectFrom("audit_outbox")
			.selectAll()
			.where("org_id", "=", orgId)
			.where("status", "=", "pending")
			.orderBy("created_at", "asc")
			.orderBy("id", "asc")
			.limit(1)
			.forUpdate()
			.executeTakeFirst();
		if (!row) return { kind: "empty" };

		const payload = parsePayload(row.payload);
		const latest = await buildAuditChainHeadQuery(trx as unknown as Kysely<Database>, orgId).executeTakeFirst();
		let createdAt = new Date(payload.timestamp);
		if (Number.isNaN(createdAt.getTime())) createdAt = new Date();
		if (latest?.created_at) {
			const latestMs = new Date(latest.created_at).getTime();
			if (createdAt.getTime() <= latestMs) createdAt = new Date(latestMs + 1);
		}
		const timestamp = createdAt.toISOString();
		const link = nextAuditLink(latest?.entry_hash || AUDIT_GENESIS_HASH, {
			timestamp,
			action: payload.action,
			orgId: payload.org_id,
			userId: payload.user_id,
			details: payload.details_json,
		});
		const attempts = Number(row.attempts ?? 0) + 1;
		const now = new Date();

		await sql`savepoint audit_outbox_hash`.execute(trx);
		try {
			await trx
				.insertInto("audit_log")
				.values({
					id: uuidv4(),
					action: payload.action,
					org_id: payload.org_id,
					user_id: payload.user_id,
					details: payload.details_json,
					message: payload.message,
					previous_hash: link.previousHash,
					entry_hash: link.entryHash,
					created_at: createdAt,
					updated_at: createdAt,
				})
				.execute();
			await sql`release savepoint audit_outbox_hash`.execute(trx);
		} catch (error) {
			await sql`rollback to savepoint audit_outbox_hash`.execute(trx);
			await trx
				.updateTable("audit_outbox")
				.set({ status: "failed", attempts, updated_at: now })
				.where("id", "=", row.id)
				.execute();
			infoLogs(
				`Audit outbox row ${row.id} failed to hash: ${errorText(error)}`,
				LogTypes.ERROR,
				"AuditOutbox",
			);
			return { kind: "failed" };
		}

		await trx
			.updateTable("audit_outbox")
			.set({ status: "dispatching", attempts, updated_at: now })
			.where("id", "=", row.id)
			.execute();
		return {
			kind: "ready",
			delivery: {
				id: row.id,
				attempts,
				createdAt: new Date(row.created_at),
				updatedAt: now,
				payload,
			},
		};
	});
}

async function loadDispatching(orgId: string): Promise<AuditDelivery[]> {
	const db = await DB.getInstance();
	const rows = await db
		.selectFrom("audit_outbox")
		.selectAll()
		.where("org_id", "=", orgId)
		.where("status", "=", "dispatching")
		.where("attempts", "<", MAX_DELIVERY_ATTEMPTS + 1)
		.orderBy("created_at", "asc")
		.execute();
	return rows.map(row => ({
		id: row.id,
		attempts: Number(row.attempts ?? 0),
		createdAt: new Date(row.created_at),
		updatedAt: new Date(row.updated_at),
		payload: parsePayload(row.payload),
	}));
}

async function dispatchAndDelete(delivery: AuditDelivery): Promise<boolean> {
	const db = await DB.getInstance();
	try {
		await dispatchAuditSideEffects(delivery.payload);
		await db.deleteFrom("audit_outbox").where("id", "=", delivery.id).execute();
		return true;
	} catch (error) {
		const now = new Date();
		if (delivery.attempts >= MAX_DELIVERY_ATTEMPTS) {
			await db
				.updateTable("audit_outbox")
				.set({ status: "failed", updated_at: now })
				.where("id", "=", delivery.id)
				.execute();
			infoLogs(
				`Audit outbox row ${delivery.id} dropped side effects after ${delivery.attempts} attempts: ${errorText(error)}`,
				LogTypes.ERROR,
				"AuditOutbox",
			);
			return true;
		}
		await db
			.updateTable("audit_outbox")
			.set({ updated_at: now })
			.where("id", "=", delivery.id)
			.execute();
		infoLogs(
			`Audit outbox side effects will retry for ${delivery.id}: ${errorText(error)}`,
			LogTypes.ERROR,
			"AuditOutbox",
		);
		return false;
	}
}

export async function dispatchAuditSideEffects(payload: AuditOutboxPayload): Promise<void> {
	await WebhookService.triggerWebhook({
		event_type: payload.action as AuditActions,
		org_id: payload.org_id,
		user_id: payload.user_id,
		app_id: payload.app_id,
		message: payload.webhook_message,
	});
	try {
		await LogForwardingService.forwardAuditLog(payload.forwarded);
	} catch (error) {
		infoLogs(
			`Log forwarding rejected: ${errorText(error)}`,
			LogTypes.ERROR,
			"AuditOutbox",
		);
	}
	try {
		const { captureAuditAnalytics } = await import("@/libs/posthog");
		captureAuditAnalytics({
			action: payload.action,
			org_id: payload.org_id,
			user_id: payload.user_id,
			details: payload.analytics_details,
		});
	} catch {
		// Analytics is best-effort and must not keep the outbox row.
	}
}

/** Pre-migration fallback. The request thread locks the chain only when audit_outbox does not exist. */
export async function writeAuditLogInline(input: {
	action: string;
	orgId: string;
	userId: string;
	details: string;
	message: string;
	createdAt: Date;
	timestamp: string;
}): Promise<void> {
	const db = await DB.getInstance();
	await db.transaction().execute(async trx => {
		await sql`select pg_advisory_xact_lock(hashtext('envsync-audit'), hashtext(${input.orgId}))`.execute(trx);
		let previousHash = AUDIT_GENESIS_HASH;
		try {
			const latest = await buildAuditChainHeadQuery(trx as unknown as Kysely<Database>, input.orgId).executeTakeFirst();
			if (latest?.entry_hash) previousHash = latest.entry_hash;
		} catch {
			// entry_hash is absent on a database that has not applied the hash migration.
		}
		const link = nextAuditLink(previousHash, {
			timestamp: input.timestamp,
			action: input.action,
			orgId: input.orgId,
			userId: input.userId,
			details: input.details,
		});
		await trx
			.insertInto("audit_log")
			.values({
				id: uuidv4(),
				action: input.action,
				org_id: input.orgId,
				user_id: input.userId,
				details: input.details,
				message: input.message,
				previous_hash: link.previousHash,
				entry_hash: link.entryHash,
				created_at: input.createdAt,
				updated_at: input.createdAt,
			})
			.execute();
	});
}

function parsePayload(value: unknown): AuditOutboxPayload {
	const raw = typeof value === "string" ? JSON.parse(value) as unknown : value;
	if (!raw || typeof raw !== "object") {
		throw new Error("audit outbox payload is empty");
	}
	return raw as AuditOutboxPayload;
}

function isUndefinedTable(error: unknown): boolean {
	return postgresCode(error) === "42P01";
}

function postgresCode(error: unknown): string | undefined {
	if (!error || typeof error !== "object") return undefined;
	if ("code" in error && typeof error.code === "string") return error.code;
	if ("cause" in error) return postgresCode((error as { cause?: unknown }).cause);
	return undefined;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
