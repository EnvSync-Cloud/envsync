import { type Context } from "hono";
import { decodeJwt } from "jose";

import { UserService } from "@/services/user.service";
import { cliDevicesRequireApproval, OrgService } from "@/services/org.service";
import { RoleService } from "@/services/role.service";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { EntitlementService } from "@/services/entitlement.service";
import { OrganizationProvisioningService } from "@/services/organization-provisioning.service";
import { PlanService } from "@/services/plan.service";
import { PlanLimitService } from "@/services/plan_limit.service";
import {
	clearWebAuthCookies,
	readAccessToken,
	readRefreshToken,
	setActiveMembershipCookie,
} from "@/helpers/web-auth";
import {
	revokeDirectoryToken,
	type DirectoryOAuthClient,
} from "@/helpers/identity";
import { AuditLogService } from "@/services/audit_log.service";
import { SessionDeviceService } from "@/services/session-device.service";
import { config } from "@/utils/env";

export type SessionAuthType = "jwt" | "saml" | "oidc" | "api_key";

async function buildSessionPayload(userId: string, options?: { authType?: SessionAuthType }) {
	const user = await UserService.getUser(userId);
	const [org, role, memberships] = await Promise.all([
		OrgService.getOrg(user.org_id),
		RoleService.getRole(user.role_id),
		user.auth_service_id
			? UserService.listMembershipSummariesByIdpId(user.auth_service_id, user.id)
			: Promise.resolve([
					{
						user_id: user.id,
						org_id: user.org_id,
						org_name: "",
						org_slug: "",
						role_id: user.role_id,
						role_name: "",
						is_admin: false,
						is_master: false,
						is_active: true,
						is_current: true,
					},
				]),
	]);

	const currentMembership = {
		user_id: user.id,
		org_id: org.id,
		org_name: org.name,
		org_slug: org.slug,
		role_id: role.id,
		role_name: role.name,
		is_admin: role.is_admin,
		is_master: role.is_master,
		is_active: true,
		is_current: true,
	};

	const normalizedMemberships =
		options?.authType === "saml"
			? [currentMembership]
			: memberships.length > 0
				? memberships
				: [currentMembership];

	const policy = EditionPolicyService.getPolicySnapshot();
	const [features, install_features, resolvedPlan, usage] = await Promise.all([
		EntitlementService.getOrgFeatures(user.org_id),
		EntitlementService.getInstallFeatures(),
		PlanService.resolve(user.org_id),
		PlanLimitService.usage(user.org_id).catch(() => null),
	]);

	return {
		user,
		org,
		role,
		memberships: normalizedMemberships.map(membership => ({
			...membership,
			org_name: membership.org_name || org.name,
			org_slug: membership.org_slug || org.slug,
			role_name: membership.role_name || role.name,
			is_admin: membership.role_id === role.id ? role.is_admin : membership.is_admin,
			is_master: membership.role_id === role.id ? role.is_master : membership.is_master,
		})),
		active_membership_user_id: user.id,
		deployment_mode: policy.deployment_mode,
		max_orgs: policy.max_orgs,
		public_signup_enabled: policy.public_signup_enabled,
		can_create_organization: policy.can_create_organization,
		features,
		install_features,
		plan: resolvedPlan.plan,
		plan_limits: resolvedPlan.limits,
		plan_usage: usage,
		feature_overrides: resolvedPlan.overlay_features,
		auth_type: options?.authType ?? "jwt",
	};
}

function hasBrowserSession(c: Context) {
	return Boolean(readAccessToken(c) || readRefreshToken(c));
}

function directoryClientForAccessToken(accessToken: string): DirectoryOAuthClient {
	try {
		const payload = decodeJwt(accessToken) as Record<string, unknown>;
		const clientId = typeof payload.client_id === "string" ? payload.client_id : "";
		if (clientId === config.ATRIUM_WEB_CLIENT_ID) {
			return { clientId, clientSecret: config.ATRIUM_WEB_CLIENT_SECRET };
		}
		if (clientId === config.ATRIUM_API_CLIENT_ID) {
			return { clientId, clientSecret: config.ATRIUM_API_CLIENT_SECRET };
		}
		if (clientId) return { clientId };
	} catch {
		// Unverified or opaque tokens still revoke as the public CLI client.
	}
	return { clientId: config.ATRIUM_CLI_CLIENT_ID };
}

