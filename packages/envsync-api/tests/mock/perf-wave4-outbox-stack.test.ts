import { describe, expect, test } from "bun:test";
import {
	DummyDriver,
	Kysely,
	PostgresAdapter,
	PostgresIntrospector,
	PostgresQueryCompiler,
} from "kysely";

import { DB } from "@/libs/db";
import { up as applyAuditOutboxMigration } from "@/libs/db/migrations/20261230120000_audit_outbox";
import { resolvePostgresPoolConfig } from "@/libs/db/adapters/postgresql";
import { KMSClient, minikmsProtoLoadCount } from "@/libs/kms/kms-client";
import { AUDIT_GENESIS_HASH, AuditLogService, computeAuditEntryHash } from "@/services/audit_log.service";
import { linkAuditChain, createOrgSerialQueue } from "@/services/audit-chain";
import {
	auditOutboxRunsInline,
	auditOutboxWorkerIsRunning,
	buildAuditChainHeadQuery,
	buildAuditOutboxInsert,
	drainAuditOrg,
	enqueueAuditOutbox,
	stopAuditOutboxWorkerForTests,
	submitAuditOutbox,
	type AuditOutboxPayload,
} from "@/services/audit-outbox";
import type { Database } from "@/types/db";

import { seedOrg } from "../helpers/db";

function compileDb() {
	return new Kysely<Database>({
		dialect: {
			createAdapter: () => new PostgresAdapter(),
			createDriver: () => new DummyDriver(),
			createIntrospector: db => new PostgresIntrospector(db),
			createQueryCompiler: () => new PostgresQueryCompiler(),
		},
	});
}

function chainPayload(orgId: string, userId: string, marker: string, timestamp: string): AuditOutboxPayload {
	return {
		action: "app_created",
		org_id: orgId,
		user_id: userId,
		details_json: JSON.stringify({ marker }),
		message: marker,
		webhook_message: marker,
		timestamp,
		forwarded: {
			action: "app_created",
			org_id: orgId,
			user_id: userId,
			message: marker,
			details: { marker },
		},
		analytics_details: { marker },
	};
}

type ChainRow = {
	previous_hash?: string | null;
	entry_hash?: string | null;
	created_at: Date | string;
	action: string;
	org_id: string;
	user_id: string;
	details: string;
	message: string;
};

async function ensureAuditOutbox(): Promise<void> {
	const db = await DB.getInstance();
	await applyAuditOutboxMigration(db);
	await applyAuditOutboxMigration(db);
}

function expectIntactChain(rows: ChainRow[]) {
	let previous = AUDIT_GENESIS_HASH;
	for (const row of rows) {
		expect(row.previous_hash).toBe(previous);
		const timestamp = new Date(row.created_at).toISOString();
		const hash = computeAuditEntryHash(
			previous,
			timestamp,
			row.action,
			row.org_id,
			row.user_id,
			row.details,
		);
		expect(row.entry_hash).toBe(hash);
		previous = row.entry_hash ?? "";
	}
}

