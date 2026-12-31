import type { TupleKey } from "@openfga/sdk";

import { FGAClient } from "@/libs/openfga";
import {
	invalidateOrgPermissions,
	invalidatePermissionTuples,
	invalidateSubjectPermissions,
} from "@/libs/openfga/permission-cache";
import { RoleService } from "@/services/role.service";

/**
 * Maps an org_role record's boolean flags to FGA tuples for a user in an org.
 */
function roleFlagsToTuples(
	subject: string,
	orgId: string,
	role: {
		is_master: boolean;
		is_admin: boolean;
		can_view: boolean;
		can_edit: boolean;
		have_api_access: boolean;
		have_billing_options: boolean;
		have_webhook_access: boolean;
		have_gpg_access: boolean;
		have_cert_access: boolean;
		have_audit_access: boolean;
	},
): TupleKey[] {
	const org = `org:${orgId}`;
	const tuples: TupleKey[] = [];

	// Always add member
	tuples.push({ user: subject, relation: "member", object: org });

	if (role.is_master) tuples.push({ user: subject, relation: "master", object: org });
	if (role.is_admin) tuples.push({ user: subject, relation: "admin", object: org });
	if (role.can_view) tuples.push({ user: subject, relation: "can_view", object: org });
	if (role.can_edit) tuples.push({ user: subject, relation: "can_edit", object: org });
	if (role.have_api_access) tuples.push({ user: subject, relation: "have_api_access", object: org });
	if (role.have_billing_options) tuples.push({ user: subject, relation: "have_billing_options", object: org });
	if (role.have_webhook_access) tuples.push({ user: subject, relation: "have_webhook_access", object: org });
	if (role.have_gpg_access) tuples.push({ user: subject, relation: "have_gpg_access", object: org });
	if (role.have_cert_access) tuples.push({ user: subject, relation: "have_cert_access", object: org });
	if (role.have_audit_access) tuples.push({ user: subject, relation: "have_audit_access", object: org });

	return tuples;
}

/** All org-level relations a user can be directly assigned to */
const ALL_ORG_RELATIONS = [
	"member",
	"master",
	"admin",
	"can_view",
	"can_edit",
	"have_api_access",
	"have_billing_options",
	"have_webhook_access",
	"have_gpg_access",
	"have_cert_access",
	"have_audit_access",
] as const;

function dropCachedPermissions(
	orgId: string | undefined,
	subjects: string[],
	tuples: ReadonlyArray<{ user: string; relation: string; object: string }>,
): void {
	if (tuples.length > 0) invalidatePermissionTuples(tuples);
	for (const subject of subjects) invalidateSubjectPermissions(subject);
	if (orgId) invalidateOrgPermissions(orgId);
}

export class AuthorizationService {
	private static async writeMissingTuples(tuples: TupleKey[]): Promise<void> {
		const fga = await FGAClient.getInstance();
		const missing: TupleKey[] = [];

		for (const tuple of tuples) {
			const existing = await fga.readTuples(tuple);
			if (existing.length === 0) {
				missing.push(tuple);
			}
		}

		if (missing.length > 0) {
			await fga.writeTuples(missing);
			dropCachedPermissions(undefined, missing.map(tuple => tuple.user), missing);
		}
	}

	// ─── Core checks ───────────────────────────────────────────────────

	/**
	 * Check if a user has a specific relation/permission on an object.
	 *
	 * @param userId - EnvSync user ID (without `user:` prefix)
	 * @param relation - The FGA relation to check (e.g. "can_edit", "can_manage_apps")
	 * @param objectType - The FGA object type (e.g. "org", "app", "env_type")
	 * @param objectId - The EnvSync resource ID (without type prefix)
	 */
	static async check(
		userId: string,
		relation: string,
		objectType: string,
		objectId: string,
		orgId?: string,
	): Promise<boolean> {
		const fga = await FGAClient.getInstance();
		return fga.check(
			`user:${userId}`,
			relation,
			`${objectType}:${objectId}`,
			orgId ?? (objectType === "org" ? objectId : undefined),
		);
	}

	/**
	 * Batch-check multiple permissions for a user.
	 * Returns a map of "relation:object" → boolean.
	 */
	static async batchCheck(
		userId: string,
		checks: { relation: string; objectType: string; objectId: string; orgId?: string }[],
	): Promise<Map<string, boolean>> {
		return this.batchCheckForSubject(
			`user:${userId}`,
			checks,
		);
	}

