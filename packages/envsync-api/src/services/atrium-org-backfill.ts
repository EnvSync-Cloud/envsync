import { createHash } from "node:crypto";

import { setAtriumManagementMinInterval, sanitizeAtriumDetail } from "@/helpers/atrium-management";
import { DB } from "@/libs/db";
import {
	ensureAtriumMemberForTenant,
	ensureAtriumOrgForTenant,
	planAtriumTenantBackfill,
	recordAtriumMemberRemoval,
	STORED_ATRIUM_ORG_MISSING,
	type AtriumBackfillOrgAction,
	type AtriumTenantBackfillPlan,
} from "@/services/atrium-org-link.service";

/**
 * Backfill EnvSync tenants and active memberships into Atrium.
 *
 * EnvSync is the source of truth. The directory user id is `users.auth_service_id`,
 * written when the user is created. This script does not create Atrium users.
 * A membership with no directory id is skipped.
 *
 * Default mode is dry-run: database reads and Atrium GETs only, plus the
 * management token request those reads need. `--apply` calls
 * `ensureAtriumOrgForTenant` and `ensureAtriumMemberForTenant`, and records
 * member removals. A stored Atrium id that is no longer found is a conflict.
 * The slug is not used to adopt or create a replacement.
 *
 * Resume by re-running. Linked tenants and linked members are skipped, so a
 * second run does not create or update them again.
 */

const DEFAULT_BATCH_SIZE = 25;
const DEFAULT_DELAY_MS = 200;
const MAX_BATCH_SIZE = 500;
const MAX_DELAY_MS = 60_000;
const ORG_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

export type AtriumBackfillOptions = {
	apply: boolean;
	batchSize: number;
	delayMs: number;
	/** Null scans every tenant. A list limits the scan to those ids. */
	orgIds: string[] | null;
	afterOrgId: string | null;
};

export type AtriumBackfillSummary = {
	orgs: number;
	pages: number;
	create_atrium_org: number;
	link_by_slug: number;
	already_linked: number;
	update_profile: number;
	member_add: number;
	member_remove: number;
	member_role_update: number;
	member_already_linked: number;
	member_skipped_no_atrium_user: number;
	member_skipped_inactive: number;
	org_skipped: number;
	member_skipped_org: number;
	conflicts: number;
	failures: number;
	creates: number;
	updates: number;
	skips: number;
};

export type AtriumBackfillHooks = {
	/** Called after an org is handled. Throw to stop the process, as a crash would. */
	afterOrg?: (orgId: string) => void | Promise<void>;
};

type OrgOutcome = "create" | "link" | "update" | "already" | "skip" | "conflict" | "failure";

const HELP = [
	"Usage: bun run atrium:backfill [--apply] [--batch-size N] [--delay-ms N] [--rps N] [--org ID] [--after-org ID]",
	"",
	"Default is dry-run. It prints planned counts and does not write EnvSync or change Atrium organizations or memberships.",
	"The management token request is the only POST, and only so the reads can authenticate.",
	"--apply performs the writes. On production, dry-run first. --apply needs the owner's approval.",
	`--batch-size   default ${DEFAULT_BATCH_SIZE}, maximum ${MAX_BATCH_SIZE}`,
	`--delay-ms     default ${DEFAULT_DELAY_MS}. Gap between Atrium management HTTP calls. 0 disables it.`,
	"--rps          requests per second cap. With --delay-ms, the slower rate is used.",
	"--org          one EnvSync tenant id",
	"--after-org    start after this tenant id in ascending id order",
	"",
	"Resume by re-running the same command. Already linked work is skipped.",
	"Exit 0 when nothing failed or conflicted, 1 when a failure remains, 2 when a conflict remains.",
].join("\n");