export class AuthController {
	public static readonly whoami = async (c: Context) => {
		return c.json(
			await buildSessionPayload(c.get("user_id"), { authType: c.get("auth_type") ?? "jwt" }),
		);
	};

	public static readonly listSessionDevices = async (c: Context) => {
		const directoryUserId = c.get("directory_user_id");
		if (!directoryUserId) {
			return c.json({ devices: [] }, 200);
		}
		const org = await OrgService.getOrg(c.get("org_id"));
		const deviceApproval = cliDevicesRequireApproval(org.metadata);
		const devices = await SessionDeviceService.list(directoryUserId, c.get("dpop_jkt") ?? "");
		const listed = devices.map(device => {
			const row = {
				id: device.id,
				label: device.label,
				client_id: device.client_id,
				created_at: new Date(device.created_at).toISOString(),
				last_used_at: new Date(device.last_used_at).toISOString(),
				current: device.current,
			};
			if (!deviceApproval) return row;
			return { ...row, approval_status: device.approval_status };
		});
		if (!deviceApproval) {
			return c.json({ devices: listed }, 200);
		}
		return c.json({ devices: listed, device_approval: true }, 200);
	};

	public static readonly approveSessionDevice = async (c: Context) => {
		const directoryUserId = c.get("directory_user_id");
		const deviceId = c.req.param("deviceId");
		if (!directoryUserId || !deviceId) {
			return c.json({ error: "Device not found", code: "NOT_FOUND" }, 404);
		}

		const org = await OrgService.getOrg(c.get("org_id"));
		if (!cliDevicesRequireApproval(org.metadata)) {
			return c.json(
				{
					error: "CLI device approval is disabled for this organization.",
					code: "DEVICE_APPROVAL_DISABLED",
				},
				403,
			);
		}

		const approved = await SessionDeviceService.approve(directoryUserId, deviceId);
		if (approved.changed) {
			await AuditLogService.notifyAuditSystem({
				action: "session_device_approved",
				org_id: c.get("org_id"),
				user_id: c.get("user_id"),
				message: "Approved a device",
				details: {
					device_id: approved.id,
				},
			});
		}
		return c.json({ id: approved.id, approval_status: approved.approval_status }, 200);
	};

	public static readonly revokeSessionDevice = async (c: Context) => {
		const directoryUserId = c.get("directory_user_id");
		const deviceId = c.req.param("deviceId");
		if (!directoryUserId || !deviceId) {
			return c.json({ error: "Device not found", code: "NOT_FOUND" }, 404);
		}

		const revoked = await SessionDeviceService.revoke(
			directoryUserId,
			deviceId,
			c.get("dpop_jkt") ?? "",
		);
		if (revoked.current) {
			clearWebAuthCookies(c);
		}
		await AuditLogService.notifyAuditSystem({
			action: "session_device_revoked",
			org_id: c.get("org_id"),
			user_id: c.get("user_id"),
			message: "Signed out a device",
			details: {
				device_id: revoked.id,
				jkt: revoked.jkt,
				label: revoked.label,
			},
		});
		return c.json({ id: revoked.id, current: revoked.current }, 200);
	};

	public static readonly switchOrg = async (c: Context) => {
		if (!hasBrowserSession(c)) {
			return c.json(
				{ error: "Cookie session required", code: "AUTH_COOKIE_SESSION_REQUIRED" },
				401,
			);
		}

		if (c.get("auth_type") === "saml") {
			return c.json(
				{
					error: "SSO sessions are pinned to a single organization.",
					code: "AUTH_SSO_ORG_PINNED",
				},
				403,
			);
		}

		const payload = await c.req.json<{ org_id: string }>();
		const currentUser = await UserService.getUser(c.get("user_id"));

		if (!currentUser.auth_service_id) {
			return c.json(
				{ error: "Active session is not backed by an identity provider", code: "AUTH_NO_IDP" },
				400,
			);
		}

		try {
			const user = await UserService.switchActiveMembership(
				currentUser.auth_service_id,
				payload.org_id,
			);
			setActiveMembershipCookie(c, user.id);
			return c.json(await buildSessionPayload(user.id, { authType: c.get("auth_type") ?? "jwt" }));
		} catch (error) {
			return c.json(
				{
					error: error instanceof Error ? error.message : "Membership not found",
					code: "AUTH_ORG_MEMBERSHIP_REQUIRED",
				},
				403,
			);
		}
	};