	static async batchCheckForSubject(
		subject: string,
		checks: { relation: string; objectType: string; objectId: string; orgId?: string }[],
	): Promise<Map<string, boolean>> {
		const fga = await FGAClient.getInstance();
		const fgaChecks = checks.map(c => ({
			user: subject,
			relation: c.relation,
			object: `${c.objectType}:${c.objectId}`,
			orgId: c.orgId ?? (c.objectType === "org" ? c.objectId : undefined),
		}));
		return fga.batchCheck(fgaChecks);
	}

	// ─── Role template → FGA tuples ────────────────────────────────────

	/**
	 * Assign a role template to a user. Reads the org_role's boolean flags
	 * and writes the corresponding FGA tuples.
	 */
	static async assignRoleToUser(userId: string, orgId: string, roleId: string): Promise<void> {
		const role = await RoleService.getRole(roleId);
		const tuples = roleFlagsToTuples(`user:${userId}`, orgId, {
			...role,
			is_master: role.is_master ?? false,
			have_gpg_access: role.have_gpg_access ?? false,
			have_cert_access: role.have_cert_access ?? false,
			have_audit_access: role.have_audit_access ?? false,
		});
		const fga = await FGAClient.getInstance();
		await fga.writeTuples(tuples);
		dropCachedPermissions(orgId, [`user:${userId}`], tuples);
	}

	/**
	 * Remove all org-level FGA tuples for a user.
	 * Used before re-assigning a new role or on user deletion.
	 */
	static async removeUserOrgPermissions(userId: string, orgId: string): Promise<void> {
		const fga = await FGAClient.getInstance();
		const user = `user:${userId}`;
		const org = `org:${orgId}`;

		// Read all existing tuples for this user on this org and delete them
		const existing = await fga.readTuples({ user, object: org });
		if (existing.length > 0) {
			await fga.deleteTuples(existing);
		}
		dropCachedPermissions(orgId, [user], existing);
	}

	/**
	 * Re-sync a user's FGA tuples when their role changes.
	 * Removes old tuples and writes new ones based on the new role.
	 */
	static async resyncUserRole(userId: string, orgId: string, newRoleId: string): Promise<void> {
		await this.removeUserOrgPermissions(userId, orgId);
		await this.assignRoleToUser(userId, orgId, newRoleId);
	}

	static async assignRoleToTeam(teamId: string, orgId: string, roleId: string): Promise<void> {
		const role = await RoleService.getRole(roleId);
		const tuples = roleFlagsToTuples(`team:${teamId}#member`, orgId, {
			...role,
			is_master: role.is_master ?? false,
			have_gpg_access: role.have_gpg_access ?? false,
			have_cert_access: role.have_cert_access ?? false,
			have_audit_access: role.have_audit_access ?? false,
		});
		const fga = await FGAClient.getInstance();
		await fga.writeTuples(tuples);
		dropCachedPermissions(orgId, [`team:${teamId}#member`], tuples);
	}

	static async removeTeamOrgPermissions(teamId: string, orgId: string): Promise<void> {
		const fga = await FGAClient.getInstance();
		const user = `team:${teamId}#member`;
		const org = `org:${orgId}`;
		const existing = await fga.readTuples({ user, object: org });
		if (existing.length > 0) {
			await fga.deleteTuples(existing);
		}
		dropCachedPermissions(orgId, [user], existing);
	}

	/**
	 * Re-sync all users who have a given role.
	 * Called when a role's boolean flags are updated.
	 */
	static async resyncAllUsersWithRole(roleId: string, orgId: string): Promise<void> {
		invalidateOrgPermissions(orgId);
		// Import lazily to avoid circular dependency
		const { DB } = await import("@/libs/db");
		const db = await DB.getInstance();

		const users = await db
			.selectFrom("users")
			.select("id")
			.where("role_id", "=", roleId)
			.where("org_id", "=", orgId)
			.execute();

		for (const user of users) {
			await this.resyncUserRole(user.id, orgId, roleId);
		}
	}

	// ─── Structural tuples (resource hierarchy) ────────────────────────

	/**
	 * Write the structural tuple linking an app to its org.
	 * Called when an app is created.
	 */
	static async writeAppOrgRelation(appId: string, orgId: string): Promise<void> {
		await this.writeMissingTuples([
			{ user: `org:${orgId}`, relation: "org", object: `app:${appId}` },
		]);
	}

