import { randomUUID } from "node:crypto";

import type { Context } from "hono";
import { sql, type Kysely } from "kysely";

import { DB } from "@/libs/db";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { OrgProvisioningService } from "@/services/org-provisioning.service";
import { SystemStateService } from "@/services/system-state.service";
import type { Database } from "@/types/db";
import { config } from "@/utils/env";
import { isPasswordStrong } from "@/utils/password";

/**
 * Session advisory lock for first-visit create. try_lock, not a blocking
 * lock: waiters must not pin pool connections while the winner provisions.
 */
const FIRST_VISIT_LOCK_KEY = 481590159;

const FIRST_VISIT_COMPLETE = {
	error: "This install already has an organization.",
	code: "FIRST_VISIT_COMPLETE" as const,
};

const FIRST_VISIT_IN_PROGRESS = {
	error: "First-visit setup is already in progress.",
	code: "FIRST_VISIT_IN_PROGRESS" as const,
};

type SetupDb = Kysely<Database>;

type ClaimResult =
	| { ok: true; owner: string }
	| {
			ok: false;
			status: 409;
			error: string;
			code: "FIRST_VISIT_COMPLETE" | "FIRST_VISIT_IN_PROGRESS";
	  };

async function getOrgCount(db?: SetupDb) {
	const executor = db ?? (await DB.getInstance());
	const row = await executor
		.selectFrom("orgs")
		.select(({ fn }) => fn.count<string>("id").as("count"))
		.executeTakeFirstOrThrow();
	return Number(row.count);
}

/** Closed installs answer 409 before the setup-token check. */
export async function firstVisitClosedResponse(c: Context): Promise<Response | null> {
	if ((await getOrgCount()) === 0) return null;
	return c.json(FIRST_VISIT_COMPLETE, 409);
}

async function claimFirstVisit(db: SetupDb, owner: string): Promise<ClaimResult> {
	const inserted = await db
		.insertInto("first_visit_claim")
		.values({ id: "first", owner, created_at: new Date() })
		.onConflict(conflict => conflict.column("id").doNothing())
		.returning("id")
		.execute();
	if (inserted.length > 0) return { ok: true, owner };

	// Single conditional update. A live creator holds the advisory lock, so
	// this only reclaims a claim whose process died and left no organization.
	const stolen = await sql<{ owner: string }>`
		UPDATE first_visit_claim
		SET owner = ${owner}, created_at = now()
		WHERE id = 'first'
			AND created_at < now() - interval '2 minutes'
			AND NOT EXISTS (SELECT 1 FROM orgs)
		RETURNING owner
	`.execute(db);
	if (stolen.rows.length > 0) return { ok: true, owner };

	if ((await getOrgCount(db)) > 0) {
		return { ok: false, status: 409, ...FIRST_VISIT_COMPLETE };
	}
	return { ok: false, status: 409, ...FIRST_VISIT_IN_PROGRESS };
}

async function releaseOwnClaim(db: SetupDb, owner: string) {
	if ((await getOrgCount(db)) > 0) return;
	await db
		.deleteFrom("first_visit_claim")
		.where("id", "=", "first")
		.where("owner", "=", owner)
		.execute();
}

async function tryFirstVisitLock(db: SetupDb) {
	const result = await sql<{ locked: boolean }>`
		SELECT pg_try_advisory_lock(${FIRST_VISIT_LOCK_KEY}::bigint) AS locked
	`.execute(db);
	return result.rows[0]?.locked === true;
}

async function unlockFirstVisit(db: SetupDb) {
	await sql`SELECT pg_advisory_unlock(${FIRST_VISIT_LOCK_KEY}::bigint)`.execute(db);
}

export class SetupController {
	public static readonly status = async (c: Context) => {
		const orgCount = await getOrgCount();
		const policy = EditionPolicyService.getPolicySnapshot();
		const maxOrgs = policy.max_orgs ?? 1;
		const canCreate = maxOrgs === null ? true : orgCount < maxOrgs;

		return c.json({
			deployment_mode: policy.deployment_mode,
			edition: policy.edition,
			org_count: orgCount,
			max_orgs: policy.max_orgs,
			can_create_organization: canCreate,
			first_org_ready: orgCount >= 1,
			channel: orgCount === 0 ? "selfhost_bootstrap" : "selfhost_cli",
		});
	};

	public static readonly firstVisitStatus = async (c: Context) => {
		const orgCount = await getOrgCount();
		if (orgCount > 0) {
			return c.json(FIRST_VISIT_COMPLETE, 409);
		}
		const policy = EditionPolicyService.getPolicySnapshot();
		return c.json({
			first_visit: policy.deployment_mode === "selfhosted",
			deployment_mode: policy.deployment_mode,
			edition: policy.edition,
			setup_token_required: Boolean(config.ENVSYNC_SETUP_TOKEN?.trim()),
		});
	};

