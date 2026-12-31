import { type Context } from "hono";

import { AppError } from "@/libs/errors";
import infoLogs, { LogTypes } from "@/libs/logger";
import { InviteService } from "@/services/invite.service";
import { onOrgOnboardingInvite, onUserOnboardingInvite } from "@/libs/mail";
import { AuditLogService } from "@/services/audit_log.service";
import { isPasswordStrong } from "@/utils/password";
import { CertificateRoleMapper } from "@/services/certificate-role.mapper";
import { CertificateService } from "@/services/certificate.service";
import { orgInviteAcceptLink, userInviteAcceptLink } from "@/helpers/invite-links";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { OnboardService } from "@/services/onboard.service";
import { OrgProvisioningService } from "@/services/org-provisioning.service";
import { OrgService } from "@/services/org.service";
import { RoleService } from "@/services/role.service";
import { UserService } from "@/services/user.service";

const noInviteHandoff = { complete_url: null, browser_nonce: null };

/**
 * Only a password this request just set on this directory user can be stored.
 * An existing identity did not prove a password, so there is no handoff —
 * overwriting their password or skipping the grant would sign in the wrong person.
 */
async function handoffForNewPassword(input: {
	email: string;
	userId: string;
	orgId: string;
	password: string;
}) {
	if (!EditionPolicyService.isPublicOrgSignupEnabled()) return noInviteHandoff;
	return OnboardService.createInviteHandoff(input);
}

export class OnboardingController {
	public static readonly createOrgInvite = async (c: Context) => {
		EditionPolicyService.assertPublicOrgSignupEnabled();

		const { email } = await c.req.json();

		if (!email) {
			return c.json({ error: "Email is required." }, 400);
		}

		const invite_code = await InviteService.createOrgInvite(email);

		await onOrgOnboardingInvite(email, {
			accept_link: orgInviteAcceptLink(invite_code),
		});

		return c.json({ message: "Organization invite created successfully." }, 201);
	};

	public static readonly acceptOrgInvite = async (c: Context) => {
		EditionPolicyService.assertPublicOrgSignupEnabled();

		const { invite_code } = c.req.param();

		const {
			org_data: { name, size, website },
			user_data: { full_name, password },
		} = await c.req.json();

		if (!invite_code || !name) {
			return c.json({ error: "All fields are required." }, 400);
		}

		if (!isPasswordStrong(password)) {
			return c.json(
				{
					error:
						"Password must be at least 8 characters long and contain uppercase, lowercase, number, and special character.",
				},
				400,
			);
		}

		const invite_data = await InviteService.getOrgInviteByCode(invite_code);
		if (!invite_data) {
			return c.json({ error: "Invite not found." }, 404);
		}
		if (invite_data.is_accepted) {
			return c.json({ error: "Invite already accepted." }, 400);
		}

		const provisioned = await OrgProvisioningService.provisionOrganization({
			org: {
				name,
				size,
				website: typeof website === "string" && website.trim() ? website.trim() : null,
			},
			adminUser: {
				email: invite_data.email,
				full_name,
				password,
			},
			source: "hosted_signup",
			inviteId: invite_data.id,
		});

		const handoff = await handoffForNewPassword({
			email: invite_data.email,
			userId: provisioned.user_id,
			orgId: provisioned.org_id,
			password,
		});

		return c.json(
			{
				message: "Organization created successfully.",
				generated_certificate_bundle: provisioned.generated_certificate_bundle,
				...handoff,
			},
			200,
		);
	};

	public static readonly getOrgInviteByCode = async (c: Context) => {
		EditionPolicyService.assertPublicOrgSignupEnabled();

		const { invite_code } = c.req.param();

		if (!invite_code) {
			return c.json({ error: "Invite code is required." }, 400);
		}

		const invite = await InviteService.getOrgInviteByCode(invite_code);

		return c.json({ invite }, 200);
	};