	/**
	 * Write the structural tuples linking an env_type to its app and org.
	 * Called when an env_type is created.
	 */
	static async writeEnvTypeRelations(envTypeId: string, appId: string, orgId: string): Promise<void> {
		await this.writeMissingTuples([
			{ user: `app:${appId}`, relation: "app", object: `env_type:${envTypeId}` },
			{ user: `org:${orgId}`, relation: "org", object: `env_type:${envTypeId}` },
		]);
	}

	/**
	 * Remove all FGA tuples where the given object is the target.
	 * Called when a resource (app, env_type) is deleted.
	 */
	static async deleteResourceTuples(objectType: string, objectId: string): Promise<void> {
		const fga = await FGAClient.getInstance();
		const object = `${objectType}:${objectId}`;

		// Read all tuples pointing to this object and delete them
		const existing = await fga.readTuples({ object });
		if (existing.length > 0) {
			await fga.deleteTuples(existing);
			dropCachedPermissions(undefined, existing.map(tuple => tuple.user), existing);
		}
	}

	// ─── Per-resource grants (fine-grained) ────────────────────────────

	/**
	 * Grant a user or team a relation on an app.
	 */
	static async grantAppAccess(
		subjectId: string,
		subjectType: "user" | "team",
		appId: string,
		relation: "admin" | "editor" | "viewer",
	): Promise<void> {
		const fga = await FGAClient.getInstance();
		const user = subjectType === "user" ? `user:${subjectId}` : `team:${subjectId}#member`;
		const tuple = { user, relation, object: `app:${appId}` };
		await fga.writeTuples([tuple]);
		dropCachedPermissions(undefined, [user], [tuple]);
	}

	/**
	 * Revoke a user or team's relation on an app.
	 */
	static async revokeAppAccess(
		subjectId: string,
		subjectType: "user" | "team",
		appId: string,
		relation: "admin" | "editor" | "viewer",
	): Promise<void> {
		const fga = await FGAClient.getInstance();
		const user = subjectType === "user" ? `user:${subjectId}` : `team:${subjectId}#member`;
		const tuple = { user, relation, object: `app:${appId}` };
		await fga.deleteTuples([tuple]);
		dropCachedPermissions(undefined, [user], [tuple]);
	}

	/**
	 * Grant a user or team a relation on an env_type.
	 */
	static async grantEnvTypeAccess(
		subjectId: string,
		subjectType: "user" | "team",
		envTypeId: string,
		relation: "admin" | "editor" | "viewer",
	): Promise<void> {
		const fga = await FGAClient.getInstance();
		const user = subjectType === "user" ? `user:${subjectId}` : `team:${subjectId}#member`;
		const tuple = { user, relation, object: `env_type:${envTypeId}` };
		await fga.writeTuples([tuple]);
		dropCachedPermissions(undefined, [user], [tuple]);
	}

	/**
	 * Revoke a user or team's relation on an env_type.
	 */
	static async revokeEnvTypeAccess(
		subjectId: string,
		subjectType: "user" | "team",
		envTypeId: string,
		relation: "admin" | "editor" | "viewer",
	): Promise<void> {
		const fga = await FGAClient.getInstance();
		const user = subjectType === "user" ? `user:${subjectId}` : `team:${subjectId}#member`;
		const tuple = { user, relation, object: `env_type:${envTypeId}` };
		await fga.deleteTuples([tuple]);
		dropCachedPermissions(undefined, [user], [tuple]);
	}

	// ─── Team membership ───────────────────────────────────────────────

	/**
	 * Add a user as a member of a team in FGA.
	 */
	static async addTeamMember(teamId: string, userId: string): Promise<void> {
		const fga = await FGAClient.getInstance();
		const tuple = { user: `user:${userId}`, relation: "member", object: `team:${teamId}` };
		await fga.writeTuples([tuple]);
		dropCachedPermissions(undefined, [tuple.user], [tuple]);
	}

	/**
	 * Remove a user from a team in FGA.
	 */
	static async removeTeamMember(teamId: string, userId: string): Promise<void> {
		const fga = await FGAClient.getInstance();
		const tuple = { user: `user:${userId}`, relation: "member", object: `team:${teamId}` };
		await fga.deleteTuples([tuple]);
		dropCachedPermissions(undefined, [tuple.user], [tuple]);
	}

	/**
	 * Write the structural tuple linking a team to its org.
	 */
	static async writeTeamOrgRelation(teamId: string, orgId: string): Promise<void> {
		await this.writeMissingTuples([
			{ user: `org:${orgId}`, relation: "org", object: `team:${teamId}` },
		]);
	}

	// ─── GPG key relations ────────────────────────────────────────────

