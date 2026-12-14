import type { Context } from "hono";

import { DB } from "@/libs/db";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { OrgProvisioningService } from "@/services/org-provisioning.service";
import { SystemStateService } from "@/services/system-state.service";
import { config } from "@/utils/env";
import { isPasswordStrong } from "@/utils/password";

const FIRST_VISIT_CLAIM_MS = 2 * 60 * 1000;

async function claimFirstVisit(db: Awaited<ReturnType<typeof DB.getInstance>>) {
	const inserted = await db
		.insertInto("first_visit_claim")
		.values({ id: "first", created_at: new Date() })
		.onConflict(conflict => conflict.column("id").doNothing())
		.returning("id")
		.execute();
	if (inserted.length > 0) return { ok: true as const };

	const claim = await db
		.selectFrom("first_visit_claim")
		.select(["created_at"])
		.where("id", "=", "first")
		.executeTakeFirst();
	const age = claim ? Date.now() - claim.created_at.getTime() : 0;
	if ((await getOrgCount()) > 0 || age < FIRST_VISIT_CLAIM_MS) {
		return (await getOrgCount()) > 0
			? { ok: false as const, status: 409 as const, error: "This install already has an organization.", code: "FIRST_VISIT_COMPLETE" }
			: { ok: false as const, status: 409 as const, error: "First-visit setup is already in progress.", code: "FIRST_VISIT_IN_PROGRESS" };
	}

	await db.deleteFrom("first_visit_claim").where("id", "=", "first").execute();
	const retry = await db
		.insertInto("first_visit_claim")
		.values({ id: "first", created_at: new Date() })
		.onConflict(conflict => conflict.column("id").doNothing())
		.returning("id")
		.execute();
	if (retry.length === 0) {
		return {
			ok: false as const,
			status: 409 as const,
			error: "First-visit setup is already in progress.",
			code: "FIRST_VISIT_IN_PROGRESS",
		};
	}
	return { ok: true as const };
}

async function getOrgCount() {
	const db = await DB.getInstance();
	const row = await db
		.selectFrom("orgs")
		.select(({ fn }) => fn.count<string>("id").as("count"))
		.executeTakeFirstOrThrow();
	return Number(row.count);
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
		const policy = EditionPolicyService.getPolicySnapshot();
		return c.json({
			first_visit: policy.deployment_mode === "selfhosted" && orgCount === 0,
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

		const orgCount = await getOrgCount();
		if (orgCount > 0) {
			return c.json(
				{ error: "This install already has an organization.", code: "FIRST_VISIT_COMPLETE" },
				409,
			);
		}

		const db = await DB.getInstance();
		const claimed = await claimFirstVisit(db);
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
			if ((await getOrgCount()) === 0) {
				await db.deleteFrom("first_visit_claim").where("id", "=", "first").execute();
			}
			throw error;
		}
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
