import { AppError } from "@/libs/errors";
import { DB } from "@/libs/db";
import { runSaga } from "@/helpers/saga";
import { AuditLogService } from "@/services/audit_log.service";
import { CertificateRoleMapper } from "@/services/certificate-role.mapper";
import { CertificateService } from "@/services/certificate.service";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { OrgProvisioningService } from "@/services/org-provisioning.service";
import { OrgService } from "@/services/org.service";
import { RoleService } from "@/services/role.service";
import { SystemStateService } from "@/services/system-state.service";
import { UserService } from "@/services/user.service";

function baseSlug(name: string) {
	return name
		.toLowerCase()
		.trim()
		.replace(/\s+/g, "-")
		.replace(/[^a-z0-9-]/g, "")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "") || "organization";
}

async function generateUniqueOrganizationSlug(name: string) {
	const root = baseSlug(name);

	for (let index = 1; index <= 20; index += 1) {
		const slug = index === 1 ? root : `${root}-${index}`;
		if (!(await OrgService.isSlugTaken(slug))) {
			return slug;
		}
	}

	throw new AppError(
		"Could not generate a unique organization slug. Try a different name.",
		409,
		"ORG_SLUG_CONFLICT",
	);
}

/**
 * Hosted dashboard: create a new organization for an existing IdP identity (Phase H2 naming).
 * Formerly WorkspaceProvisioningService.
 */
export class OrganizationProvisioningService {
	public static async createOrganizationForExistingIdentity(input: {
		organizationName: string;
		authServiceId: string;
		currentUserId: string;
		source?: string;
	}) {
		const source = input.source ?? "hosted_dashboard";
		await OrgProvisioningService.assertProvisioningAllowed(source);

		const currentUser = await UserService.getUser(input.currentUserId);
		if (!currentUser.auth_service_id) {
			throw new AppError("Active session is not backed by an identity provider", 400, "AUTH_NO_IDP");
		}
		if (source !== "hosted_ops") {
			const { PlanLimitService } = await import("@/services/plan_limit.service");
			await PlanLimitService.assertOrgCreate(currentUser.org_id, currentUser.auth_service_id);
		}
		const slug = await generateUniqueOrganizationSlug(input.organizationName);
		const sagaCtx = { org_id: "", admin_role_id: "", user_id: "" };

		await runSaga("createOrganizationForExistingIdentity", sagaCtx, [
			{
				name: "create-org",
				execute: async (ctx) => {
					ctx.org_id = await OrgService.createOrg({
						name: input.organizationName,
						slug,
						metadata: SystemStateService.buildProvisioningMetadata(source),
					});
				},
				compensate: async (ctx) => {
					const db = await DB.getInstance();
					await db.deleteFrom("orgs").where("id", "=", ctx.org_id).execute();
				},
			},
			{
				name: "create-default-roles",
				execute: async (ctx) => {
					const roles = await RoleService.createDefaultRoles(ctx.org_id);
					ctx.admin_role_id = roles.find(role => role.name === "Org Admin")?.id || "";
					if (!ctx.admin_role_id) {
						throw new Error("Default Org Admin role was not created");
					}
				},
				compensate: async (ctx) => {
					const db = await DB.getInstance();
					await db.deleteFrom("org_role").where("org_id", "=", ctx.org_id).execute();
				},
			},
			{
				name: "create-membership",
				execute: async (ctx) => {
					const membership = await UserService.createMembershipForExistingIdentity({
						email: currentUser.email,
						full_name: currentUser.full_name || currentUser.email,
						profile_picture_url: currentUser.profile_picture_url,
						auth_service_id: input.authServiceId,
						org_id: ctx.org_id,
						role_id: ctx.admin_role_id,
					});
					ctx.user_id = membership.id;
				},
				compensate: async (ctx) => {
					await UserService.deleteUser(ctx.user_id, { rollback: true });
				},
			},
			{
				name: "init-system-ca",
				execute: async (ctx) => {
					await CertificateService.initOrgCA(
						ctx.org_id,
						input.organizationName,
						ctx.user_id,
						"System-generated organization CA",
						{ issued_source: input.source ?? "hosted_dashboard" },
						{ is_system_generated: true },
					);
				},
			},
			{
				name: "issue-system-member-cert",
				execute: async (ctx) => {
					const role = await RoleService.getRole(ctx.admin_role_id);
					await CertificateService.issueMemberCert({
						org_id: ctx.org_id,
						target_user_id: ctx.user_id,
						target_email: currentUser.email,
						issued_by_user_id: ctx.user_id,
						envsync_pki_role: CertificateRoleMapper.toPkiRole(role),
						is_system_generated: true,
						persist_private_key: true,
						description: "System-generated admin certificate",
						metadata: {
							role_id: role.id,
							role_name: role.name,
							issued_source: input.source ?? "hosted_dashboard",
						},
					});
				},
			},
			{
				name: "assign-plan",
				execute: async (ctx) => {
					if (!EditionPolicyService.isHosted()) return;
					const { PlanService } = await import("@/services/plan.service");
					const { OrgFeatureGrantService } = await import("@/services/org-feature-grant.service");
					const current = await PlanService.resolve(currentUser.org_id);
					await OrgFeatureGrantService.replaceGrant({
						orgId: ctx.org_id,
						plan: current.plan === "developer" ? "developer" : current.plan,
						source: "hosted_dashboard",
						updatedBy: currentUser.id,
					});
				},
			},
			{
				name: "audit-log",
				execute: async (ctx) => {
					await AuditLogService.notifyAuditSystem({
						action: "org_created",
						org_id: ctx.org_id,
						user_id: ctx.user_id,
						message: "Organization created.",
						details: {
							name: input.organizationName,
							slug,
							source: input.source ?? "hosted_dashboard",
						},
					});
				},
			},
		]);

		return {
			org_id: sagaCtx.org_id,
			admin_role_id: sagaCtx.admin_role_id,
			user_id: sagaCtx.user_id,
		};
	}