	public static readonly createFirstVisit = async (c: Context) => {
		if (!EditionPolicyService.isSelfhosted()) {
			return c.json(
				{
					error: "First-visit setup is only available on self-hosted deployments.",
					code: "SETUP_SELFHOSTED_ONLY",
				},
				403,
			);
		}

		const body = await c.req.json<{
			org_name?: string;
			org_slug?: string;
			admin_email?: string;
			admin_full_name?: string;
			admin_password?: string;
		}>();
		const orgName = body.org_name?.trim() ?? "";
		const adminEmail = body.admin_email?.trim() ?? "";
		const adminFullName = body.admin_full_name?.trim() || adminEmail;
		const adminPassword = body.admin_password ?? "";
		if (!orgName || !adminEmail || !adminPassword) {
			return c.json(
				{
					error: "org_name, admin_email, and admin_password are required.",
					code: "SETUP_ORG_INVALID",
				},
				400,
			);
		}
		if (!isPasswordStrong(adminPassword)) {
			return c.json(
				{
					error:
						"Password must be at least 8 characters and contain uppercase, lowercase, number, and special character.",
					code: "SETUP_PASSWORD_WEAK",
				},
				400,
			);
		}

		const db = await DB.getInstance();
		const owner = randomUUID();
		return db.connection().execute(async conn => {
			const locked = await tryFirstVisitLock(conn);
			if (!locked) {
				if ((await getOrgCount(conn)) > 0) {
					return c.json(FIRST_VISIT_COMPLETE, 409);
				}
				return c.json(FIRST_VISIT_IN_PROGRESS, 409);
			}

			try {
				if ((await getOrgCount(conn)) > 0) {
					return c.json(FIRST_VISIT_COMPLETE, 409);
				}
				const claimed = await claimFirstVisit(conn, owner);
				if (!claimed.ok) {
					return c.json({ error: claimed.error, code: claimed.code }, claimed.status);
				}

				try {
					const provisioned = await OrgProvisioningService.provisionOrganization({
						org: { name: orgName, slug: body.org_slug?.trim() || undefined },
						adminUser: { email: adminEmail, full_name: adminFullName, password: adminPassword },
						source: "selfhost_first_visit",
					});
					await SystemStateService.markBootstrapCompleted();
					return c.json(
						{
							message: "Organization created successfully.",
							org_id: provisioned.org_id,
							admin_user_id: provisioned.user_id,
							source: "selfhost_first_visit",
							first_org: true,
						},
						201,
					);
				} catch (error) {
					await releaseOwnClaim(conn, owner);
					throw error;
				}
			} finally {
				await unlockFirstVisit(conn);
			}
		});
	};

	public static readonly createOrg = async (c: Context) => {
		const body = await c.req.json<{
			org_name?: string;
			org_slug?: string;
			admin_email?: string;
			admin_full_name?: string;
			admin_password?: string;
		}>();

		const orgName = body.org_name?.trim() ?? "";
		const adminEmail = body.admin_email?.trim() ?? "";
		const adminFullName = body.admin_full_name?.trim() || adminEmail;
		const adminPassword = body.admin_password ?? "";

		if (!orgName || !adminEmail || !adminPassword) {
			return c.json(
				{
					error: "org_name, admin_email, and admin_password are required.",
					code: "SETUP_ORG_INVALID",
				},
				400,
			);
		}

		if (!isPasswordStrong(adminPassword)) {
			return c.json(
				{
					error:
						"Password must be at least 8 characters and contain uppercase, lowercase, number, and special character.",
					code: "SETUP_PASSWORD_WEAK",
				},
				400,
			);
		}

		const orgCount = await getOrgCount();
		const source = orgCount === 0 ? "selfhost_bootstrap" : "selfhost_cli";

		const provisioned = await OrgProvisioningService.provisionOrganization({
			org: {
				name: orgName,
				slug: body.org_slug?.trim() || undefined,
			},
			adminUser: {
				email: adminEmail,
				full_name: adminFullName,
				password: adminPassword,
			},
			source,
		});

		if (orgCount === 0) {
			await SystemStateService.markBootstrapCompleted();
		}

		return c.json(
			{
				message: "Organization created successfully.",
				org_id: provisioned.org_id,
				admin_user_id: provisioned.user_id,
				source,
				first_org: orgCount === 0,
			},
			201,
		);
	};
}