	/**
	 * Write the structural tuples linking a GPG key to its org and owner.
	 * Called when a GPG key is created.
	 */
	static async writeGpgKeyRelations(gpgKeyId: string, orgId: string, ownerId: string): Promise<void> {
		await this.writeMissingTuples([
			{ user: `org:${orgId}`, relation: "org", object: `gpg_key:${gpgKeyId}` },
			{ user: `user:${ownerId}`, relation: "owner", object: `gpg_key:${gpgKeyId}` },
		]);
	}

	/**
	 * Grant a user or team a role on a GPG key (manager or signer).
	 */
	static async grantGpgKeyAccess(
		subjectId: string,
		subjectType: "user" | "team",
		gpgKeyId: string,
		relation: "manager" | "signer",
	): Promise<void> {
		const fga = await FGAClient.getInstance();
		const user = subjectType === "user" ? `user:${subjectId}` : `team:${subjectId}#member`;
		const tuple = { user, relation, object: `gpg_key:${gpgKeyId}` };
		await fga.writeTuples([tuple]);
		dropCachedPermissions(undefined, [user], [tuple]);
	}

	/**
	 * Revoke a user or team's role on a GPG key.
	 */
	static async revokeGpgKeyAccess(
		subjectId: string,
		subjectType: "user" | "team",
		gpgKeyId: string,
		relation: "manager" | "signer",
	): Promise<void> {
		const fga = await FGAClient.getInstance();
		const user = subjectType === "user" ? `user:${subjectId}` : `team:${subjectId}#member`;
		const tuple = { user, relation, object: `gpg_key:${gpgKeyId}` };
		await fga.deleteTuples([tuple]);
		dropCachedPermissions(undefined, [user], [tuple]);
	}

	// ─── Certificate relations ──────────────────────────────────────

	/**
	 * Write the structural tuples linking a certificate to its org and owner.
	 * Called when a certificate is created (initOrgCA or issueMemberCert).
	 */
	static async writeCertificateRelations(certId: string, orgId: string, ownerId: string): Promise<void> {
		await this.writeMissingTuples([
			{ user: `org:${orgId}`, relation: "org", object: `certificate:${certId}` },
			{ user: `user:${ownerId}`, relation: "owner", object: `certificate:${certId}` },
		]);
	}

	/**
	 * Grant a user or team a role on a certificate (manager or viewer).
	 */
	static async grantCertificateAccess(
		subjectId: string,
		subjectType: "user" | "team",
		certId: string,
		relation: "manager" | "viewer",
	): Promise<void> {
		const fga = await FGAClient.getInstance();
		const user = subjectType === "user" ? `user:${subjectId}` : `team:${subjectId}#member`;
		const tuple = { user, relation, object: `certificate:${certId}` };
		await fga.writeTuples([tuple]);
		dropCachedPermissions(undefined, [user], [tuple]);
	}

	/**
	 * Revoke a user or team's role on a certificate.
	 */
	static async revokeCertificateAccess(
		subjectId: string,
		subjectType: "user" | "team",
		certId: string,
		relation: "manager" | "viewer",
	): Promise<void> {
		const fga = await FGAClient.getInstance();
		const user = subjectType === "user" ? `user:${subjectId}` : `team:${subjectId}#member`;
		const tuple = { user, relation, object: `certificate:${certId}` };
		await fga.deleteTuples([tuple]);
		dropCachedPermissions(undefined, [user], [tuple]);
	}

	// ─── Introspection ─────────────────────────────────────────────────