	/**
	 * Hosted-only org create for dashboard sessions.
	 * Route: POST /auth/create-organization
	 */
	public static readonly createOrganization = async (c: Context) => {
		if (!hasBrowserSession(c)) {
			return c.json(
				{ error: "Cookie session required", code: "AUTH_COOKIE_SESSION_REQUIRED" },
				401,
			);
		}

		// Hosted-only channel (program plan §1.1a). Self-host never creates orgs via web.
		if (!EditionPolicyService.canCreateOrganizationViaWeb()) {
			return c.json(
				{
					error: "Organization creation is not allowed through the dashboard on this deployment.",
					code: "ORG_CREATE_CHANNEL_FORBIDDEN",
				},
				403,
			);
		}

		const payload = await c.req.json<{ name: string }>();
		const currentUser = await UserService.getUser(c.get("user_id"));

		if (!currentUser.auth_service_id) {
			return c.json(
				{ error: "Active session is not backed by an identity provider", code: "AUTH_NO_IDP" },
				400,
			);
		}

		const result = await OrganizationProvisioningService.createOrganizationForExistingIdentity({
			organizationName: payload.name,
			authServiceId: currentUser.auth_service_id,
			currentUserId: currentUser.id,
			source: "hosted_dashboard",
		});
		setActiveMembershipCookie(c, result.user_id);
		return c.json(
			await buildSessionPayload(result.user_id, { authType: c.get("auth_type") ?? "jwt" }),
		);
	};

	/**
	 * CLI bearer logout. Uses the already-verified DPoP thumbprint from auth
	 * middleware so a second proof is not consumed (replay).
	 */
	public static readonly logoutCliSession = async (c: Context) => {
		const authorization = c.req.header("Authorization") ?? "";
		const accessToken = authorization.replace(/^(?:Bearer|DPoP)\s+/i, "").trim();
		const body = c.req.valid("json") as { refresh_token?: string };
		const refreshToken = typeof body?.refresh_token === "string" ? body.refresh_token : "";

		const directoryUserId = c.get("directory_user_id") ?? "";
		const jkt = c.get("dpop_jkt") ?? "";
		let deviceRevoked = false;
		if (directoryUserId && jkt) {
			await SessionDeviceService.revokeThumbprint(directoryUserId, jkt);
			deviceRevoked = true;
		}

		const client = directoryClientForAccessToken(accessToken);
		let directoryRevoked = true;
		if (refreshToken) {
			try {
				await revokeDirectoryToken(refreshToken, "refresh_token", client);
			} catch {
				directoryRevoked = false;
			}
		}
		if (accessToken) {
			try {
				await revokeDirectoryToken(accessToken, "access_token", client);
			} catch {
				directoryRevoked = false;
			}
		}

		await AuditLogService.notifyAuditSystem({
			action: "session_device_revoked",
			org_id: c.get("org_id"),
			user_id: c.get("user_id"),
			message: "Signed out a CLI session",
			details: {
				device_revoked: deviceRevoked,
				directory_revoked: directoryRevoked,
			},
		});

		if (!directoryRevoked) {
			return c.json(
				{
					error: "Directory token revoke failed",
					code: "DIRECTORY_REVOKE_FAILED",
					directory_revoked: false,
					device_revoked: deviceRevoked,
				},
				502,
			);
		}

		return c.json(
			{
				revoked: true,
				directory_revoked: true,
				device_revoked: deviceRevoked,
			},
			200,
		);
	};
}