describe("audit outbox enqueue", () => {
	test("the request insert does not lock the hash chain", () => {
		const db = compileDb();
		const createdAt = new Date("2026-12-30T00:00:00.000Z");
		const insertSql = buildAuditOutboxInsert(db, {
			id: "outbox-1",
			orgId: "org-1",
			createdAt,
			payload: chainPayload("org-1", "user-1", "queued", createdAt.toISOString()),
		}).compile().sql.toLowerCase();
		const headSql = buildAuditChainHeadQuery(db, "org-1").compile().sql.toLowerCase();

		expect(insertSql).toContain("insert into");
		expect(insertSql).toContain("audit_outbox");
		expect(insertSql).not.toContain("for update");
		expect(headSql).toContain("for update");
		expect(headSql).toContain("audit_log");
	});

	test("async submit returns before the drain finishes", async () => {
		let release = () => {};
		const gate = new Promise<void>(resolve => {
			release = resolve;
		});
		let finished = false;
		await submitAuditOutbox({
			inline: false,
			insert: async () => {},
			drain: async () => {
				await gate;
				finished = true;
			},
		});
		expect(finished).toBe(false);
		release();
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(finished).toBe(true);
	});

	test("inline submit waits for the drain", async () => {
		let ran = false;
		await submitAuditOutbox({
			inline: true,
			insert: async () => {},
			drain: async () => {
				ran = true;
			},
		});
		expect(ran).toBe(true);
	});

	test("production defaults to the background worker", () => {
		expect(auditOutboxRunsInline("production", null)).toBe(false);
		expect(auditOutboxRunsInline("development", null)).toBe(false);
		expect(auditOutboxRunsInline("test", null)).toBe(true);
		expect(auditOutboxRunsInline("production", "sync")).toBe(true);
		expect(auditOutboxRunsInline("production", "async")).toBe(false);
	});

	test("enqueue leaves the chain untouched until the worker runs", async () => {
		await ensureAuditOutbox();
		const seed = await seedOrg();
		const db = await DB.getInstance();
		const createdAt = new Date();
		const id = crypto.randomUUID();
		await enqueueAuditOutbox({
			id,
			orgId: seed.org.id,
			createdAt,
			payload: chainPayload(seed.org.id, seed.masterUser.id, "before-drain", createdAt.toISOString()),
		});

		const before = await db.selectFrom("audit_log").selectAll().where("org_id", "=", seed.org.id).execute();
		const queued = await db.selectFrom("audit_outbox").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
		expect(before).toHaveLength(0);
		expect(queued.status).toBe("pending");
		expect(queued.attempts).toBe(0);

		await drainAuditOrg(seed.org.id);
		const after = await db
			.selectFrom("audit_log")
			.selectAll()
			.where("org_id", "=", seed.org.id)
			.orderBy("created_at", "asc")
			.execute();
		expectIntactChain(after);
		expect(after).toHaveLength(1);
		const remaining = await db.selectFrom("audit_outbox").selectAll().where("org_id", "=", seed.org.id).execute();
		expect(remaining).toHaveLength(0);
	});
});