	public static readonly createUserInvite = async (c: Context) => {
		const org_id = c.get("org_id");

		const { email, role_id } = await c.req.json();

		if (!email || !role_id) {
			return c.json({ error: "Email and role ID are required." }, 400);
		}

		const invite = await InviteService.createUserInvite(email, org_id, role_id);
		const org = await OrgService.getOrg(org_id);

		await onUserOnboardingInvite(invite.email ?? email, {
			accept_link: userInviteAcceptLink(invite.invite_token),
			org_name: org.name,
		});

		// Log the user invite creation
		await AuditLogService.notifyAuditSystem({
			action: "user_invite_created",
			org_id,
			user_id: c.get("user_id"),
			message: `User invite created for ${email}.`,
			details: {
				invite_id: invite.id,
				email,
				role_id,
			},
		});

		return c.json(
			{
				message: "User invite created successfully.",
				account_exists: invite.account_exists,
			},
			201,
		);
	};

	public static readonly acceptUserInvite = async (c: Context) => {
		const { invite_code } = c.req.param();

		const { full_name, password } = await c.req.json<{
			full_name?: string;
			password?: string;
		}>();

		if (!invite_code) {
			return c.json({ error: "Invite code is required." }, 400);
		}

		// Check if the invite code is valid and not already accepted
		const invite = await InviteService.getUserInviteByCode(invite_code);
		if (!invite) {
			return c.json({ error: "Invite not found." }, 404);
		}
		if (invite.is_accepted) {
			return c.json({ error: "Invite already accepted." }, 400);
		}

		const existingUsers = await InviteService.findUsersByEmail(invite.email);
		const existingMembership = existingUsers.find(user => user.org_id === invite.org_id);
		if (existingMembership) {
			await InviteService.updateUserInvite(invite.id, { is_accepted: true });
			return c.json(
				{
					message: "User is already a member of this organization.",
					generated_certificate_bundle: null,
					...noInviteHandoff,
				},
				200,
			);
		}
		const existingIdentity = existingUsers.find(user => Boolean(user.auth_service_id));

		let user: { id: string };
		let handoff: { complete_url: string | null; browser_nonce: string | null } = noInviteHandoff;
		if (existingIdentity?.auth_service_id) {
			user = await UserService.createMembershipForExistingIdentity({
				email: InviteService.normalizeEmail(invite.email),
				full_name: full_name?.trim() || existingIdentity.full_name || invite.email,
				profile_picture_url: existingIdentity.profile_picture_url,
				auth_service_id: existingIdentity.auth_service_id,
				org_id: invite.org_id,
				role_id: invite.role_id,
			});
		} else {
			if (!full_name?.trim() || !password) {
				return c.json({ error: "All fields are required." }, 400);
			}
			if (!isPasswordStrong(password)) {
				return c.json(
					{
						error:
							"Password must be at least 8 characters long and contain uppercase, lowercase, number, and special character.",
					},
					400,
				);
			}
			user = await UserService.createUser({
				email: InviteService.normalizeEmail(invite.email),
				full_name: full_name.trim(),
				password,
				org_id: invite.org_id,
				role_id: invite.role_id,
			});
			handoff = await handoffForNewPassword({
				email: invite.email,
				userId: user.id,
				orgId: invite.org_id,
				password,
			});
		}

		await InviteService.updateUserInvite(invite.id, {
			is_accepted: true,
		});

		await AuditLogService.notifyAuditSystem({
			action: "user_invite_accepted",
			org_id: invite.org_id,
			user_id: user.id,
			message: `User invite accepted`,
			details: {
				invite_id: invite.id,
				email: invite.email,
				role_id: invite.role_id,
			},
		});

		let generatedCertificateBundle: {
			root_ca_pem: string;
			member_cert_pem: string;
			member_certificate_id: string;
			member_serial_hex: string;
			is_system_generated: true;
		} | null = null;

		try {
			const [orgCA, role] = await Promise.all([
				CertificateService.getOrgCA(invite.org_id),
				RoleService.getRole(invite.role_id),
			]);
			if (orgCA) {
				const cert = await CertificateService.issueMemberCert({
					org_id: invite.org_id,
					target_user_id: user.id,
					target_email: invite.email,
					issued_by_user_id: user.id,
					envsync_pki_role: CertificateRoleMapper.toPkiRole(role),
					is_system_generated: true,
					persist_private_key: true,
					description: "System-generated member certificate",
					metadata: {
						role_id: role.id,
						role_name: role.name,
						issued_source: "user_invite_accept",
					},
				});
				const rootCA = await CertificateService.getRootCA(invite.org_id);
				generatedCertificateBundle = {
					root_ca_pem: rootCA.cert_pem,
					member_cert_pem: cert.cert_pem ?? "",
					member_certificate_id: cert.id,
					member_serial_hex: cert.serial_hex,
					is_system_generated: true,
				};
			}
		} catch (error) {
			infoLogs(
				`Invite accepted without member cert (${invite.email}): ${error instanceof Error ? error.message : String(error)}`,
				LogTypes.ERROR,
				"OnboardingController",
			);
		}

		return c.json(
			{
				message: "User invite accepted successfully.",
				generated_certificate_bundle: generatedCertificateBundle,
				...handoff,
			},
			200,
		);
	};