	/**
	 * Get the effective org-level permissions for a user.
	 * Returns a flat object compatible with the legacy `permissions` shape
	 * for easier frontend consumption.
	 */
	static async getUserOrgPermissions(
		userId: string,
		orgId: string,
	): Promise<{
		can_view: boolean;
		can_edit: boolean;
		have_api_access: boolean;
		have_billing_options: boolean;
		have_webhook_access: boolean;
		is_admin: boolean;
		is_master: boolean;
		can_manage_roles: boolean;
		can_manage_users: boolean;
		can_manage_apps: boolean;
		can_manage_api_keys: boolean;
		can_manage_webhooks: boolean;
		can_view_audit_logs: boolean;
		can_manage_org_settings: boolean;
		can_manage_invites: boolean;
	}> {
		const relations = [
			"can_view",
			"can_edit",
			"have_api_access",
			"have_billing_options",
			"have_webhook_access",
			"admin",
			"master",
			"can_manage_roles",
			"can_manage_users",
			"can_manage_apps",
			"can_manage_api_keys",
			"can_manage_webhooks",
			"can_view_audit_logs",
			"can_manage_org_settings",
			"can_manage_invites",
		];

		const checks = relations.map(r => ({ relation: r, objectType: "org", objectId: orgId }));
		const results = await this.batchCheckForSubject(`user:${userId}`, checks);

		return {
			can_view: results.get(`can_view:org:${orgId}`) ?? false,
			can_edit: results.get(`can_edit:org:${orgId}`) ?? false,
			have_api_access: results.get(`have_api_access:org:${orgId}`) ?? false,
			have_billing_options: results.get(`have_billing_options:org:${orgId}`) ?? false,
			have_webhook_access: results.get(`have_webhook_access:org:${orgId}`) ?? false,
			is_admin: results.get(`admin:org:${orgId}`) ?? false,
			is_master: results.get(`master:org:${orgId}`) ?? false,
			can_manage_roles: results.get(`can_manage_roles:org:${orgId}`) ?? false,
			can_manage_users: results.get(`can_manage_users:org:${orgId}`) ?? false,
			can_manage_apps: results.get(`can_manage_apps:org:${orgId}`) ?? false,
			can_manage_api_keys: results.get(`can_manage_api_keys:org:${orgId}`) ?? false,
			can_manage_webhooks: results.get(`can_manage_webhooks:org:${orgId}`) ?? false,
			can_view_audit_logs: results.get(`can_view_audit_logs:org:${orgId}`) ?? false,
			can_manage_org_settings: results.get(`can_manage_org_settings:org:${orgId}`) ?? false,
			can_manage_invites: results.get(`can_manage_invites:org:${orgId}`) ?? false,
		};
	}

	static async getTeamOrgPermissions(teamId: string, orgId: string) {
		const relations = [
			"can_view",
			"can_edit",
			"have_api_access",
			"have_billing_options",
			"have_webhook_access",
			"admin",
			"master",
			"can_manage_roles",
			"can_manage_users",
			"can_manage_apps",
			"can_manage_api_keys",
			"can_manage_webhooks",
			"can_view_audit_logs",
			"can_manage_org_settings",
			"can_manage_invites",
		];

		const checks = relations.map(r => ({ relation: r, objectType: "org", objectId: orgId }));
		const results = await this.batchCheckForSubject(`team:${teamId}#member`, checks);

		return {
			can_view: results.get(`can_view:org:${orgId}`) ?? false,
			can_edit: results.get(`can_edit:org:${orgId}`) ?? false,
			have_api_access: results.get(`have_api_access:org:${orgId}`) ?? false,
			have_billing_options: results.get(`have_billing_options:org:${orgId}`) ?? false,
			have_webhook_access: results.get(`have_webhook_access:org:${orgId}`) ?? false,
			is_admin: results.get(`admin:org:${orgId}`) ?? false,
			is_master: results.get(`master:org:${orgId}`) ?? false,
			can_manage_roles: results.get(`can_manage_roles:org:${orgId}`) ?? false,
			can_manage_users: results.get(`can_manage_users:org:${orgId}`) ?? false,
			can_manage_apps: results.get(`can_manage_apps:org:${orgId}`) ?? false,
			can_manage_api_keys: results.get(`can_manage_api_keys:org:${orgId}`) ?? false,
			can_manage_webhooks: results.get(`can_manage_webhooks:org:${orgId}`) ?? false,
			can_view_audit_logs: results.get(`can_view_audit_logs:org:${orgId}`) ?? false,
			can_manage_org_settings: results.get(`can_manage_org_settings:org:${orgId}`) ?? false,
			can_manage_invites: results.get(`can_manage_invites:org:${orgId}`) ?? false,
		};
	}

	static async listResourceGrants(objectType: "app" | "env_type", objectId: string) {
		const fga = await FGAClient.getInstance();
		const tuples = await fga.readTuples({ object: `${objectType}:${objectId}` });
		return tuples
			.filter((tuple) => ["admin", "editor", "viewer"].includes(tuple.relation))
			.map((tuple) => {
				if (tuple.user.startsWith("team:")) {
					const teamId = tuple.user.replace("team:", "").replace("#member", "");
					return {
						subject_id: teamId,
						subject_type: "team" as const,
						relation: tuple.relation as "admin" | "editor" | "viewer",
					};
				}
				return {
					subject_id: tuple.user.replace("user:", ""),
					subject_type: "user" as const,
					relation: tuple.relation as "admin" | "editor" | "viewer",
				};
			});
	}
}