describe("audit outbox worker", () => {
	test("an async audit write does not arm the background poller", async () => {
		stopAuditOutboxWorkerForTests();
		const previous = process.env.AUDIT_OUTBOX_MODE;
		process.env.AUDIT_OUTBOX_MODE = "async";
		try {
			await ensureAuditOutbox();
			const seed = await seedOrg();
			await AuditLogService.notifyAuditSystem({
				action: "app_created",
				org_id: seed.org.id,
				user_id: seed.masterUser.id,
				message: "cli-safe",
				details: { marker: "cli-safe" },
			});
			expect(auditOutboxWorkerIsRunning()).toBe(false);
			await drainAuditOrg(seed.org.id);
		} finally {
			if (previous === undefined) delete process.env.AUDIT_OUTBOX_MODE;
			else process.env.AUDIT_OUTBOX_MODE = previous;
			stopAuditOutboxWorkerForTests();
		}
	});

	test("links each org on its own chain in enqueue order", () => {
		const linked = linkAuditChain([
			{ id: "a2", orgId: "a", userId: "ua", action: "app_updated", details: "second", timestamp: "t2", createdAtMs: 2 },
			{ id: "b1", orgId: "b", userId: "ub", action: "org_updated", details: "other", timestamp: "tb", createdAtMs: 2 },
			{ id: "a1", orgId: "a", userId: "ua", action: "app_created", details: "first", timestamp: "t1", createdAtMs: 1 },
		]);
		const orgA = linked.get("a") ?? [];
		const orgB = linked.get("b") ?? [];
		expect(orgA.map(row => row.details)).toEqual(["first", "second"]);
		expect(orgA[0]?.previousHash).toBe(AUDIT_GENESIS_HASH);
		expect(orgA[1]?.previousHash).toBe(orgA[0]?.entryHash);
		expect(orgB[0]?.previousHash).toBe(AUDIT_GENESIS_HASH);
		expect(orgB[0]?.entryHash).not.toBe(orgA[0]?.entryHash);
		expect(orgA[1]?.entryHash).toBe(computeAuditEntryHash(
			orgA[0]?.entryHash ?? "",
			"t2",
			"app_updated",
			"a",
			"ua",
			"second",
		));
	});

	test("a slow org does not block another org's queue", async () => {
		const run = createOrgSerialQueue();
		const order: string[] = [];
		const first = run("a", async () => {
			await new Promise(resolve => setTimeout(resolve, 30));
			order.push("a1");
		});
		const other = run("b", async () => {
			order.push("b1");
		});
		const second = run("a", async () => {
			order.push("a2");
		});
		await Promise.all([first, other, second]);
		expect(order.indexOf("a1")).toBeLessThan(order.indexOf("a2"));
		expect(order).toContain("b1");
	});

	test("persisted chains stay verifiable per org, including concurrent writes", async () => {
		await ensureAuditOutbox();
		const left = await seedOrg();
		const right = await seedOrg();
		const db = await DB.getInstance();
		await AuditLogService.notifyAuditSystem({
			action: "app_created",
			org_id: left.org.id,
			user_id: left.masterUser.id,
			message: "left-1",
			details: { marker: "left-1" },
		});
		await AuditLogService.notifyAuditSystem({
			action: "org_updated",
			org_id: right.org.id,
			user_id: right.masterUser.id,
			message: "right-1",
			details: { marker: "right-1" },
		});
		await AuditLogService.notifyAuditSystem({
			action: "app_updated",
			org_id: left.org.id,
			user_id: left.masterUser.id,
			message: "left-2",
			details: { marker: "left-2" },
		});
		await Promise.all(Array.from({ length: 6 }, (_, index) => AuditLogService.notifyAuditSystem({
			action: "app_viewed",
			org_id: left.org.id,
			user_id: left.masterUser.id,
			message: `left-burst-${index}`,
			details: { marker: `left-burst-${index}` },
		})));

		const leftRows = await db
			.selectFrom("audit_log")
			.selectAll()
			.where("org_id", "=", left.org.id)
			.orderBy("created_at", "asc")
			.execute();
		const rightRows = await db
			.selectFrom("audit_log")
			.selectAll()
			.where("org_id", "=", right.org.id)
			.orderBy("created_at", "asc")
			.execute();
		expect(leftRows.map(row => row.action)).toEqual([
			"app_created",
			"app_updated",
			...Array.from({ length: 6 }, () => "app_viewed"),
		]);
		expect(rightRows.map(row => row.action)).toEqual(["org_updated"]);
		expectIntactChain(leftRows);
		expectIntactChain(rightRows);
		const leftHashes = new Set(leftRows.map(row => row.entry_hash));
		expect(rightRows.some(row => leftHashes.has(row.entry_hash))).toBe(false);
	});
});

describe("single-pod stack defaults", () => {
	test("production pool keeps 25 connections, warms 2, and sets statement guards", () => {
		expect(resolvePostgresPoolConfig({ NODE_ENV: "production" })).toEqual({
			max: 25,
			min: 2,
			application_name: "envsync-api",
			statement_timeout: 120_000,
			idle_in_transaction_session_timeout: 60_000,
		});
		expect(resolvePostgresPoolConfig({ NODE_ENV: "development" }).statement_timeout).toBeUndefined();
		expect(resolvePostgresPoolConfig({ NODE_ENV: "development" }).min).toBe(0);
		expect(resolvePostgresPoolConfig({
			NODE_ENV: "production",
			DB_POOL_MAX: "40",
			DB_POOL_MIN: "4",
			DB_STATEMENT_TIMEOUT_MS: "5000",
		})).toMatchObject({ max: 40, min: 4, statement_timeout: 5_000 });
	});

	test("one KMS client shares a single gRPC channel and loads protos once", () => {
		const before = minikmsProtoLoadCount();
		const first = KMSClient.forTests();
		const second = KMSClient.forTests();
		try {
			expect(minikmsProtoLoadCount()).toBe(before === 0 ? 1 : before);
			const firstChannels = first.stubChannelsForTests();
			const secondChannels = second.stubChannelsForTests();
			expect(firstChannels).toHaveLength(5);
			expect(new Set(firstChannels).size).toBe(1);
			expect(firstChannels[0]).toBe(first.sharedGrpcChannel());
			expect(new Set(secondChannels).size).toBe(1);
			expect(second.sharedGrpcChannel()).not.toBe(first.sharedGrpcChannel());
		} finally {
			first.closeForTests();
			second.closeForTests();
		}
	});
});