	public static readonly getUserInviteByCode = async (c: Context) => {
		const { invite_code } = c.req.param();

		if (!invite_code) {
			return c.json({ error: "Invite code is required." }, 400);
		}

		const invite = await InviteService.getUserInviteByCode(invite_code);
		const existingUsers = await InviteService.findUsersByEmail(invite.email);

		return c.json(
			{
				invite: {
					...invite,
					account_exists: existingUsers.length > 0,
				},
			},
			200,
		);
	};

	// update user invite
	public static readonly updateUserInvite = async (c: Context) => {
		const org_id = c.get("org_id");
		const { invite_code } = c.req.param();

		const { role_id } = await c.req.json();

		if (!invite_code || !role_id) {
			return c.json({ error: "All fields are required." }, 400);
		}

		const invite = await InviteService.getUserInviteByCode(invite_code);

		if (!invite || invite.org_id !== org_id) {
			return c.json({ error: "Invite not found." }, 404);
		}

		await InviteService.updateUserInvite(invite.id, {
			role_id,
		});

		// Log the user invite update
		await AuditLogService.notifyAuditSystem({
			action: "user_invite_updated",
			org_id: invite.org_id,
			user_id: c.get("user_id"),
			message: `User invite updated for ${invite.email}.`,
			details: {
				invite_id: invite.id,
				email: invite.email,
				role_id,
			},
		});

		return c.json({ message: "User invite updated successfully." }, 200);
	};

	public static readonly deleteUserInvite = async (c: Context) => {
		const org_id = c.get("org_id");
		const { invite_id } = c.req.param();

		if (!invite_id) {
			return c.json({ error: "Invite id is required." }, 400);
		}

		const invite = await InviteService.getUserInviteById(invite_id);
		if (invite.org_id !== org_id) {
			return c.json({ error: "Invite not found." }, 404);
		}

		await InviteService.deleteUserInvite(invite_id);

		// Log the user invite deletion
		await AuditLogService.notifyAuditSystem({
			action: "user_invite_deleted",
			org_id: org_id,
			user_id: c.get("user_id"),
			message: `User invite deleted for ${invite.email}.`,
			details: {
				invite_id: invite_id,
				email: invite.email,
				role_id: invite.role_id,
			},
		});

		return c.json({ message: "User invite deleted successfully." }, 200);
	};

	public static readonly getAllUserInvites = async (c: Context) => {
		const org_id = c.get("org_id");

		const invites = await InviteService.getAllUserInvites(org_id);

		// Log the retrieval of user invites
		await AuditLogService.notifyAuditSystem({
			action: "user_invites_retrieved",
			org_id,
			user_id: c.get("user_id"),
			message: `User invites retrieved.`,
			details: {
				invites_count: invites.length,
			},
		});

		return c.json({ invites }, 200);
	};
}