export function backfillPublicId(value: string): string {
	return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

export function backfillExitCode(summary: Pick<AtriumBackfillSummary, "conflicts" | "failures">): number {
	if (summary.conflicts > 0) return 2;
	if (summary.failures > 0) return 1;
	return 0;
}

export function parseAtriumBackfillArgs(
	argv: string[],
): { ok: true; options: AtriumBackfillOptions } | { ok: false; exitCode: number; error: string } {
	let apply = false;
	let batchSize = DEFAULT_BATCH_SIZE;
	let delayMs = DEFAULT_DELAY_MS;
	let delayExplicit = false;
	let rps: number | null = null;
	let orgId: string | null = null;
	let afterOrgId: string | null = null;
	const seen = new Set<string>();

	const take = (index: number, flag: string): string | null => {
		const value = argv[index + 1];
		if (!value || value.startsWith("--")) return null;
		return value;
	};

	for (let index = 0; index < argv.length; index += 1) {
		const flag = argv[index];
		if (!flag || !flag.startsWith("--")) {
			return { ok: false, exitCode: 1, error: "Unexpected argument. Pass --help for usage." };
		}
		if (seen.has(flag)) return { ok: false, exitCode: 1, error: `${flag} was passed more than once` };
		seen.add(flag);
		if (flag === "--help") return { ok: false, exitCode: 0, error: HELP };
		if (flag === "--apply") {
			apply = true;
			continue;
		}
		const value = take(index, flag);
		if (value === null) return { ok: false, exitCode: 1, error: `${flag} needs a value` };
		index += 1;
		if (flag === "--batch-size") {
			if (!/^\d+$/.test(value)) return { ok: false, exitCode: 1, error: "--batch-size must be a whole number" };
			batchSize = Number(value);
			if (batchSize < 1 || batchSize > MAX_BATCH_SIZE) {
				return { ok: false, exitCode: 1, error: `--batch-size must be from 1 to ${MAX_BATCH_SIZE}` };
			}
			continue;
		}
		if (flag === "--delay-ms") {
			if (!/^\d+$/.test(value)) return { ok: false, exitCode: 1, error: "--delay-ms must be a whole number" };
			delayMs = Number(value);
			delayExplicit = true;
			if (delayMs > MAX_DELAY_MS) {
				return { ok: false, exitCode: 1, error: `--delay-ms must be from 0 to ${MAX_DELAY_MS}` };
			}
			continue;
		}
		if (flag === "--rps") {
			if (!/^\d+(\.\d+)?$/.test(value)) return { ok: false, exitCode: 1, error: "--rps must be a positive number" };
			rps = Number(value);
			if (!(rps > 0) || rps > 1000) return { ok: false, exitCode: 1, error: "--rps must be from above 0 to 1000" };
			continue;
		}
		if (flag === "--org" || flag === "--after-org") {
			if (!ORG_ID.test(value)) return { ok: false, exitCode: 1, error: `${flag} has an invalid id` };
			if (flag === "--org") orgId = value;
			else afterOrgId = value;
			continue;
		}
		return { ok: false, exitCode: 1, error: `Unknown flag ${flag}` };
	}

	if (orgId && afterOrgId) {
		return { ok: false, exitCode: 1, error: "Pass either --org or --after-org" };
	}
	if (rps !== null) {
		const rpsDelay = Math.min(MAX_DELAY_MS, Math.ceil(1000 / rps));
		delayMs = delayExplicit ? Math.max(delayMs, rpsDelay) : rpsDelay;
	}
	return {
		ok: true,
		options: {
			apply,
			batchSize,
			delayMs,
			orgIds: orgId ? [orgId] : null,
			afterOrgId,
		},
	};
}

function emptySummary(): AtriumBackfillSummary {
	return {
		orgs: 0,
		pages: 0,
		create_atrium_org: 0,
		link_by_slug: 0,
		already_linked: 0,
		update_profile: 0,
		member_add: 0,
		member_remove: 0,
		member_role_update: 0,
		member_already_linked: 0,
		member_skipped_no_atrium_user: 0,
		member_skipped_inactive: 0,
		org_skipped: 0,
		member_skipped_org: 0,
		conflicts: 0,
		failures: 0,
		creates: 0,
		updates: 0,
		skips: 0,
	};
}

function rollup(summary: AtriumBackfillSummary) {
	summary.creates = summary.create_atrium_org + summary.member_add;
	summary.updates =
		summary.link_by_slug +
		summary.update_profile +
		summary.member_role_update +
		summary.member_remove;
	summary.skips =
		summary.already_linked +
		summary.member_already_linked +
		summary.member_skipped_no_atrium_user +
		summary.member_skipped_inactive +
		summary.org_skipped +
		summary.member_skipped_org;
}

function summaryLine(summary: AtriumBackfillSummary): string {
	const keys = [
		"creates",
		"updates",
		"skips",
		"create_atrium_org",
		"link_by_slug",
		"already_linked",
		"update_profile",
		"member_add",
		"member_remove",
		"member_role_update",
		"member_already_linked",
		"member_skipped_no_atrium_user",
		"member_skipped_inactive",
		"org_skipped",
		"member_skipped_org",
		"conflicts",
		"failures",
		"pages",
		"orgs",
	] as const;
	return `summary ${keys.map(key => `${key}=${summary[key]}`).join(" ")}`;
}

function safeDetail(value: string): string {
	return sanitizeAtriumDetail(value).replace(/["@]/g, "");
}

function orgLine(orgId: string, action: string, detail: string): string {
	const id = backfillPublicId(orgId);
	if (!detail) return `org id=${id} action=${action}`;
	return `org id=${id} action=${action} detail="${safeDetail(detail)}"`;
}

function memberLine(orgId: string, authServiceId: string, action: string): string {
	return `member org=${backfillPublicId(orgId)} user=${backfillPublicId(authServiceId)} action=${action}`;
}

function outcomeAction(outcome: OrgOutcome): AtriumBackfillOrgAction {
	if (outcome === "create") return "create_atrium_org";
	if (outcome === "link") return "link_by_slug";
	if (outcome === "update") return "update_profile";
	if (outcome === "already") return "already_linked";
	if (outcome === "skip") return "skip";
	if (outcome === "conflict") return "conflict";
	return "failure";
}

function countOrg(summary: AtriumBackfillSummary, outcome: OrgOutcome) {
	if (outcome === "create") summary.create_atrium_org += 1;
	else if (outcome === "link") summary.link_by_slug += 1;
	else if (outcome === "update") summary.update_profile += 1;
	else if (outcome === "already") summary.already_linked += 1;
	else if (outcome === "skip") summary.org_skipped += 1;
	else if (outcome === "conflict") summary.conflicts += 1;
	else summary.failures += 1;
}

function dryOutcome(action: AtriumBackfillOrgAction): OrgOutcome {
	if (action === "create_atrium_org") return "create";
	if (action === "link_by_slug") return "link";
	if (action === "update_profile") return "update";
	if (action === "already_linked") return "already";
	if (action === "skip") return "skip";
	if (action === "conflict") return "conflict";
	return "failure";
}

async function readOrgLink(orgId: string) {
	const db = await DB.getInstance();
	return db
		.selectFrom("atrium_org_link")
		.select(["status", "last_error"])
		.where("org_id", "=", orgId)
		.executeTakeFirst();
}

async function readMemberLink(orgId: string, authServiceId: string) {
	const db = await DB.getInstance();
	return db
		.selectFrom("atrium_org_member_link")
		.select(["status", "action"])
		.where("org_id", "=", orgId)
		.where("auth_service_id", "=", authServiceId)
		.executeTakeFirst();
}

async function applyOrg(plan: AtriumTenantBackfillPlan): Promise<{ outcome: OrgOutcome; detail: string }> {
	if (plan.action === "skip") return { outcome: "skip", detail: plan.detail };
	if (plan.action === "already_linked") return { outcome: "already", detail: "" };
	const result = await ensureAtriumOrgForTenant(plan.orgId);
	const row = await readOrgLink(plan.orgId);
	const error = row?.last_error ?? "";
	if (
		error.includes("already linked to another tenant") ||
		error === STORED_ATRIUM_ORG_MISSING
	) {
		return { outcome: "conflict", detail: error };
	}
	if (result.status === "linked" && !error) {
		if (plan.action === "create_atrium_org") return { outcome: "create", detail: "" };
		if (plan.action === "link_by_slug") return { outcome: "link", detail: "" };
		return { outcome: "update", detail: "" };
	}
	return { outcome: "failure", detail: error || plan.detail || "Atrium organization sync failed" };
}

export async function runAtriumOrgBackfill(
	options: AtriumBackfillOptions,
	hooks?: AtriumBackfillHooks,
): Promise<{ exitCode: number; lines: string[]; summary: AtriumBackfillSummary }> {
	const summary = emptySummary();
	const lines: string[] = [];
	const batchSize = Math.min(Math.max(Math.floor(options.batchSize) || 1, 1), MAX_BATCH_SIZE);
	const delayMs = Math.min(Math.max(Math.floor(options.delayMs) || 0, 0), MAX_DELAY_MS);
	const orgLabel =
		options.orgIds?.length === 1 ? backfillPublicId(options.orgIds[0] ?? "") : options.orgIds ? "list" : "all";
	const afterLabel = options.afterOrgId ? backfillPublicId(options.afterOrgId) : "none";
	lines.push(
		`atrium-org-backfill mode=${options.apply ? "apply" : "dry-run"} batch_size=${batchSize} delay_ms=${delayMs} org=${orgLabel} after_org=${afterLabel}`,
	);

	setAtriumManagementMinInterval(delayMs);
	try {
		if (options.orgIds?.length === 1 && !options.afterOrgId) {
			const only = options.orgIds[0] ?? "";
			const db = await DB.getInstance();
			const exists = await db.selectFrom("orgs").select(["id"]).where("id", "=", only).executeTakeFirst();
			if (!exists) {
				summary.failures += 1;
				summary.orgs += 1;
				lines.push(orgLine(only, "failure", "tenant was not found"));
				rollup(summary);
				lines.push(summaryLine(summary));
				return { exitCode: backfillExitCode(summary), lines, summary };
			}
		}

		let cursor = options.afterOrgId;
		for (;;) {
			const db = await DB.getInstance();
			let query = db.selectFrom("orgs").select(["id"]).orderBy("id", "asc");
			if (cursor) query = query.where("id", ">", cursor);
			if (options.orgIds) {
				if (options.orgIds.length === 0) break;
				query = query.where("id", "in", options.orgIds);
			}
			const rows = await query.limit(batchSize).execute();
			if (rows.length === 0) break;
			summary.pages += 1;
			for (const row of rows) {
				try {
					await handleOrg(row.id, options.apply, summary, lines);
				} catch (error) {
					summary.failures += 1;
					const message = error instanceof Error ? error.message : "backfill failed";
					lines.push(orgLine(row.id, "failure", message));
				}
				summary.orgs += 1;
				cursor = row.id;
				if (hooks?.afterOrg) await hooks.afterOrg(row.id);
			}
			if (rows.length < batchSize) break;
		}
	} finally {
		setAtriumManagementMinInterval(0);
	}

	rollup(summary);
	lines.push(summaryLine(summary));
	return { exitCode: backfillExitCode(summary), lines, summary };
}

async function handleOrg(
	orgId: string,
	apply: boolean,
	summary: AtriumBackfillSummary,
	lines: string[],
) {
	const plan = await planAtriumTenantBackfill(orgId);
	summary.member_skipped_no_atrium_user += plan.memberSkips.noAtriumUser;
	summary.member_skipped_inactive += plan.memberSkips.inactive;

	if (!apply) {
		countOrg(summary, dryOutcome(plan.action));
		lines.push(orgLine(orgId, plan.action, plan.detail));
		summary.member_skipped_org += plan.memberSkips.orgBlocked;
		if (plan.memberFailure) {
			summary.failures += 1;
			summary.member_skipped_org += plan.activeAuthServiceIds.length;
			lines.push(orgLine(orgId, "failure", plan.memberFailure));
		}
		for (const member of plan.members) {
			if (member.action === "add") {
				summary.member_add += 1;
				lines.push(memberLine(orgId, member.authServiceId, "add"));
			} else if (member.action === "remove") {
				summary.member_remove += 1;
				lines.push(memberLine(orgId, member.authServiceId, "remove"));
			} else if (member.action === "role_update") {
				summary.member_role_update += 1;
				lines.push(memberLine(orgId, member.authServiceId, "role_update"));
			} else {
				summary.member_already_linked += 1;
				lines.push(memberLine(orgId, member.authServiceId, "already_linked"));
			}
		}
		return;
	}

	const applied = await applyOrg(plan);
	countOrg(summary, applied.outcome);
	lines.push(orgLine(orgId, outcomeAction(applied.outcome), applied.detail));
	const orgBlocked = applied.outcome === "conflict" || applied.outcome === "failure" || applied.outcome === "skip";
	if (orgBlocked) {
		summary.member_skipped_org +=
			plan.memberSkips.orgBlocked > 0 ? plan.memberSkips.orgBlocked : plan.activeAuthServiceIds.length;
		return;
	}

	for (const authServiceId of plan.activeAuthServiceIds) {
		const planned = plan.members.find(member => member.authServiceId === authServiceId);
		if (!plan.memberFailure && planned?.action === "already_linked") {
			summary.member_already_linked += 1;
			lines.push(memberLine(orgId, authServiceId, "already_linked"));
			continue;
		}
		await ensureAtriumMemberForTenant(orgId, authServiceId);
		const row = await readMemberLink(orgId, authServiceId);
		if (row?.status === "linked" && row.action === "add") {
			if (!planned || planned.action === "add") {
				summary.member_add += 1;
				lines.push(memberLine(orgId, authServiceId, "add"));
			} else if (planned.action === "role_update") {
				summary.member_role_update += 1;
				lines.push(memberLine(orgId, authServiceId, "role_update"));
			} else {
				summary.member_already_linked += 1;
				lines.push(memberLine(orgId, authServiceId, "already_linked"));
			}
			continue;
		}
		summary.failures += 1;
		lines.push(memberLine(orgId, authServiceId, "failure"));
	}

	for (const member of plan.members) {
		if (member.action !== "remove") continue;
		await recordAtriumMemberRemoval(orgId, member.authServiceId);
		const row = await readMemberLink(orgId, member.authServiceId);
		if (row?.status === "linked" && row.action === "remove") {
			summary.member_remove += 1;
			lines.push(memberLine(orgId, member.authServiceId, "remove"));
			continue;
		}
		summary.failures += 1;
		lines.push(memberLine(orgId, member.authServiceId, "failure"));
	}
}