	/**
	 * First-org provisioning for a verified social sign-in whose directory
	 * subject already exists on Atrium but has no EnvSync membership yet.
	 *
	 * Unlike `createOrganizationForExistingIdentity`, there is no current
	 * membership to copy plan/email/full_name from — the social ticket is the
	 * only source of truth. The saga therefore skips the current-user lookup
	 * and the plan-inherit step, and always assigns the hosted developer plan
	 * (the owner refused opening a second provisioning path for non-signup
	 * social). `UserService.createUser` is NOT called: that would mint a second
	 * directory subject on top of the one Atrium's social callback just created.
	 */
	public static async createOrganizationForNewSocialIdentity(input: {
		organizationName: string;
		authServiceId: string;
		email: string;
		fullName: string;
	}) {
		const source = "hosted_signup";
		await OrgProvisioningService.assertProvisioningAllowed(source);

		const slug = await generateUniqueOrganizationSlug(input.organizationName);
		const sagaCtx = { org_id: "", admin_role_id: "", user_id: "" };

		await runSaga("createOrganizationForNewSocialIdentity", sagaCtx, [
			{
				name: "create-org",
				execute: async (ctx) => {
					ctx.org_id = await OrgService.createOrg({
						name: input.organizationName,
						slug,
						metadata: SystemStateService.buildProvisioningMetadata(source),
					});
				},
				compensate: async (ctx) => {
					const db = await DB.getInstance();
					await db.deleteFrom("orgs").where("id", "=", ctx.org_id).execute();
				},
			},
			{
				name: "create-default-roles",
				execute: async (ctx) => {
					const roles = await RoleService.createDefaultRoles(ctx.org_id);
					ctx.admin_role_id = roles.find(role => role.name === "Org Admin")?.id || "";
					if (!ctx.admin_role_id) {
						throw new Error("Default Org Admin role was not created");
					}
				},
				compensate: async (ctx) => {
					const db = await DB.getInstance();
					await db.deleteFrom("org_role").where("org_id", "=", ctx.org_id).execute();
				},
			},
			{
				name: "create-membership",
				execute: async (ctx) => {
					const membership = await UserService.createMembershipForExistingIdentity({
						email: input.email,
						full_name: input.fullName || input.email,
						auth_service_id: input.authServiceId,
						org_id: ctx.org_id,
						role_id: ctx.admin_role_id,
					});
					ctx.user_id = membership.id;
				},
				compensate: async (ctx) => {
					// This membership is the organization's only admin, so the last-admin
					// guard would refuse a normal delete while the saga is rolling back.
					await UserService.deleteUser(ctx.user_id, { rollback: true });
				},
			},
			{
				name: "init-system-ca",
				execute: async (ctx) => {
					await CertificateService.initOrgCA(
						ctx.org_id,
						input.organizationName,
						ctx.user_id,
						"System-generated organization CA",
						{ issued_source: source },
						{ is_system_generated: true },
					);
				},
			},
			{
				name: "issue-system-member-cert",
				execute: async (ctx) => {
					const role = await RoleService.getRole(ctx.admin_role_id);
					await CertificateService.issueMemberCert({
						org_id: ctx.org_id,
						target_user_id: ctx.user_id,
						target_email: input.email,
						issued_by_user_id: ctx.user_id,
						envsync_pki_role: CertificateRoleMapper.toPkiRole(role),
						is_system_generated: true,
						persist_private_key: true,
						description: "System-generated admin certificate",
						metadata: {
							role_id: role.id,
							role_name: role.name,
							issued_source: source,
						},
					});
				},
			},
			{
				name: "assign-plan",
				execute: async (ctx) => {
					if (!OrgProvisioningService.shouldAssignHostedDeveloperPlan(source)) return;
					const { OrgFeatureGrantService } = await import("@/services/org-feature-grant.service");
					await OrgFeatureGrantService.replaceGrant({
						orgId: ctx.org_id,
						plan: "developer",
						features: [],
						source,
						updatedBy: ctx.user_id,
					});
				},
			},
			{
				name: "audit-log",
				execute: async (ctx) => {
					await AuditLogService.notifyAuditSystem({
						action: "org_created",
						org_id: ctx.org_id,
						user_id: ctx.user_id,
						message: "Organization created.",
						details: {
							name: input.organizationName,
							slug,
							source,
						},
					});
				},
			},
		]);

		return {
			org_id: sagaCtx.org_id,
			admin_role_id: sagaCtx.admin_role_id,
			user_id: sagaCtx.user_id,
		};
	}
}
